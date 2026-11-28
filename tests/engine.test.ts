import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { openDb, setDb, type Db } from "@/lib/db";
import { handleInbound, handlePhoto, replan, tick } from "@/lib/engine";
import { setMessenger } from "@/lib/messenger";
import * as repo from "@/lib/repo";
import { MINUTE } from "@/lib/time";

// Offline: no API key, so the coach uses templates and keyword parsing.
delete process.env.ANTHROPIC_API_KEY;
process.env.SIM_MODE = "1";

const sent: { to: string; body: string }[] = [];
setMessenger({ sms: async (to, body) => void sent.push({ to, body }), call: async () => {} });

let db: Db;
const STUDENT = "+15550001111";
const PARENT = "+15550002222";
// Tue Dec 1 2026, 3:00pm PT
const start = new Date("2026-12-01T23:00:00Z");

async function setup(dueInHours = 17) {
  db = await openDb(undefined, { memory: true });
  setDb(db);
  sent.length = 0;
  const f = await repo.createFamily({
    parentName: "Sam", parentPhone: PARENT, parentEmail: null, timezone: "America/Los_Angeles",
    quietStart: "21:30", quietEnd: "07:00", kickoffTime: "15:30", digestTime: "20:00", parentConsentAt: start,
  });
  const s = await repo.createStudent({ familyId: f.id, name: "Maya", phone: STUDENT, smsOptInAt: start, studentAgreedAt: start });
  await repo.upsertAssignment({
    studentId: s.id, source: "manual", title: "Bio lab report", course: "Biology",
    dueAt: new Date(start.getTime() + dueInHours * 3600_000), estMinutes: 45,
  });
  await replan(s.id, start);
  return s;
}

/** Advance the clock minute by minute, running the scheduler like cron would. */
async function run(from: Date, minutes: number, onEach?: (now: Date) => Promise<void>) {
  for (let i = 0; i <= minutes; i++) {
    const now = new Date(from.getTime() + i * MINUTE);
    await tick(now);
    if (onEach) await onEach(now);
  }
}

