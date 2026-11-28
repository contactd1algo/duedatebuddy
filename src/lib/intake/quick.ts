import { localParts, zonedTime } from "../time";
import { estimateMinutes, type IntakeItem } from "./types";

/**
 * Reads quick homework lists people type, with no AI needed:
 *
 *   math p.112 1-20 due tmrw
 *   bio lab report fri
 *   english: read ch 6 by monday; spanish vocab 12/4
 *
 * One assignment per line (or per ";"). Each needs a due day: today, tonight,
 * tomorrow/tmrw, a weekday, "next <weekday>", or a date like 12/4. A line
 * without one is due the next school day. Work is due at 8am unless a time
 * is given ("fri 11:59pm").
 */

const COURSES: Record<string, string> = {
  math: "Math", algebra: "Algebra", alg: "Algebra", geometry: "Geometry", geo: "Geometry", calc: "Calculus", calculus: "Calculus",
  precalc: "Precalculus", stats: "Statistics", bio: "Biology", biology: "Biology", chem: "Chemistry", chemistry: "Chemistry",
  physics: "Physics", science: "Science", sci: "Science", english: "English", eng: "English", ela: "English", lit: "Literature",
  history: "History", hist: "History", apush: "US History", gov: "Government", econ: "Economics", psych: "Psychology",
  spanish: "Spanish", french: "French", german: "German", latin: "Latin", chinese: "Chinese", art: "Art", music: "Music",
  health: "Health", cs: "Computer Science", coding: "Computer Science", "social studies": "Social Studies",
};

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const DAY_RE = "(sun|mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?)(?:day)?";

function addDays(date: string, n: number) {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Next school day after `date` (skips Sat/Sun). */
function nextSchoolDay(date: string) {
  let d = addDays(date, 1);
  while ([0, 6].includes(new Date(`${d}T12:00:00Z`).getUTCDay())) d = addDays(d, 1);
  return d;
}

export function parseQuickLine(
  line: string,
  now: Date,
  tz: string,
): { title: string; course: string | null; date: string; time: string; explicitDue: boolean } | null {
  let text = line.trim().replace(/^[-*•\d.)\s]+(?=\D)/, "").trim();
  if (text.length < 3 || !/[a-z]/i.test(text)) return null;
  const today = localParts(now, tz).date;
  let date: string | null = null;
  let time = "08:00";

  const take = (re: RegExp, fn: (m: RegExpMatchArray) => void) => {
    const m = text.match(re);
    if (m) {
      fn(m);
      text = text.replace(m[0], " ");
    }
  };

  take(/\b(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i, (m) => {
    let h = Number(m[1]) % 12;
    if (m[3].toLowerCase() === "pm") h += 12;
    time = `${String(h).padStart(2, "0")}:${m[2] ?? "00"}`;
  });
  take(/\b(?:due|by|for|on)?\s*(today|tonight)\b/i, () => { date = today; if (time === "08:00") time = "23:59"; });
  if (!date) take(/\b(?:due|by|for|on)?\s*(tomorrow|tmrw|tmr|tmw|tom)\b/i, () => { date = addDays(today, 1); });
  if (!date) take(/\b(?:due|by|for|on)?\s*(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/i, (m) => {
    const year = m[3] ? (m[3].length === 2 ? `20${m[3]}` : m[3]) : today.slice(0, 4);
    let d = `${year}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
    if (!m[3] && d < today) d = `${Number(year) + 1}${d.slice(4)}`; // "1/5" in December means next year
    date = d;
  });
  if (!date) take(new RegExp(`\\b(?:due|by|for|on)?\\s*(next\\s+)?${DAY_RE}\\b`, "i"), (m) => {
    const target = DAYS.indexOf(m[2].slice(0, 3).toLowerCase());
    const cur = new Date(`${today}T12:00:00Z`).getUTCDay();
    let delta = (target - cur + 7) % 7 || 7;
    if (m[1]) delta += delta < 7 ? 7 : 0;
    date = addDays(today, delta);
  });
  text = text.replace(/\b(due|by)\s*$/i, "").replace(/\s{2,}/g, " ").replace(/^[\s:,-]+|[\s:,-]+$/g, "");
  const explicitDue = date !== null;
  if (!date) date = nextSchoolDay(today);
  if (!text) return null;

  let course: string | null = null;
  const lower = text.toLowerCase();
  for (const [key, name] of Object.entries(COURSES)) {
    if (lower === key) break; // "math" alone is a course, not a title: keep it as the title
    if (lower.startsWith(`${key} `) || lower.startsWith(`${key}:`) || lower.startsWith(`${key} -`)) {
      course = name;
      text = text.slice(key.length).replace(/^[\s:,-]+/, "");
      break;
    }
  }
  const title = text.charAt(0).toUpperCase() + text.slice(1);
  return { title, course, date: date as string, time, explicitDue };
}

/** Splits a typed list into assignments. Lines that can't be homework are skipped. */
export function parseQuickList(
  text: string,
  now: Date,
  tz: string,
  source: string,
  opts: { requireDue?: boolean } = {},
): IntakeItem[] {
  const out: IntakeItem[] = [];
  for (const raw of text.split(/\r?\n|;/)) {
    const p = parseQuickLine(raw, now, tz);
    if (!p || (opts.requireDue && !p.explicitDue)) continue;
    if (/^(none|nothing|no|no homework|nothing new|no hw|nope|n\/a)$/i.test(p.title)) continue;
    out.push({
      externalId: `${source}-${p.title.toLowerCase().replace(/\W+/g, "-")}-${p.date}`,
      title: p.title,
      course: p.course,
      dueAt: zonedTime(p.date, p.time, tz),
      estMinutes: estimateMinutes(p.title),
    });
  }
  return out;
}
