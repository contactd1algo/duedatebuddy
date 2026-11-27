import type { IntakeItem, SyncAdapter } from "./types";
import { estimateMinutes } from "./types";

/**
 * Canvas LMS via the Planner API, using a student access token
 * (Canvas > Account > Settings > New Access Token). Planner items include
 * assignments, quizzes and graded discussions, with submission status.
 */

interface PlannerItem {
  plannable_id: number;
  plannable_type: string;
  plannable_date?: string;
  context_name?: string;
  html_url?: string;
  plannable: { title?: string; due_at?: string; details?: string };
  submissions?: false | { submitted?: boolean; excused?: boolean; graded?: boolean };
}

const PLANNABLE = new Set(["assignment", "quiz", "discussion_topic", "wiki_page"]);

export function canvasItems(rows: PlannerItem[]): IntakeItem[] {
  const out: IntakeItem[] = [];
  for (const r of rows) {
    if (!PLANNABLE.has(r.plannable_type)) continue;
    const due = r.plannable.due_at ?? r.plannable_date;
    const title = r.plannable.title;
    if (!due || !title) continue;
    const sub = r.submissions || undefined;
    out.push({
      externalId: `${r.plannable_type}-${r.plannable_id}`,
      title,
      course: r.context_name ?? null,
      link: r.html_url ?? null,
      dueAt: new Date(due),
      estMinutes: estimateMinutes(title),
      submitted: Boolean(sub?.submitted || sub?.excused),
    });
  }
  return out;
}

export const canvasAdapter: SyncAdapter<{ baseUrl: string; token: string }> = {
  kind: "canvas",
  async fetch({ baseUrl, token }, now) {
    const base = baseUrl.replace(/\/+$/, "");
    const start = new Date(now.getTime() - 3 * 86400_000).toISOString();
    const end = new Date(now.getTime() + 30 * 86400_000).toISOString();
    let url: string | null = `${base}/api/v1/planner/items?start_date=${start}&end_date=${end}&per_page=100`;
    const rows: PlannerItem[] = [];
    for (let page = 0; url && page < 5; page++) {
      const res: Response = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
      if (!res.ok) throw new Error(`Canvas planner -> ${res.status}`);
      rows.push(...((await res.json()) as PlannerItem[]));
      // Canvas paginates with Link headers.
      url = res.headers.get("link")?.match(/<([^>]+)>;\s*rel="next"/)?.[1] ?? null;
    }
    return canvasItems(rows);
  },
};
