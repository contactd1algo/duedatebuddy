import type { IntakeItem, SyncAdapter } from "./types";
import { estimateMinutes } from "./types";
import { zonedTime } from "../time";

/**
 * Any school system that publishes a calendar feed: Canvas, Schoology,
 * Blackboard, Brightspace (D2L), Moodle, PowerSchool, Teams, a teacher's Google
 * Calendar, and more. The student copies the feed URL (webcal:// or https://)
 * from their LMS calendar settings. Feeds don't carry submission status, so
 * completion comes from the student's reply or a photo.
 */

interface Prop { value: string; params: Record<string, string> }
type VEvent = Record<string, Prop>;

export function parseIcs(text: string): VEvent[] {
  // Unfold continuation lines (RFC 5545 3.1).
  const lines = text.replace(/\r\n/g, "\n").replace(/\n[ \t]/g, "").split("\n");
  const events: VEvent[] = [];
  let cur: VEvent | null = null;
  for (const line of lines) {
    if (line === "BEGIN:VEVENT" || line === "BEGIN:VTODO") cur = {};
    else if ((line === "END:VEVENT" || line === "END:VTODO") && cur) {
      events.push(cur);
      cur = null;
    } else if (cur) {
      const idx = line.indexOf(":");
      if (idx < 0) continue;
      const [name, ...rawParams] = line.slice(0, idx).split(";");
      const params = Object.fromEntries(rawParams.map((p) => p.split("=") as [string, string]));
      cur[name.toUpperCase()] = { value: unescape(line.slice(idx + 1)), params };
    }
  }
  return events;
}

const unescape = (v: string) => v.replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1");

export function icsDate(p: Prop, defaultTz: string): Date | null {
  const v = p.value.trim();
  const m = v.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/);
  if (!m) return null;
  const [, y, mo, d, hh, mi, , z] = m;
  const date = `${y}-${mo}-${d}`;
  if (!hh) return zonedTime(date, "23:59", p.params.TZID ?? defaultTz); // all-day: due end of day
  if (z) return new Date(`${date}T${hh}:${mi}:00Z`);
  return zonedTime(date, `${hh}:${mi}`, p.params.TZID ?? defaultTz);
}

/** Canvas and others append the course in brackets: "Lab report [Biology 101]". */
function splitCourse(summary: string): { title: string; course: string | null } {
  const m = summary.match(/^(.*?)\s*\[([^\]]+)\]\s*$/);
  return m ? { title: m[1], course: m[2] } : { title: summary, course: null };
}

export function icsItems(text: string, defaultTz: string, now: Date): IntakeItem[] {
  const out: IntakeItem[] = [];
  for (const ev of parseIcs(text)) {
    const when = ev.DUE ?? ev.DTEND ?? ev.DTSTART;
    const summary = ev.SUMMARY?.value;
    if (!when || !summary) continue;
    const dueAt = icsDate(ev.DUE ? ev.DUE : ev.DTSTART ?? when, defaultTz);
    if (!dueAt || dueAt.getTime() < now.getTime() - 3 * 86400_000) continue;
    const { title, course } = splitCourse(summary);
    out.push({
      externalId: ev.UID?.value ?? `${summary}-${dueAt.toISOString()}`,
      title,
      course,
      description: ev.DESCRIPTION?.value?.slice(0, 2000) ?? null,
      link: ev.URL?.value ?? null,
      dueAt,
      estMinutes: estimateMinutes(title),
      submitted: ev.STATUS?.value === "COMPLETED",
    });
  }
  return out;
}

export const icalAdapter: SyncAdapter<{ url: string; timezone: string }> = {
  kind: "ical",
  async fetch({ url, timezone }, now) {
    const res = await fetch(url.replace(/^webcal:\/\//i, "https://"));
    if (!res.ok) throw new Error(`Calendar feed -> ${res.status}`);
    return icsItems(await res.text(), timezone, now);
  },
};
