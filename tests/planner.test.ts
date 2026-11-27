import { describe, expect, it } from "vitest";
import { planBlocks } from "@/lib/planner";
import { localParts, MINUTE } from "@/lib/time";

const tz = "America/Los_Angeles";
// Tue Dec 1 2026, 2:00pm PT
const now = new Date("2026-12-01T22:00:00Z");

describe("planner", () => {
  it("schedules earliest deadline first inside the window, in <=45 min blocks with breaks", () => {
    const plan = planBlocks({
      now,
      timeZone: tz,
      windowStart: "15:30",
      windowEnd: "21:00",
      assignments: [
        { id: 2, dueAt: new Date("2026-12-04T16:00:00Z"), minutesRemaining: 60 },
        { id: 1, dueAt: new Date("2026-12-02T16:00:00Z"), minutesRemaining: 90 },
      ],
    });
    expect(plan[0].assignmentId).toBe(1);
    expect(localParts(plan[0].start, tz).minutes).toBe(15 * 60 + 30);
    for (const b of plan) expect((b.end.getTime() - b.start.getTime()) / MINUTE).toBeLessThanOrEqual(45);
    for (let i = 1; i < plan.length; i++) {
      expect(plan[i].start.getTime() - plan[i - 1].end.getTime()).toBeGreaterThanOrEqual(10 * MINUTE);
    }
    const total = (id: number) => plan.filter((b) => b.assignmentId === id).reduce((m, b) => m + (b.end.getTime() - b.start.getTime()) / MINUTE, 0);
    expect(total(1)).toBe(90);
    expect(total(2)).toBe(60);
    expect(plan.every((b) => !b.late)).toBe(true);
  });

  it("respects the daily cap and spills to the next day", () => {
    const plan = planBlocks({
      now, timeZone: tz, windowStart: "15:30", windowEnd: "21:00", maxMinutesPerDay: 90,
      assignments: [{ id: 1, dueAt: new Date("2026-12-05T16:00:00Z"), minutesRemaining: 180 }],
    });
    const days = new Set(plan.map((b) => localParts(b.start, tz).date));
    expect(days.size).toBe(2);
  });

  it("plans around busy time", () => {
    const busy = [{ start: new Date("2026-12-01T23:30:00Z"), end: new Date("2026-12-02T01:00:00Z") }];
    const plan = planBlocks({
      now, timeZone: tz, windowStart: "15:30", windowEnd: "21:00", busy,
      assignments: [{ id: 1, dueAt: new Date("2026-12-03T16:00:00Z"), minutesRemaining: 30 }],
    });
    expect(plan[0].start.getTime()).toBeGreaterThanOrEqual(busy[0].end.getTime());
  });

  it("flags blocks that land after the deadline", () => {
    const plan = planBlocks({
      now, timeZone: tz, windowStart: "15:30", windowEnd: "21:00",
      assignments: [{ id: 1, dueAt: new Date("2026-12-01T23:45:00Z"), minutesRemaining: 60 }],
    });
    expect(plan.some((b) => b.late)).toBe(true);
  });
});
