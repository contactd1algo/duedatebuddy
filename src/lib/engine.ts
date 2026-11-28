import { applyReply, decide, policyForIntensity, type Action, type Purpose } from "./escalation";
import { composeMessage, interpretReply, type CoachContext } from "./coach/claude";
import { CONCERN_REPLY_SUFFIX, CRISIS_REPLY, keywordRisk, maxRisk } from "./coach/safety";
import { templateFor } from "./coach/templates";
import { getMessenger } from "./messenger";
import { planBlocks } from "./planner";
import { extractFromText, readImage, toItems, type ImageInput } from "./intake/extract";
import { ingest } from "./intake/sync";
import * as repo from "./repo";
import { isQuiet, quietEndsAt } from "./quiet";
import { HOUR, MINUTE, formatLocal, hhmmToMinutes, localParts, zonedTime } from "./time";

/**
 * The coach's engine. Two entry points:
 *   tick(now)            called every minute by cron/worker; drives all nudges
 *   handleInbound(...)   called by the SMS webhook (or simulator) on a reply
 */

// ---------------------------------------------------------------- helpers --

function canText(s: repo.Student, now: Date): boolean {
  if (!s.smsOptInAt || s.smsOptedOutAt) return false;
  if (s.pausedUntil && s.pausedUntil > now) return false;
  return true;
}

async function coachContext(s: repo.Student, f: repo.Family, a: repo.Assignment, b?: repo.Block): Promise<CoachContext> {
  const recent = (await repo.messagesFor(s.id, 8))
    .filter((m) => m.audience === "student")
    .map((m) => ({ direction: m.direction, body: m.body }));
  const lastOut = (await repo.messagesFor(s.id, 8)).filter((m) => m.direction === "out" && m.audience === "student").at(-1);
  return {
    lastCoachReason: lastOut?.reason ?? null,
    description: a.description,
    studentName: s.name,
    parentName: f.parentName,
    title: a.title,
    course: a.course,
    dueText: formatLocal(a.dueAt, f.timezone),
    minutes: b ? Math.round((b.endAt.getTime() - b.startAt.getTime()) / MINUTE) : a.estMinutes,
    coachStyle: s.coachStyle,
    recent,
  };
}

async function sendToStudent(s: repo.Student, body: string, now: Date, meta: { reason: string; rung?: number | null; blockId?: number | null }) {
  await getMessenger().sms(s.phone, body);
  await repo.logMessage({
    studentId: s.id,
    direction: "out",
    audience: "student",
    channel: process.env.SIM_MODE === "1" ? "sim" : "sms",
    body,
    reason: meta.reason,
    rung: meta.rung ?? null,
    blockId: meta.blockId ?? null,
    createdAt: now,
  });
}

async function sendToParent(s: repo.Student, f: repo.Family, body: string, now: Date, meta: { reason: string; rung?: number | null; blockId?: number | null }) {
  await getMessenger().sms(f.parentPhone, body);
  // Logged on the student's timeline so the student can see exactly what the parent saw.
  await repo.logMessage({
    studentId: s.id,
    direction: "out",
    audience: "parent",
    channel: process.env.SIM_MODE === "1" ? "sim" : "sms",
    body,
    reason: meta.reason,
    rung: meta.rung ?? null,
    blockId: meta.blockId ?? null,
    createdAt: now,
  });
}

/**
 * The welcome text that asks the student to opt in themselves. Carriers expect
 * the person receiving automated texts to agree, so no coaching texts go out
 * until they reply YES. Throttled to one every 10 minutes.
 */
export async function requestOptIn(s: repo.Student, f: repo.Family, now: Date): Promise<boolean> {
  if (s.smsOptInAt || s.smsOptedOutAt) return false;
  if (s.optInRequestedAt && now.getTime() - s.optInRequestedAt.getTime() < 10 * MINUTE) return false;
  const body =
    `Hi ${s.name}, this is DueDateBuddy. ${f.parentName} set up homework reminders for you. ` +
    "I'll text when it's time to work and help if you get stuck. Reply YES to start, or STOP to say no. Msg & data rates may apply.";
  await sendToStudent(s, body, now, { reason: "opt_in:request" });
  await repo.updateStudent(s.id, { optInRequestedAt: now });
  return true;
}

// ------------------------------------------------------------------ plan --

