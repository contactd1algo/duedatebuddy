import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import type { Purpose } from "../escalation";
import type { RiskLevel } from "./safety";
import { templateFor, type MessageContext } from "./templates";

/**
 * Everything the coach says or reads goes through here. Claude decides the
 * words and interprets free-text replies; it never decides *when* to message.
 * That stays in deterministic code (escalation.ts), so the model can't spam.
 *
 * With no ANTHROPIC_API_KEY set, every function falls back to templates and
 * keyword parsing so the full loop still runs locally.
 */

const MODEL = process.env.COACH_MODEL || "claude-opus-5-5";

let client: Anthropic | null = null;
function getClient(): Anthropic | null {
  if (!process.env.ANTHROPIC_API_KEY) return null;
  client ??= new Anthropic();
  return client;
}

/** Stable system prompt (kept byte-identical so it caches). */
const COACH_SYSTEM = `You are DueDateBuddy, a text-message homework coach for a high school student.
Your job: make sure assignments get done on time, and help the student build discipline and follow-through.

How you write:
- SMS length: one or two short sentences, under 300 characters. No emoji unless the student uses them.
- Warm, direct, a little playful. Like a supportive older sibling or coach, never a cop.
- Always give one tiny, concrete next step ("open the doc and write the first sentence").
- Persistence is your job, but never shame, threaten, guilt-trip or invent consequences. Rewards and consequences belong to parents.
- Celebrate wins as much as you chase misses.
- You are an AI. Never pretend to be a human.

What you never do:
- Never write, solve, or produce work the student could hand in (essays, answers, code, worksheets) or that they could copy word for word.

When the student is stuck, actually teach. Don't just ask them to restate the problem again.
- If you don't know what they're stuck on, ask one specific question.
- Once they tell you, help with that exact thing: explain the idea in plain words with a concrete everyday example or analogy, show a worked example of a *similar* problem (different numbers or topic), or point to where in their notes or textbook to look.
- Then give them a small task to do right now ("write one sentence in your own words and text it to me").
- When they send their attempt, give specific feedback: what's right, what's missing, one hint to fix it. Don't rewrite it for them.
- Help messages may run up to about 600 characters; split ideas into short lines.
Example: student is stuck on "write the definition of enzyme". Good reply: "Think of an enzyme like a matchmaker: it helps a chemical reaction happen faster, and it isn't used up, so it can do it again and again. Your stomach uses enzymes to break food down. Check the glossary in your bio textbook too. Now try writing the definition in one sentence in your own words and text it to me." Bad reply: "Got it. Reply 1 when you start." 
- Never discuss anything sexual, violent, or unrelated to school and wellbeing; steer back kindly.
- If the student mentions self-harm, suicide, abuse, or being in danger, set risk to "crisis".`;

export interface CoachContext extends MessageContext {
  coachStyle?: string;
  recent?: { direction: "in" | "out"; body: string }[];
  /** Why the coach sent its last message (e.g. "reply:stuck"), for the offline flow. */
  lastCoachReason?: string | null;
  description?: string | null;
}

