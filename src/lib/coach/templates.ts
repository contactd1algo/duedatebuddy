import type { Purpose } from "../escalation";

/**
 * Fallback copy used when no ANTHROPIC_API_KEY is set (and in tests). Claude
 * writes the real messages; these keep the loop working without it and double
 * as tone examples for the prompt.
 */
export interface MessageContext {
  studentName: string;
  parentName?: string;
  title: string;
  course?: string | null;
  dueText: string;
  firstStep?: string | null;
  minutes?: number;
}

export function templateFor(purpose: Purpose | "kickoff" | "parent_alert" | "digest", c: MessageContext): string {
  const what = c.course ? `${c.course}: ${c.title}` : c.title;
  const step = c.firstStep ? ` First step: ${c.firstStep}.` : "";
  switch (purpose) {
    case "reminder":
      return `Hey ${c.studentName}, time for ${what} (${c.minutes ?? 45} min).${step} Reply 1 = started, 2 = need 30 min, 3 = stuck.`;
    case "follow_up":
      return `Still on for ${what}? Reply 1 = started, 2 = need 30 min, 3 = stuck.`;
    case "direct":
      return `${what} is due ${c.dueText}. 10 minutes right now gets you moving.${step} Reply 1 when you start.`;
    case "mid_check":
      return `Halfway check on ${what}. How's it going? A word is fine.`;
    case "end_check":
      return `Time's up for this block of ${what}. Done? Reply done, or tell me what's left.`;
    case "heads_up_parent":
      return `I haven't heard back about ${what} (due ${c.dueText}), so I'm letting ${c.parentName ?? "your parent"} know. Reply anytime and we'll get it done.`;
    case "missed":
      return `We missed this block for ${what}. No stress, I'll find a new time and send it to you.`;
    case "kickoff":
      return `Afternoon ${c.studentName}! Today's plan: ${c.title}. I'll ping you when each block starts.`;
    case "parent_alert":
      return `DueDateBuddy: ${c.studentName} hasn't started ${what}, due ${c.dueText}, and hasn't replied to reminders. A quick check-in might help. (${c.studentName} has been told I'm letting you know.)`;
    case "digest":
      return c.title;
  }
}