/** Rebuild the student's upcoming schedule from their open assignments. */
export async function replan(studentId: number, now: Date) {
  const s = await repo.getStudent(studentId);
  const f = await repo.getFamily(s.familyId);
  await repo.deleteFutureScheduledBlocks(studentId, now);
  const keep = await repo.blocksForStudent(studentId, now);
  const open = await repo.openAssignments(studentId);

  const items = [];
  for (const a of open) {
    const worked = await repo.workedMinutes(a.id);
    const booked = keep
      .filter((b) => b.assignmentId === a.id && b.status !== "done" && b.status !== "missed")
      .reduce((m, b) => m + (b.endAt.getTime() - b.startAt.getTime()) / MINUTE, 0);
    items.push({ id: a.id, dueAt: a.dueAt, minutesRemaining: Math.max(0, a.estMinutes - worked - booked) });
  }

  // Homework window: after kickoff until 30 minutes before quiet hours.
  const windowEnd = minutesToHhmm(hhmmToMinutes(f.quietStart) - 30);
  const plan = planBlocks({
    now,
    timeZone: f.timezone,
    // Weekdays: never before school ends, even if homework start is set earlier.
    windowStart: minutesToHhmm(Math.max(hhmmToMinutes(f.kickoffTime), hhmmToMinutes(f.schoolEnd))),
    weekendWindowStart: "10:00",
    windowEnd,
    assignments: items,
    busy: keep.filter((b) => b.status !== "done" && b.status !== "missed").map((b) => ({ start: b.startAt, end: b.endAt })),
  });
  for (const p of plan) {
    await repo.insertBlock({ assignmentId: p.assignmentId, studentId, startAt: p.start, endAt: p.end });
  }
  return plan;
}

function minutesToHhmm(m: number) {
  const mm = ((m % 1440) + 1440) % 1440;
  return `${String(Math.floor(mm / 60)).padStart(2, "0")}:${String(mm % 60).padStart(2, "0")}`;
}

// ------------------------------------------------------------------ tick --

export interface TickResult {
  sent: number;
  checked: number;
}

export async function tick(now: Date): Promise<TickResult> {
  let sent = 0;
  // Kickoff and digest first, so the day's plan lands before the first reminder.
  for (const s of await repo.listStudents()) {
    const f = await repo.getFamily(s.familyId);
    sent += await maybeKickoff(s, f, now);
    sent += await maybeDigest(s, f, now);
  }

  sent += await proofReminders(now);

  const blocks = await repo.blocksDue(now);
  const cache = new Map<number, { s: repo.Student; f: repo.Family }>();

  for (const b of blocks) {
    if (!cache.has(b.studentId)) {
      const s = await repo.getStudent(b.studentId);
      cache.set(b.studentId, { s, f: await repo.getFamily(s.familyId) });
    }
    const { s, f } = cache.get(b.studentId)!;
    const a = await repo.getAssignment(b.assignmentId);
    if (a.status !== "open") {
      await repo.updateBlock(b.id, { status: "done", nextCheckAt: null });
      continue;
    }
    if (!canText(s, now)) {
      await repo.updateBlock(b.id, { nextCheckAt: new Date(now.getTime() + HOUR) });
      continue;
    }

    // One ladder at a time: a new block waits while an earlier one is still
    // unresolved, so a silent student never gets parallel nag threads.
    if (b.status === "scheduled" && (await repo.hasLiveBlock(s.id, b.id))) {
      await repo.updateBlock(b.id, { nextCheckAt: new Date(now.getTime() + 5 * MINUTE) });
      continue;
    }

    const quiet = isQuiet(now, f);
    const decision = decide(b, {
      now,
      dueAt: a.dueAt,
      quiet,
      quietEndsAt: quiet ? quietEndsAt(now, f) : null,
      sentLastHour: await repo.outboundCount(s.id, new Date(now.getTime() - HOUR)),
      sentToday: await repo.outboundCount(s.id, zonedTime(localParts(now, f.timezone).date, "00:00", f.timezone)),
      missedThisWeek: await repo.missedBlocksSince(s.id, new Date(now.getTime() - 7 * 24 * HOUR)),
      policy: policyForIntensity(s.intensity),
    });

    for (const action of decision.actions) {
      await perform(action, { s, f, a, b }, now);
      sent++;
    }
    await repo.updateBlock(b.id, decision.next);
    if (decision.next.status === "missed") await replan(s.id, now);
  }

  return { sent, checked: blocks.length };
}

