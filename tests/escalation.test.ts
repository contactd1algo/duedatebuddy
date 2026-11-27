import { describe, expect, it } from "vitest";
import { applyReply, decide, type BlockState, type DecideContext } from "@/lib/escalation";
import { HOUR, MINUTE } from "@/lib/time";

const t0 = new Date("2026-12-01T23:30:00Z"); // 3:30pm PT
const block = (over: Partial<BlockState> = {}): BlockState => ({
  status: "scheduled",
  startAt: t0,
  endAt: new Date(t0.getTime() + 45 * MINUTE),
  rung: 0,
  nudgesAtRung: 0,
  snoozes: 0,
  nextCheckAt: t0,
  called: false,
  parentAlerted: false,
  ...over,
});
const ctx = (now: Date, over: Partial<DecideContext> = {}): DecideContext => ({
  now,
  dueAt: new Date(t0.getTime() + 16 * HOUR),
  quiet: false,
  quietEndsAt: null,
  sentLastHour: 0,
  sentToday: 0,
  missedThisWeek: 0,
  ...over,
});

/** Run the ladder with no replies and collect what gets sent. */
function climb(start: BlockState, c: Partial<DecideContext> = {}) {
  let b = start;
  let now = t0;
  const log: string[] = [];
  for (let i = 0; i < 12; i++) {
    const d = decide(b, ctx(now, c));
    for (const a of d.actions) log.push(a.kind === "student" ? `${a.purpose}@${a.rung}` : `${a.kind}@${a.rung}`);
    b = { ...b, ...d.next };
    if (!b.nextCheckAt || b.status === "missed") break;
    now = b.nextCheckAt;
  }
  return { log, final: b };
}

describe("escalation ladder", () => {
  it("does nothing before the block starts", () => {
    const d = decide(block(), ctx(new Date(t0.getTime() - MINUTE)));
    expect(d.actions).toEqual([]);
  });

  it("climbs reminder -> follow-up -> direct x2 -> parent heads-up when due soon", () => {
    const { log, final } = climb(block());
    expect(log).toEqual([
      "reminder@1",
      "follow_up@2",
      "direct@3",
      "direct@3",
      "heads_up_parent@5",
      "parent_alert@5",
      "missed@5",
    ]);
    expect(final.status).toBe("missed");
    expect(final.parentAlerted).toBe(true);
  });

  it("skips the parent when the deadline is far away and the student has no missed pattern", () => {
    const { log } = climb(block(), { dueAt: new Date(t0.getTime() + 5 * 24 * HOUR) });
    expect(log).not.toContain("parent_alert@5");
    expect(log.at(-1)).toBe("missed@3");
  });

  it("alerts the parent on a pattern of missed blocks even when the deadline is far", () => {
    const { log } = climb(block(), { dueAt: new Date(t0.getTime() + 5 * 24 * HOUR), missedThisWeek: 2 });
    expect(log).toContain("parent_alert@5");
  });

  it("calls before alerting the parent when voice is enabled", () => {
    const { log } = climb(block(), { policy: { voiceEnabled: true } });
    expect(log.indexOf("call@4")).toBeGreaterThan(-1);
    expect(log.indexOf("call@4")).toBeLessThan(log.indexOf("parent_alert@5"));
  });

  it("sends nothing during quiet hours and waits until they end", () => {
    const end = new Date(t0.getTime() + 10 * HOUR);
    const d = decide(block(), ctx(t0, { quiet: true, quietEndsAt: end }));
    expect(d.actions).toEqual([]);
    expect(d.next.nextCheckAt).toEqual(end);
  });

  it("backs off when the hourly cap is hit", () => {
    const d = decide(block(), ctx(t0, { sentLastHour: 4 }));
    expect(d.actions).toEqual([]);
    expect(d.next.nextCheckAt!.getTime()).toBe(t0.getTime() + 20 * MINUTE);
  });

  it("checks in halfway and at the end of an active block", () => {
    const active = block({ status: "active", nextCheckAt: null });
    const mid = new Date(t0.getTime() + 23 * MINUTE);
    const d1 = decide(active, ctx(mid));
    expect(d1.actions[0]).toMatchObject({ purpose: "mid_check" });
    const after = { ...active, ...d1.next };
    const d2 = decide(after, ctx(active.endAt));
    expect(d2.actions[0]).toMatchObject({ purpose: "end_check" });
    expect(d2.next.status).toBe("pending");
  });
});

describe("replies", () => {
  it("any reply resets the ladder; 'started' activates the block", () => {
    const b = block({ status: "pending", rung: 3, nudgesAtRung: 2 });
    const now = new Date(t0.getTime() + 70 * MINUTE);
    const p = applyReply(b, { kind: "started" }, now);
    expect(p).toMatchObject({ status: "active", rung: 0 });
    expect(p.endAt!.getTime() - p.startAt!.getTime()).toBe(45 * MINUTE);
  });

  it("allows two snoozes, then says no", () => {
    let b = block({ status: "pending", rung: 1 });
    for (let i = 0; i < 2; i++) {
      const p = applyReply(b, { kind: "snooze", minutes: 30 }, t0);
      expect(p.snoozeDenied).toBeUndefined();
      b = { ...b, ...p };
    }
    expect(b.snoozes).toBe(2);
    expect(applyReply(b, { kind: "snooze", minutes: 30 }, t0).snoozeDenied).toBe(true);
  });

  it("caps snooze length", () => {
    const p = applyReply(block({ status: "pending" }), { kind: "snooze", minutes: 240 }, t0);
    expect(p.startAt!.getTime() - t0.getTime()).toBe(45 * MINUTE);
  });
});
