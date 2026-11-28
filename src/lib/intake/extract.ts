import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { localParts, zonedTime } from "../time";
import { parseQuickList } from "./quick";
import type { IntakeItem } from "./types";
import { estimateMinutes } from "./types";

/**
 * Capture channels: turn messy, human content into assignments with Claude.
 * Handles photos (planner page, whiteboard, printed syllabus, worksheet header,
 * screenshot of any school app or portal) and text (forwarded teacher email,
 * class newsletter, pasted list). Requires ANTHROPIC_API_KEY; without it,
 * capture returns nothing and the student is asked to type the assignment.
 */

const MODEL = process.env.COACH_MODEL || "claude-opus-5-5";

const AssignmentSchema = z.object({
  title: z.string().describe("Short assignment name, e.g. 'Ch. 6 reading notes'."),
  course: z.string().nullable().describe("Class or subject if shown."),
  due_date: z.string().describe("YYYY-MM-DD. Resolve relative dates ('Friday', 'tomorrow') against today."),
  due_time: z.string().nullable().describe("24h HH:MM local, if shown."),
  est_minutes: z.number().int().nullable().describe("Only if the source states or clearly implies length."),
  notes: z.string().nullable().describe("Key instructions in one sentence, if any."),
});

const ExtractSchema = z.object({
  assignments: z.array(AssignmentSchema).describe("Homework, projects, tests to study for. Skip events that aren't schoolwork."),
});

const ImageSchema = z.object({
  kind: z
    .enum(["assignment_list", "completed_work", "other"])
    .describe("assignment_list: shows homework to do (planner, syllabus, board, LMS screenshot). completed_work: shows finished work."),
  assignments: z.array(AssignmentSchema),
  completed_work_matches_current_task: z
    .boolean()
    .describe("For completed_work: plausibly finished work for the current task (right subject, not blank)."),
  reason: z.string().describe("One short sentence."),
});

export type ImageReading = z.infer<typeof ImageSchema>;
export type ImageInput = { data: string; mediaType: "image/jpeg" | "image/png" | "image/gif" | "image/webp" };

let client: Anthropic | null = null;
const getClient = () => (process.env.ANTHROPIC_API_KEY ? (client ??= new Anthropic()) : null);

const INSTRUCTIONS = (today: string, tz: string) =>
  `Today is ${today} (time zone ${tz}). Extract every assignment a high school student needs to do. ` +
  `Use only what the content shows; don't invent assignments or dates. If a due date is missing, skip the item.`;

export function toItems(rows: z.infer<typeof AssignmentSchema>[], source: string, tz: string): IntakeItem[] {
  return rows
    .filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.due_date) && r.title.trim())
    .map((r) => {
      const dueAt = zonedTime(r.due_date, r.due_time && /^\d{1,2}:\d{2}$/.test(r.due_time) ? r.due_time : "08:00", tz);
      return {
        externalId: `${source}-${r.title.toLowerCase().replace(/\W+/g, "-")}-${r.due_date}`,
        title: r.title.trim(),
        course: r.course,
        description: r.notes,
        dueAt,
        estMinutes: r.est_minutes ?? estimateMinutes(r.title),
      };
    });
}

export async function extractFromText(text: string, opts: { today: string; timezone: string; source: string }): Promise<IntakeItem[]> {
  const c = getClient();
  if (!c) return [];
  const res = await c.beta.messages.parse({
    model: MODEL,
    max_tokens: 8000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "low", format: betaZodOutputFormat(ExtractSchema) },
    messages: [
      {
        role: "user",
        content: `${INSTRUCTIONS(opts.today, opts.timezone)}\n\n<content>\n${text.slice(0, 50_000)}\n</content>`,
      },
    ],
  });
  if (res.stop_reason === "refusal" || !res.parsed_output) return [];
  return toItems(res.parsed_output.assignments, opts.source, opts.timezone);
}

/** One call reads a texted photo: is it homework to add, or proof of finished work? */
export async function readImage(
  image: ImageInput,
  opts: { today: string; timezone: string; caption?: string; currentTask?: string },
): Promise<ImageReading | null> {
  const c = getClient();
  if (!c) return null;
  const res = await c.beta.messages.parse({
    model: MODEL,
    max_tokens: 8000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "low", format: betaZodOutputFormat(ImageSchema) },
    messages: [
      {
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: image.mediaType, data: image.data } },
          {
            type: "text",
            text:
              `A high school student texted this photo to their homework coach.` +
              (opts.caption ? ` Their caption: "${opts.caption}".` : "") +
              (opts.currentTask ? ` The task they're currently working on: "${opts.currentTask}".` : " They have no current task.") +
              `\n${INSTRUCTIONS(opts.today, opts.timezone)} When judging finished work, be fair: you're checking effort, not grading.`,
          },
        ],
      },
    ],
  });
  if (res.stop_reason === "refusal") return null;
  return res.parsed_output;
}

/**
 * Homework from anything typed or pasted: Claude when it's available, then the
 * built-in quick-list parser ("math p.112 due tmrw"), so it works without a key.
 * requireDue: the quick parser only keeps lines with a due day, for casual
 * texts where "thanks!" must not become an assignment.
 */
export async function extractHomework(
  text: string,
  opts: { now: Date; timezone: string; source: string; requireDue?: boolean },
): Promise<IntakeItem[]> {
  const today = localParts(opts.now, opts.timezone).date;
  let items: IntakeItem[] = [];
  try {
    items = await extractFromText(text, { today, timezone: opts.timezone, source: opts.source });
  } catch (err) {
    console.error("[intake] AI extraction failed, using quick parser", err);
  }
  return items.length ? items : parseQuickList(text, opts.now, opts.timezone, opts.source, { requireDue: opts.requireDue });
}

/** "Added 2: Math p.112 (Wed), Bio lab report (Fri)." */
export function describeAdded(items: IntakeItem[], tz: string, max = 5): string {
  const day = (d: Date) => new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", month: "numeric", day: "numeric" }).format(d);
  const list = items.slice(0, max).map((i) => `${i.course ? `${i.course} ` : ""}${i.title} (due ${day(i.dueAt)})`);
  const more = items.length > max ? `, and ${items.length - max} more` : "";
  return `${list.join(", ")}${more}`;
}