async function perform(action: Action, ctx: { s: repo.Student; f: repo.Family; a: repo.Assignment; b: repo.Block }, now: Date) {
  const { s, f, a, b } = ctx;
  const cc = await coachContext(s, f, a, b);
  if (action.kind === "student") {
    const body = await composeMessage(action.purpose, cc);
    await sendToStudent(s, body, now, { reason: action.purpose, rung: action.rung, blockId: b.id });
  } else if (action.kind === "call") {
    const script = `${s.name}, it's time to work on ${a.title}. What's getting in the way? Text me back when you start.`;
    await getMessenger().call(s.phone, script);
    await repo.logMessage({ studentId: s.id, direction: "out", audience: "student", channel: "voice", body: script, reason: "call", rung: 4, blockId: b.id, createdAt: now });
  } else {
    const body = templateFor("parent_alert", cc);
    await sendToParent(s, f, body, now, { reason: `parent_alert:${action.reason}`, rung: 5, blockId: b.id });
  }
}

async function maybeKickoff(s: repo.Student, f: repo.Family, now: Date): Promise<number> {
  const local = localParts(now, f.timezone);
  if (s.lastKickoffOn === local.date) return 0;
  // Kickoff goes out 15 minutes before the homework window opens.
  const kickoffAt = hhmmToMinutes(f.kickoffTime) - 15;
  if (local.minutes < kickoffAt || local.minutes > kickoffAt + 120) return 0;
  if (!canText(s, now) || isQuiet(now, f)) return 0;
  await repo.updateStudent(s.id, { lastKickoffOn: local.date });

  const dayEnd = zonedTime(local.date, "23:59", f.timezone);
  const today = (await repo.blocksForStudent(s.id, now)).filter(
    (b) => b.startAt <= dayEnd && b.status !== "done" && b.status !== "missed",
  );
  if (today.length === 0) return 0;
  const lines: string[] = [];
  for (const b of today.slice(0, 4)) {
    const a = await repo.getAssignment(b.assignmentId);
    lines.push(`${formatLocal(b.startAt, f.timezone).replace(/^\w+ /, "")} ${a.course ? `${a.course} ` : ""}${a.title}`);
  }
  const first = await repo.getAssignment(today[0].assignmentId);
  const cc = await coachContext(s, f, first);
  const body = await composeMessage("kickoff", { ...cc, title: lines.join("; ") });
  await sendToStudent(s, body, now, { reason: "kickoff" });
  return 1;
}

async function maybeDigest(s: repo.Student, f: repo.Family, now: Date): Promise<number> {
  const local = localParts(now, f.timezone);
  if (s.lastDigestOn === local.date) return 0;
  if (local.minutes < hhmmToMinutes(f.digestTime) || local.minutes > hhmmToMinutes(f.digestTime) + 120) return 0;
  await repo.updateStudent(s.id, { lastDigestOn: local.date });

  const dayStart = zonedTime(local.date, "00:00", f.timezone);
  const all = await repo.allAssignments(s.id);
  const doneToday = all.filter((a) => a.completedAt && a.completedAt >= dayStart);
  const dueSoon = all.filter((a) => a.status === "open" && a.dueAt.getTime() - now.getTime() < 48 * HOUR);
  const blocks = (await repo.blocksForStudent(s.id, dayStart)).filter((b) => b.startAt <= now);
  const missed = blocks.filter((b) => b.status === "missed").length;
  const worked = blocks.filter((b) => b.status === "done" || b.status === "active").length;

  const parts = [`DueDateBuddy daily for ${s.name}:`];
  parts.push(doneToday.length ? `Finished: ${doneToday.map((a) => a.title).join(", ")}.` : "Nothing turned in today.");
  parts.push(`Work blocks: ${worked} done, ${missed} missed.`);
  const unverified = all.filter((a) => a.status === "awaiting_proof");
  if (unverified.length) parts.push(`Says done, not verified yet: ${unverified.map((a) => a.title).join(", ")}.`);
  if (dueSoon.length) parts.push(`Due in 48h: ${dueSoon.map((a) => `${a.title} (${formatLocal(a.dueAt, f.timezone)})`).join(", ")}.`);
  await sendToParent(s, f, parts.join(" "), now, { reason: "digest" });
  return 1;
}

// --------------------------------------------------------------- inbound --

export interface InboundResult {
  reply?: string;
  handledAs: string;
}