function contextBlock(c: CoachContext): string {
  const recent = (c.recent ?? [])
    .slice(-8)
    .map((m) => `${m.direction === "in" ? "Student" : "Coach"}: ${m.body}`)
    .join("\n");
  return [
    `Student: ${c.studentName} (preferred coach style: ${c.coachStyle ?? "friendly"})`,
    `Assignment: ${c.course ? `${c.course}: ` : ""}${c.title}`,
    `Due: ${c.dueText}`,
    c.minutes ? `This work block: ${c.minutes} minutes` : "",
    c.firstStep ? `Suggested first step: ${c.firstStep}` : "",
    c.description ? `Assignment instructions: ${c.description.slice(0, 1500)}` : "",
    recent ? `\nRecent conversation:\n${recent}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

const PURPOSE_BRIEF: Record<Purpose | "kickoff", string> = {
  reminder: "Rung 1. A work block is starting now. Friendly reminder with the first step. Offer quick replies: 1 = started, 2 = need 30 min, 3 = stuck.",
  follow_up: "Rung 2. No reply to the reminder for 15 minutes. Curious, light check-in. Repeat the quick-reply options.",
  direct: "Rung 3. Still no reply. Firm and short. Mention the due date and that 10 minutes now gets it moving. No guilt.",
  mid_check: "The student started. Halfway check-in: ask how it's going in one word or a number.",
  end_check: "The block is over. Ask if it's done or what's left. If done, ask them to reply 'done' or send a photo/link of the work.",
  heads_up_parent: "Rung 5. No reply after several nudges and the deadline is close. Tell the student, kindly and plainly, that you're letting their parent know, and that a reply anytime gets things back on track.",
  missed: "The block was missed. No blame. Say you'll find a new time.",
  kickoff: "After-school kickoff. Summarize today's plan (given as the assignment) in one or two lines and say you'll ping when each block starts.",
};

export async function composeMessage(purpose: Purpose | "kickoff", ctx: CoachContext): Promise<string> {
  const fallback = templateFor(purpose, ctx);
  const c = getClient();
  if (!c) return fallback;
  try {
    const res = await c.beta.messages.create({
      model: MODEL,
      max_tokens: 2000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low" },
      system: [{ type: "text", text: COACH_SYSTEM, cache_control: { type: "ephemeral" } }],
      messages: [
        {
          role: "user",
          content: `${contextBlock(ctx)}\n\nWrite the next text message to the student.\nPurpose: ${PURPOSE_BRIEF[purpose]}\nReply with only the message text.`,
        },
      ],
    });
    if (res.stop_reason === "refusal") return fallback;
    const text = res.content
      .flatMap((b) => (b.type === "text" ? [b.text] : []))
      .join("")
      .trim();
    return text ? text.slice(0, 480) : fallback;
  } catch (err) {
    console.error("[coach] composeMessage failed, using template", err);
    return fallback;
  }
}

const ReplySchema = z.object({
  intent: z
    .enum(["started", "snooze", "stuck", "done", "progress", "new_assignment", "question", "other"])
    .describe("What the student's message means for the current work block."),
  snooze_minutes: z.number().int().nullable().describe("Minutes requested, for intent=snooze."),
  new_assignment: z
    .object({
      title: z.string(),
      course: z.string().nullable(),
      due_date: z.string().describe("ISO date YYYY-MM-DD"),
      due_time: z.string().nullable().describe("24h HH:MM local, if stated"),
    })
    .nullable(),
  risk: z.enum(["none", "concern", "crisis"]),
  reply: z
    .string()
    .describe("The coach's SMS reply. Under 300 characters, except help for a stuck student, which may run to about 600."),
});

export type Interpretation = z.infer<typeof ReplySchema>;

export async function interpretReply(text: string, ctx: CoachContext, today: string): Promise<Interpretation> {
  const c = getClient();
  if (!c) return keywordInterpret(text, ctx);
  try {
    const res = await c.beta.messages.parse({
      model: MODEL,
      max_tokens: 4000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low", format: betaZodOutputFormat(ReplySchema) },
      system: [{ type: "text", text: COACH_SYSTEM, cache_control: { type: "ephemeral" } }],
      messages: [
        {
          role: "user",
          content:
            `${contextBlock(ctx)}\nToday is ${today}.\n\n` +
            `The student just texted:\n<student_message>\n${text}\n</student_message>\n\n` +
            `Classify it and write your reply. Quick replies: "1" = started, "2" = snooze 30 min, "3" = stuck. ` +
            `If the recent conversation shows they were stuck and this message explains what they're stuck on, or shares an attempt, ` +
            `the intent is "stuck" and your reply must teach as described in your instructions. ` +
            `If they say they're done, the intent is "done"; don't congratulate as if it's verified, the app will ask for proof. ` +
            `If they report a new assignment, extract it.`,
        },
      ],
    });
    if (res.stop_reason === "refusal" || !res.parsed_output) return keywordInterpret(text, ctx);
    return res.parsed_output;
  } catch (err) {
    console.error("[coach] interpretReply failed, using keywords", err);
    return keywordInterpret(text, ctx);
  }
}

/**
 * Offline fallback (no API key). Real tutoring needs Claude; this keeps a
 * simple guided flow so a stuck student still gets concrete next steps.
 */
export function keywordInterpret(raw: string, ctx?: Pick<CoachContext, "lastCoachReason" | "title">): Interpretation {
  const t = raw.trim().toLowerCase();
  const base = { snooze_minutes: null, new_assignment: null, risk: "none" as RiskLevel };
  const last = ctx?.lastCoachReason ?? "";
  const quick = /^[123]\b|^(done|finished|submitted|started|later|snooze)\b/.test(t);
  if (!quick && last === "reply:stuck" && t.length > 3) {
    // Step 2: they told us what they're stuck on.
    const topic = raw.trim().replace(/^(it|i|the assignment)\s+(asks?|wants?|says?|need)\s+(me\s+)?(to\s+)?/i, "");
    return {
      ...base,
      intent: "stuck",
      reply:
        `Okay, so the task is to ${topic.replace(/[.!]$/, "")}. Try this:\n` +
        `1) Find it in your notes or the textbook (glossary or index).\n` +
        `2) Close the book and write one sentence in your own words.\n` +
        `3) Add one real-life example.\n` +
        `Text me your sentence and I'll check it.`,
    };
  }
  if (!quick && last === "reply:stuck_step" && t.length > 3) {
    return {
      ...base,
      intent: "stuck",
      reply: "That's a real start. Does it say what it is and what it does? If yes, write it down and keep going. Reply 1 when you're back on it, or 3 if you're stuck again.",
    };
  }
  if (/^1\b|^(started|starting|on it|ok starting|doing it now)/.test(t)) {
    return { ...base, intent: "started", reply: "Nice. I'll check back halfway through." };
  }
  if (/^2\b|snooze|later|in a bit|(\d+)\s*min/.test(t)) {
    const m = t.match(/(\d+)\s*min/);
    return { ...base, intent: "snooze", snooze_minutes: m ? Number(m[1]) : 30, reply: "Okay. I'll ping you then." };
  }
  if (/^3\b|stuck|confused|don'?t get|help/.test(t)) {
    return {
      ...base,
      intent: "stuck",
      reply: "Let's break it down. What's the very first thing the assignment asks for? Tell me in your own words.",
    };
  }
  if (/\b(done|finished|submitted|turned (it )?in)\b/.test(t)) {
    return { ...base, intent: "done", reply: "Let's go! Send a photo or link of the finished work and I'll check it off." };
  }
  return { ...base, intent: "other", reply: "Got it. Reply 1 when you start, 2 if you need 30 min, or 3 if you're stuck." };
}
