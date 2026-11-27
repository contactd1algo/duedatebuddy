/** Timezone helpers built on Intl, so no date library is needed. */

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;

export interface LocalParts {
  date: string; // YYYY-MM-DD
  minutes: number; // minutes since local midnight
  weekday: number; // 0 = Sunday
}

export function localParts(at: Date, timeZone: string): LocalParts {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    weekday: "short",
  });
  const p = Object.fromEntries(fmt.formatToParts(at).map((x) => [x.type, x.value]));
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday);
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    minutes: Number(p.hour) * 60 + Number(p.minute),
    weekday,
  };
}

export function hhmmToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + (m || 0);
}

/** True when `at` falls inside the [start, end) window, which may wrap midnight. */
export function inWindow(at: Date, timeZone: string, start: string, end: string): boolean {
  const now = localParts(at, timeZone).minutes;
  const s = hhmmToMinutes(start);
  const e = hhmmToMinutes(end);
  return s <= e ? now >= s && now < e : now >= s || now < e;
}

/** Next instant (minute precision) at or after `at` when local time equals `hhmm`. */
export function nextLocalTime(at: Date, timeZone: string, hhmm: string): Date {
  const target = hhmmToMinutes(hhmm);
  const cur = localParts(at, timeZone).minutes;
  let delta = target - cur;
  if (delta < 0) delta += 24 * 60;
  const out = new Date(at.getTime() + delta * MINUTE);
  out.setUTCSeconds(0, 0);
  // DST shifts can leave us an hour off; nudge until the local clock matches.
  for (let i = 0; i < 2 && localParts(out, timeZone).minutes !== target; i++) {
    const diff = target - localParts(out, timeZone).minutes;
    out.setTime(out.getTime() + diff * MINUTE);
  }
  return out;
}

/** UTC instant for a local wall-clock date + time in a timezone. */
export function zonedTime(date: string, hhmm: string, timeZone: string): Date {
  const guess = new Date(`${date}T${hhmm.padStart(5, "0")}:00Z`);
  const parts = localParts(guess, timeZone);
  const guessLocalMs = Date.parse(`${parts.date}T00:00:00Z`) + parts.minutes * MINUTE;
  const offset = guessLocalMs - guess.getTime();
  return new Date(guess.getTime() - offset);
}

export function formatLocal(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
  }).format(at);
}
