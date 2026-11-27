/**
 * Homework intake is pluggable. Two kinds of sources feed the same pipeline:
 *
 *  - Sync sources are polled on a schedule (Google Classroom, Canvas, any
 *    school calendar feed). They know submission status, so "turned in"
 *    can close an assignment automatically.
 *  - Capture channels are pushed by people: a photo or screenshot texted to the
 *    coach, a forwarded teacher email, a pasted list, a plain SMS, or the web
 *    form. Claude reads the content and extracts assignments.
 *
 * Both produce IntakeItems, which are upserted (deduped by source + externalId)
 * and trigger a replan.
 */
export interface IntakeItem {
  externalId: string;
  title: string;
  course?: string | null;
  description?: string | null;
  link?: string | null;
  dueAt: Date;
  estMinutes?: number;
  /** True when the source says the work is already submitted. */
  submitted?: boolean;
}

export interface SyncAdapter<Config = unknown> {
  kind: string;
  fetch(config: Config, now: Date): Promise<IntakeItem[]>;
}

/** Rough first-pass estimate from the title; refined from history over time. */
export function estimateMinutes(title: string): number {
  const t = title.toLowerCase();
  if (/essay|paper|report|project|research/.test(t)) return 120;
  if (/lab|presentation|study guide|review|test|exam/.test(t)) return 75;
  if (/quiz|reading|vocab|worksheet|practice|discussion/.test(t)) return 30;
  return 45;
}
