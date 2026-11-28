import { MINUTE, hhmmToMinutes, inWindow, localParts } from "./time";

/**
 * When the coach must stay silent:
 *  - nightly quiet hours (default 9:30pm to 7am), every day
 *  - school hours on weekdays, until school ends (default 3pm)
 */
export interface QuietSettings {
  timezone: string;
  quietStart: string;
  quietEnd: string;
  schoolEnd: string;
}

export function isQuiet(at: Date, f: QuietSettings): boolean {
  if (inWindow(at, f.timezone, f.quietStart, f.quietEnd)) return true;
  const { weekday, minutes } = localParts(at, f.timezone);
  const schoolDay = weekday >= 1 && weekday <= 5;
  return schoolDay && minutes < hhmmToMinutes(f.schoolEnd);
}

/** First minute at or after `at` when messages may go out again. */
export function quietEndsAt(at: Date, f: QuietSettings): Date {
  const t = new Date(Math.ceil(at.getTime() / (5 * MINUTE)) * 5 * MINUTE);
  for (let i = 0; i < 12 * 48 && isQuiet(t, f); i++) t.setTime(t.getTime() + 5 * MINUTE);
  return t;
}