export async function handleInbound(from: string, body: string, now: Date): Promise<InboundResult> {
  const text = body.trim();
  const { student, family } = await repo.findByPhone(from);

  if (!student && family) {
    // Parent texts are logged for the first student; the parent dashboard is the main parent surface.
    return { handledAs: "parent_message" };
  }
  if (!student) return { handledAs: "unknown_number" };
  const s = student;
  const f = await repo.getFamily(s.familyId);

  const inbound = await repo.logMessage({
    studentId: s.id, direction: "in", audience: "student", channel: process.env.SIM_MODE === "1" ? "sim" : "sms",
    body: text, reason: null, rung: null, blockId: null, createdAt: now,
  });

  // Carrier keywords. Twilio also enforces STOP at the network level.
  if (/^(stop|stopall|unsubscribe|cancel|end|quit)$/i.test(text)) {
    await repo.updateStudent(s.id, { smsOptedOutAt: now });
    return { handledAs: "opt_out" };
  }
  if (/^(start|unstop)$/i.test(text)) {
    await repo.updateStudent(s.id, { smsOptedOutAt: null, smsOptInAt: s.smsOptInAt ?? now });
    const reply = "You're back on. I'll text you when your next block starts.";
    await sendToStudent({ ...s, smsOptedOutAt: null }, reply, now, { reason: "resubscribe" });
    return { reply, handledAs: "opt_in" };
  }

  // Nothing is coached until the student agrees by text (their own opt-in, not the parent's checkbox).
  if (!s.smsOptInAt) {
    if (keywordRisk(text) === "crisis") return crisis(s, f, inbound.id, "keywords", now);
    if (/^(yes|y|yeah|yep|ok|okay|sure|i agree)[.!]*$/i.test(text)) {
      await repo.updateStudent(s.id, { smsOptInAt: now });
      const optedIn = { ...s, smsOptInAt: now };
      const reply = `Thanks ${s.name}, you're in. I'll text you when each homework block starts. Reply STOP anytime to stop.`;
      await sendToStudent(optedIn, reply, now, { reason: "opt_in:yes" });
      await sendToParent(optedIn, f, `${s.name} said yes to DueDateBuddy. Homework reminders are on.`, now, { reason: "opt_in:parent_notice" });
      await replan(s.id, now);
      return { reply, handledAs: "opt_in_yes" };
    }
    const reply = "Reply YES to start getting homework reminders from DueDateBuddy, or STOP to opt out.";
    await sendToStudent(s, reply, now, { reason: "opt_in:reminder" });
    return { reply, handledAs: "opt_in_pending" };
  }

  const block = await repo.currentBlock(s.id, now);
  const waiting = (await repo.awaitingProof(s.id))[0];
  const a = block ? await repo.getAssignment(block.assignmentId) : waiting ?? (await repo.openAssignments(s.id))[0];
  const cc = a
    ? await coachContext(s, f, a, block)
    : { studentName: s.name, title: "(no open assignments)", dueText: "n/a", coachStyle: s.coachStyle };

  // Wellbeing check, layer 1 (keywords) runs before anything else.
  const kw = keywordRisk(text);
  if (kw === "crisis") return crisis(s, f, inbound.id, "keywords", now);

  // Proof shortcuts that need no interpretation.
  const proofTarget = waiting ?? a;
  const link = text.match(/https?:\/\/\S+/)?.[0];
  if (link && proofTarget && proofTarget.status !== "done") {
    await repo.completeAssignment(proofTarget.id, now, `link: ${link}`, "link");
    await replan(s.id, now);
    const reply = `Got the link. ${proofTarget.title} is checked off. Nice work.`;
    await sendToStudent(s, reply, now, { reason: "proof:link" });
    return { reply, handledAs: "proof_link" };
  }
  if (waiting && /\b(photo|pic|picture|screenshot|attached)\b/i.test(text)) {
    const reply = "I didn't get a photo with that text. Attach it with the camera button and send it again.";
    await sendToStudent(s, reply, now, { reason: "proof:missing_photo" });
    return { reply, handledAs: "proof_missing" };
  }
  if (waiting && /\b(not (done|finished) yet|not yet|still working)\b/i.test(text)) {
    await repo.reopenAssignment(waiting.id);
    await replan(s.id, now);
    const reply = `No problem. I put ${waiting.title} back on your plan and I'll ping you for the next block.`;
    await sendToStudent(s, reply, now, { reason: "proof:reopened" });
    return { reply, handledAs: "reopened" };
  }

  const it = await interpretReply(text, cc, localParts(now, f.timezone).date);
  const risk = maxRisk(kw, it.risk);
  if (risk === "crisis") return crisis(s, f, inbound.id, "model", now);
  if (risk === "concern") await repo.logRisk(s.id, inbound.id, "concern", kw === "concern" ? "keywords" : "model");

  let reply = it.reply;
  if (it.intent === "new_assignment") {
    // A text can hold several assignments ("bio lab fri, math 4.3 tmrw").
    const today = localParts(now, f.timezone).date;
    let items = process.env.ANTHROPIC_API_KEY
      ? await extractFromText(text, { today, timezone: f.timezone, source: "sms" })
      : [];
    if (!items.length && it.new_assignment) {
      items = toItems([{ ...it.new_assignment, est_minutes: null, notes: null }], "sms", f.timezone);
    }
    if (items.length) await ingest(s.id, "sms", items, now);
  } else {
    if (block && it.intent !== "done") {
      const effect =
        it.intent === "started" ? ({ kind: "started" } as const)
        : it.intent === "snooze" ? ({ kind: "snooze", minutes: it.snooze_minutes ?? 30 } as const)
        : ({ kind: "engaged" } as const);
      const patch = applyReply(block, effect, now);
      if (patch.snoozeDenied) {
        reply = "You've already pushed this one twice. Let's just start: open it and do 10 minutes. Reply 1 when you're in.";
      }
      const { snoozeDenied: _ignored, ...rest } = patch;
      await repo.updateBlock(block.id, { ...rest, lastReplyAt: now });
    }
    if (it.intent === "done" && a && a.status !== "done") {
      const r = await claimDone(s, a, now);
      if (r === null) return { handledAs: "done_verified" }; // turned-in confirmation already sent
      reply = r;
    }
  }

  if (risk === "concern") reply = `${reply}${CONCERN_REPLY_SUFFIX}`;
  // Track the offline help flow: the second stuck message gets feedback, not the same steps.
  const reason = it.intent === "stuck" && cc.lastCoachReason === "reply:stuck" ? "reply:stuck_step" : `reply:${it.intent}`;
  await sendToStudent(s, reply, now, { reason, blockId: block?.id ?? null });
  return { reply, handledAs: it.intent };
}

