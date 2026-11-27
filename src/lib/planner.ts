import { MINUTE, localParts, zonedTime } from "./time";

/**
 * Deterministic planner: earliest-deadline-first, placed as early as possible
 * inside the student's daily work window. Work is cut into focused blocks
 * (default 45 min) with short breaks between them, and capped per day so the
 * plan stays humane.
 */

export interface PlanInput {
  now: Date;
  timeZone: string;
  /** Daily window when homework blocks may be scheduled, local "HH:MM". */
  windowStart: string;
  windowEnd: string;
  weekendWindowStart?: string;
  assignments: { id: number; dueAt: Date; minutesRemaining: number }[];
  /** Already-scheduled blocks or other commitments to plan around. */
  busy?: { start: Date; end: Date }[];
  blockMinutes?: number;
  breakMinutes?: number;
  maxMinutesPerDay?: number;
  horizonDays?: number;
}

export interface PlannedBlock {
  assignmentId: number;
  start: Date;
  end: Date;
  /** True when the block ends after the assignment is due (plan is at risk). */
  late: boolean;
}

export function planBlocks(input: PlanInput): PlannedBlock[] {
  const blockMin = input.blockMinutes ?? 45;
  const breakMin = input.breakMinutes ?? 10;
  const maxPerDay = input.maxMinutesPerDay ?? 180;
  const horizon = input.horizonDays ?? 14;
  const minBlock = 15;

  const queue = input.assignments
    .filter((a) => a.minutesRemaining > 0)
    .map((a) => ({ ...a, left: a.minutesRemaining }))
    .sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());

  const busy = [...(input.busy ?? [])].sort((a, b) => a.start.getTime() - b.start.getTime());
  const out: PlannedBlock[] = [];
  const startCursor = roundUp(input.now, 5);

  for (let d = 0; d < horizon && queue.some((a) => a.left > 0); d++) {
    const dayDate = localParts(new Date(input.now.getTime() + d * 24 * 60 * MINUTE), input.timeZone);
    const weekend = dayDate.weekday === 0 || dayDate.weekday === 6;
    const ws = weekend && input.weekendWindowStart ? input.weekendWindowStart : input.windowStart;
    let cursor = zonedTime(dayDate.date, ws, input.timeZone);
    const dayEnd = zonedTime(dayDate.date, input.windowEnd, input.timeZone);
    if (cursor < startCursor) cursor = startCursor;
    let usedToday = busy
      .filter((b) => localParts(b.start, input.timeZone).date === dayDate.date)
      .reduce((sum, b) => sum + (b.end.getTime() - b.start.getTime()) / MINUTE, 0);

    while (cursor < dayEnd && usedToday < maxPerDay) {
      const task = queue.find((a) => a.left > 0);
      if (!task) break;

      // Skip past anything already booked.
      const clash = busy.find((b) => b.start < new Date(cursor.getTime() + minBlock * MINUTE) && b.end > cursor);
      if (clash) {
        cursor = new Date(clash.end.getTime() + breakMin * MINUTE);
        continue;
      }
      const nextBusy = busy.find((b) => b.start >= cursor);
      const roomUntil = Math.min(dayEnd.getTime(), nextBusy ? nextBusy.start.getTime() : Infinity);
      const room = (roomUntil - cursor.getTime()) / MINUTE;
      const len = Math.min(blockMin, task.left, room, maxPerDay - usedToday);
      if (len < Math.min(minBlock, task.left)) {
        if (nextBusy && nextBusy.start.getTime() < dayEnd.getTime()) {
          cursor = new Date(nextBusy.end.getTime() + breakMin * MINUTE);
          continue;
        }
        break;
      }
      const end = new Date(cursor.getTime() + len * MINUTE);
      out.push({ assignmentId: task.id, start: cursor, end, late: end > task.dueAt });
      task.left -= len;
      usedToday += len;
      cursor = new Date(end.getTime() + breakMin * MINUTE);
    }
  }
  return out;
}

function roundUp(d: Date, minutes: number): Date {
  const step = minutes * MINUTE;
  return new Date(Math.ceil(d.getTime() / step) * step);
}