describe("engine (end to end, offline)", () => {
  beforeEach(async () => {
    if (db) await db.close();
  });
  afterAll(async () => db && db.close());

  it("plans the first block at the kickoff time", async () => {
    const s = await setup();
    const blocks = await repo.blocksForStudent(s.id, start);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].startAt.toISOString()).toBe("2026-12-01T23:30:00.000Z");
  });

  it("nags a silent student up the ladder and loops in the parent before the deadline", async () => {
    const s = await setup();
    await run(start, 4 * 60);
    const msgs = await repo.messagesFor(s.id);
    const reasons = msgs.map((m) => `${m.audience}:${m.reason}`);
    expect(reasons).toContain("student:kickoff:checkin"); // weekday kickoff includes the homework check-in
    expect(reasons).toContain("student:reminder");
    expect(reasons).toContain("student:follow_up");
    const firstBlock = msgs.find((m) => m.reason === "reminder")!.blockId;
    expect(msgs.filter((m) => m.blockId === firstBlock && m.reason === "direct")).toHaveLength(2);
    // Student is told before the parent.
    expect(reasons.indexOf("student:heads_up_parent")).toBeLessThan(reasons.indexOf("parent:parent_alert:due_soon"));
    expect(sent.some((m) => m.to === PARENT)).toBe(true);
    // Missed block gets rescheduled.
    const blocks = await repo.blocksForStudent(s.id, start);
    expect(blocks.filter((b) => b.status === "missed").length).toBeGreaterThan(0);
    expect(blocks.length).toBeGreaterThan(1);
  });

  it("a reply resets the ladder: started -> mid check -> done completes the task", async () => {
    const s = await setup();
    let replied = false;
    await run(start, 3 * 60, async (now) => {
      const msgs = await repo.messagesFor(s.id);
      const last = msgs.at(-1);
      if (!replied && last?.reason === "reminder") {
        replied = true;
        await handleInbound(STUDENT, "1", new Date(now.getTime() + 2 * MINUTE));
      }
      if (last?.reason === "end_check") await handleInbound(STUDENT, "done", new Date(now.getTime() + MINUTE));
    });
    const reasons = (await repo.messagesFor(s.id)).map((m) => m.reason);
    expect(reasons).toContain("mid_check");
    expect(reasons).not.toContain("follow_up");
    expect(reasons).not.toContain("parent_alert:due_soon");
    // Saying "done" is a claim, not completion.
    const [a] = await repo.allAssignments(s.id);
    expect(a.status).toBe("awaiting_proof");
  });

  it("asks for proof after 'done', reminds, and only completes with evidence", async () => {
    const s = await setup();
    const t = new Date(start.getTime() + 40 * MINUTE);
    const r = await handleInbound(STUDENT, "done", t);
    expect(r.reply).toMatch(/photo/i);
    let [a] = await repo.allAssignments(s.id);
    expect(a.status).toBe("awaiting_proof");

    // Claiming a photo without attaching one doesn't count.
    const r2 = await handleInbound(STUDENT, "Here is a photo", new Date(t.getTime() + MINUTE));
    expect(r2.handledAs).toBe("proof_missing");

    // No proof for 45 min: the coach follows up.
    await run(new Date(t.getTime() + 2 * MINUTE), 50);
    expect((await repo.messagesFor(s.id)).some((m) => m.reason === "proof_reminder")).toBe(true);

    // A link to the work completes it, labeled as such.
    await handleInbound(STUDENT, "https://docs.google.com/document/d/abc", new Date(t.getTime() + 60 * MINUTE));
    [a] = await repo.allAssignments(s.id);
    expect(a).toMatchObject({ status: "done", verifiedBy: "link" });
  });

  it("'not yet' after claiming done puts the work back on the plan", async () => {
    const s = await setup();
    const t = new Date(start.getTime() + 40 * MINUTE);
    await handleInbound(STUDENT, "done", t);
    await handleInbound(STUDENT, "not yet, still working", new Date(t.getTime() + MINUTE));
    const [a] = await repo.allAssignments(s.id);
    expect(a.status).toBe("open");
    expect((await repo.futureBlocks(s.id, t)).length).toBeGreaterThan(0);
  });

  it("a photo with AI off is accepted but marked unchecked", async () => {
    const s = await setup();
    const t = new Date(start.getTime() + 40 * MINUTE);
    await handleInbound(STUDENT, "done", t);
    const r = await handlePhoto(STUDENT, { data: "aGk=", mediaType: "image/jpeg" }, "", new Date(t.getTime() + MINUTE));
    expect(r.handledAs).toBe("proof_unchecked");
    const [a] = await repo.allAssignments(s.id);
    expect(a).toMatchObject({ status: "done", verifiedBy: "photo_unchecked" });
  });

  it("offline stuck flow gives concrete steps once the student explains", async () => {
    await setup();
    const t = new Date(start.getTime() + 35 * MINUTE);
    await handleInbound(STUDENT, "3", t);
    const r = await handleInbound(STUDENT, "It asks to write the definition of enzyme", new Date(t.getTime() + MINUTE));
    expect(r.handledAs).toBe("stuck");
    expect(r.reply).toContain("write the definition of enzyme");
    expect(r.reply).toMatch(/own words/);
    const r3 = await handleInbound(STUDENT, "an enzyme speeds up reactions in the body", new Date(t.getTime() + 3 * MINUTE));
    expect(r3.reply).toMatch(/real start/);
  });

  it("never texts during quiet hours", async () => {
    const s = await setup(30);
    const lateNight = new Date("2026-12-02T05:45:00Z"); // 9:45pm PT
    await repo.insertBlock({ assignmentId: (await repo.allAssignments(s.id))[0].id, studentId: s.id, startAt: lateNight, endAt: new Date(lateNight.getTime() + 30 * MINUTE) });
    sent.length = 0;
    await run(lateNight, 60);
    expect(sent.filter((m) => m.to === STUDENT)).toHaveLength(0);
  });

  it("crisis language pauses nudging and alerts the parent with crisis resources", async () => {
    const s = await setup();
    const res = await handleInbound(STUDENT, "i dont care anymore i want to die", new Date(start.getTime() + 40 * MINUTE));
    expect(res.handledAs).toBe("crisis");
    expect(res.reply).toContain("988");
    const st = await repo.getStudent(s.id);
    expect(st.pausedUntil).not.toBeNull();
    expect(sent.some((m) => m.to === PARENT && m.body.includes("safety alert"))).toBe(true);
    sent.length = 0;
    await run(new Date(start.getTime() + 41 * MINUTE), 60);
    expect(sent.filter((m) => m.to === STUDENT)).toHaveLength(0);
  });

  it("STOP opts the student out", async () => {
    const s = await setup();
    await handleInbound(STUDENT, "STOP", start);
    sent.length = 0;
    await run(start, 90);
    expect(sent.filter((m) => m.to === STUDENT)).toHaveLength(0);
    expect((await repo.getStudent(s.id)).smsOptedOutAt).not.toBeNull();
  });
});

describe("one ladder at a time", () => {
  it("holds later blocks while an earlier block is still unresolved", async () => {
    const s = await setup();
    await repo.upsertAssignment({ studentId: s.id, source: "manual", title: "Problem set", course: "Math", dueAt: new Date(start.getTime() + 40 * 3600_000), estMinutes: 40 });
    await replan(s.id, start);
    let maxLive = 0;
    await run(start, 3 * 60, async (now) => {
      const live = (await repo.blocksForStudent(s.id, new Date(now.getTime() - 6 * 3600_000))).filter((b) => b.status === "pending" || b.status === "active");
      maxLive = Math.max(maxLive, live.length);
    });
    expect(maxLive).toBe(1);
    await db.close();
  });
});
