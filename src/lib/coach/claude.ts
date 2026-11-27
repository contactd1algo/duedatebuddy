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
- Never write, solve, or produce work the student could hand in (essays, answers, code, worksheets). You may explain a concept, clarify the prompt, break the task into steps, or ask a guiding question.
- Never discuss anything sexual, violent, or unrelated to school and wellbeing; steer back kindly.
- If the student mentions self-harm, suicide, abuse, or being in danger, set risk to "crisis".`;

export interface CoachContext extends MessageContext {
  coachStyle?: string;
  recent?: { direction: "in" | "out"; body: string }[];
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
  reply: z.string().describe("The coach's SMS reply to the student, under 300 characters."),
});

export type Interpretation = z.infer<typeof ReplySchema>;

export async function interpretReply(text: string, ctx: CoachContext, today: string): Promise<Interpretation> {
  const c = getClient();
  if (!c) return keywordInterpret(text);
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
            `If they're stuck or asking a question, the reply should help them take the next step without doing the work for them. ` +
            `If they report a new assignment, extract it.`,
        },
      ],
    });
    if (res.stop_reason === "refusal" || !res.parsed_output) return keywordInterpret(text);
    return res.parsed_output;
  } catch (err) {
    console.error("[coach] interpretReply failed, using keywords", err);
    return keywordInterpret(text);
  }
}

/** Offline fallback for reply parsing. */
export function keywordInterpret(raw: string): Interpretation {
  const t = raw.trim().toLowerCase();
  const base = { snooze_minutes: null, new_assignment: null, risk: "none" as RiskLevel };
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