/**
 * The student says it's done. A claim isn't completion: the assignment waits
 * for proof (LMS turned-in status, a photo Claude checks, or a link), and the
 * coach follows up until it arrives. Returns the reply, or null when an LMS
 * check already confirmed it and sent its own message.
 */
async function claimDone(s: repo.Student, a: repo.Assignment, now: Date): Promise<string | null> {
  await repo.requestProof(a.id, now);
  const lms = a.source === "google_classroom" || a.source === "canvas";
  if (lms) {
    // Check the class site right away instead of waiting for the next sync.
    const { syncSource } = await import("./intake/sync");
    for (const src of await repo.sourcesFor(s.id)) if (src.kind === a.source) await syncSource(src, now);
    if ((await repo.getAssignment(a.id)).status === "done") return null;
    const site = a.source === "canvas" ? "Canvas" : "Google Classroom";
    return `Nice! It doesn't show as turned in on ${site} yet. Hit Turn in there and I'll check it off automatically, or send me a photo of the finished work.`;
  }
  return `Nice! Send me a photo of the finished ${a.title} (or a link to it) and I'll check it off.`;
}

/** Follow up on "done" claims that still have no proof. */
async function proofReminders(now: Date): Promise<number> {
  let sent = 0;
  for (const a of await repo.allAwaitingProof()) {
    if (!a.proofRequestedAt || a.proofReminders >= 2) continue;
    const wait = a.proofReminders === 0 ? 45 * MINUTE : 3 * HOUR;
    if (now.getTime() - a.proofRequestedAt.getTime() < wait) continue;
    const s = await repo.getStudent(a.studentId);
    const f = await repo.getFamily(s.familyId);
    if (!canText(s, now) || isQuiet(now, f)) continue;
    await repo.bumpProofReminder(a.id);
    const how = a.source === "google_classroom" || a.source === "canvas" ? "turn it in on your class site or send a photo" : "send a photo or a link";
    await sendToStudent(s, `Quick one: I still need proof for ${a.title}. ${how[0].toUpperCase()}${how.slice(1)} and I'll check it off. Not done yet? Reply "not yet".`, now, { reason: "proof_reminder" });
    sent++;
  }
  return sent;
}

async function crisis(s: repo.Student, f: repo.Family, messageId: number, source: string, now: Date): Promise<InboundResult> {
  await repo.logRisk(s.id, messageId, "crisis", source);
  // Pause all nudging for 24h. A human reviews the risk queue before resuming.
  await repo.updateStudent(s.id, { pausedUntil: new Date(now.getTime() + 24 * HOUR) });
  await sendToStudent(s, CRISIS_REPLY, now, { reason: "crisis" });
  await sendToParent(
    s, f,
    `DueDateBuddy safety alert: ${s.name} sent a message that may mean they're struggling or unsafe. Please check in with them now. ` +
      `If you believe they're in danger, call 911. The 988 Lifeline (call or text 988) also supports parents. Homework reminders are paused.`,
    now,
    { reason: "crisis_alert" },
  );
  return { reply: CRISIS_REPLY, handledAs: "crisis" };
}

/** Called by a sync source (Classroom, Canvas) when it sees a submission turned in. */
export async function markTurnedIn(assignmentId: number, now: Date) {
  const a = await repo.getAssignment(assignmentId);
  if (!a || a.status === "done") return;
  await repo.completeAssignment(a.id, now, `${a.source}: turned in`, "lms");
  const s = await repo.getStudent(a.studentId);
  const f = await repo.getFamily(s.familyId);
  await replan(s.id, now);
  if (canText(s, now) && !isQuiet(now, f)) {
    await sendToStudent(s, `Your class site shows ${a.title} turned in. Nice work, that's one off the list.`, now, { reason: "celebrate" });
  }
}

export type { Purpose };

/**
 * A photo arrived (MMS). Claude decides whether it's homework to add (planner,
 * syllabus, whiteboard, screenshot of a school app) or proof of finished work.
 */
export async function handlePhoto(from: string, image: ImageInput, caption: string, now: Date): Promise<InboundResult> {
  const { student } = await repo.findByPhone(from);
  if (!student) return { handledAs: "unknown_number" };
  if (!student.smsOptInAt) return handleInbound(from, caption || "(photo)", now);
  const f = await repo.getFamily(student.familyId);
  await repo.logMessage({
    studentId: student.id, direction: "in", audience: "student", channel: "mms",
    body: caption ? `[photo] ${caption}` : "[photo]", reason: "photo", rung: null, blockId: null, createdAt: now,
  });
  const block = await repo.currentBlock(student.id, now);
  // A photo most likely proves the task they just said was done.
  const current = (await repo.awaitingProof(student.id))[0] ?? (block ? await repo.getAssignment(block.assignmentId) : undefined);
  const today = localParts(now, f.timezone).date;

  const reading = await readImage(image, { today, timezone: f.timezone, caption, currentTask: current?.title });
  let reply: string;
  let handledAs: string;

  if (!reading) {
    // AI is off (no API key) or the image couldn't be read: record the photo,
    // but mark it unchecked so the parent can see it wasn't verified.
    if (current) {
      await repo.completeAssignment(current.id, now, "photo (not checked: AI is off)", "photo_unchecked");
      await replan(student.id, now);
      reply = `Got your photo for ${current.title} and checked it off. (Photo checking is off right now, so your parent will see it as unchecked.)`;
      handledAs = "proof_unchecked";
    } else {
      reply = "I couldn't read that photo. Can you text me the assignment and when it's due?";
      handledAs = "photo_unreadable";
    }
  } else if (reading.kind === "assignment_list" && reading.assignments.length) {
    const items = toItems(reading.assignments, "photo", f.timezone);
    const res = await ingest(student.id, "photo", items, now);
    const names = items.slice(0, 4).map((i) => i.title).join(", ");
    reply = `Added ${res.created} new: ${names}. I'll fit them into your plan and ping you when it's time.`;
    handledAs = "photo_assignments";
  } else if (reading.kind === "completed_work" && current && reading.completed_work_matches_current_task) {
    await repo.completeAssignment(current.id, now, `photo: ${reading.reason}`, "photo");
    await replan(student.id, now);
    reply = `Checked off: ${current.title}. That's how it's done.`;
    handledAs = "proof_accepted";
  } else if (reading.kind === "completed_work" && current) {
    reply = `Hmm, that doesn't look like ${current.title} yet (${reading.reason}). Send another photo or a link when it's done.`;
    handledAs = "proof_rejected";
  } else {
    reply = "Thanks! I couldn't find homework or due dates in that one. Text me the assignment and when it's due.";
    handledAs = "photo_other";
  }
  await sendToStudent(student, reply, now, { reason: `photo:${handledAs}`, blockId: block?.id ?? null });
  return { reply, handledAs };
}
