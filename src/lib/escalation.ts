import { HOUR, MINUTE } from "./time";

/**
 * The escalation ladder, as a pure function.
 *
 * Every work block is a small state machine. The scheduler calls `decide()`
 * whenever a block's `next_check_at` has passed; `decide()` says what to send
 * (if anything) and when to look again. No I/O happens here, which keeps the
 * nagging logic easy to test and reason about.
 *
 * Rungs:
 *   1 Reminder       block start
 *   2 Follow-up      no reply after `followUpAfter`
 *   3 Direct         no reply after `directAfter`, repeated `directRepeats` times
 *   4 Call           optional AI voice call (off in the MVP)
 *   5 Parent alert   due within 24h, or too many missed blocks this week
 * Any reply from the student drops the block back to rung 0.
 */

export type BlockStatus =
  | "scheduled" // not started yet
  | "pending" // reminder sent, waiting for the student to start
  | "active" // student said they started
  | "done"
  | "missed";

export interface BlockState {
  status: BlockStatus;
  startAt: Date;
  endAt: Date;
  rung: number;
  nudgesAtRung: number;
  snoozes: number;
  nextCheckAt: Date | null;
  called: boolean;
  parentAlerted: boolean;
}

export interface DecideContext {
  now: Date;
  dueAt: Date;
  /** True when `now` is inside the family's quiet hours. */
  quiet: boolean;
  /** When quiet hours end (only read when `quiet` is true). */
  quietEndsAt: Date | null;
  sentLastHour: number;
  sentToday: number;
  missedThisWeek: number;
  policy?: Partial<Policy>;
}

export interface Policy {
  followUpAfter: number;
  directAfter: number;
  directEvery: number;
  directRepeats: number;
  voiceEnabled: boolean;
  maxPerHour: number;
  maxPerDay: number;
  capBackoff: number;
  parentAlertWithin: number;
  missedBlocksForParent: number;
}

export const DEFAULT_POLICY: Policy = {
  followUpAfter: 15 * MINUTE,
  directAfter: 30 * MINUTE,
  directEvery: 20 * MINUTE,
  directRepeats: 2,
  voiceEnabled: false,
  maxPerHour: 4,
  maxPerDay: 14,
  capBackoff: 20 * MINUTE,
  parentAlertWithin: 24 * HOUR,
  missedBlocksForParent: 3,
};

/** Intensity 0 (earned autonomy) stretches every interval; 2 tightens them. */
export function policyForIntensity(intensity: number): Partial<Policy> {
  const scale = intensity <= 0 ? 2 : intensity >= 2 ? 0.66 : 1;
  return {
    followUpAfter: DEFAULT_POLICY.followUpAfter * scale,
    directAfter: DEFAULT_POLICY.directAfter * scale,
    directEvery: DEFAULT_POLICY.directEvery * scale,
  };
}

export type Action =
  | { kind: "student"; purpose: Purpose; rung: number }
  | { kind: "call"; rung: 4 }
  | { kind: "parent_alert"; rung: 5; reason: "due_soon" | "missed_pattern" };

export type Purpose =
  | "reminder"
  | "follow_up"
  | "direct"
  | "mid_check"
  | "end_check"
  | "heads_up_parent"
  | "missed";

export interface Decision {
  actions: Action[];
  next: Partial<BlockState>;
}

const none = (next: Partial<BlockState> = {}): Decision => ({ actions: [], next });

export function decide(block: BlockState, ctx: DecideContext): Decision {
  const p: Policy = { ...DEFAULT_POLICY, ...ctx.policy };
  const { now } = ctx;

  if (block.status === "done" || block.status === "missed") return none({ nextCheckAt: null });
  if (block.nextCheckAt && now < block.nextCheckAt) return none();
  if (block.status === "scheduled" && now < block.startAt) return none({ nextCheckAt: block.startAt });

  // Quiet hours: nothing goes out. Look again when they end.
  if (ctx.quiet) return none({ nextCheckAt: ctx.quietEndsAt ?? new Date(now.getTime() + HOUR) });

  // Message caps protect against a runaway loop and against harassment.
  if (ctx.sentLastHour >= p.maxPerHour || ctx.sentToday >= p.maxPerDay) {
    return none({ nextCheckAt: new Date(now.getTime() + p.capBackoff) });
  }

  const at = (ms: number) => new Date(now.getTime() + ms);
  const dueSoon = ctx.dueAt.getTime() - now.getTime() <= p.parentAlertWithin;

  switch (block.status) {
    case "scheduled":
      return {
        actions: [{ kind: "student", purpose: "reminder", rung: 1 }],
        next: { status: "pending", rung: 1, nudgesAtRung: 1, nextCheckAt: at(p.followUpAfter) },
      };

    case "active": {
      // Student is working. Check in halfway and at the end of the block.
      const mid = new Date((block.startAt.getTime() + block.endAt.getTime()) / 2);
      if (now < block.endAt && block.rung === 0 && now >= mid) {
        return {
          actions: [{ kind: "student", purpose: "mid_check", rung: 0 }],
          next: { rung: 0, nudgesAtRung: 1, nextCheckAt: block.endAt },
        };
      }
      if (now >= block.endAt) {
        // End-of-block check. Silence after it escalates like a missed start.
        return {
          actions: [{ kind: "student", purpose: "end_check", rung: 1 }],
          next: { status: "pending", rung: 1, nudgesAtRung: 1, nextCheckAt: at(p.followUpAfter) },
        };
      }
      return none({ nextCheckAt: now < mid ? mid : block.endAt });
    }

    case "pending":
      return escalate(block, ctx, p, dueSoon, at);
  }
}

function escalate(
  block: BlockState,
  ctx: DecideContext,
  p: Policy,
  dueSoon: boolean,
  at: (ms: number) => Date,
): Decision {
  if (block.rung <= 1) {
    return {
      actions: [{ kind: "student", purpose: "follow_up", rung: 2 }],
      next: { rung: 2, nudgesAtRung: 1, nextCheckAt: at(p.directAfter) },
    };
  }
  if (block.rung === 2 || (block.rung === 3 && block.nudgesAtRung < p.directRepeats)) {
    const count = block.rung === 3 ? block.nudgesAtRung + 1 : 1;
    return {
      actions: [{ kind: "student", purpose: "direct", rung: 3 }],
      next: { rung: 3, nudgesAtRung: count, nextCheckAt: at(p.directEvery) },
    };
  }
  if (p.voiceEnabled && !block.called) {
    return {
      actions: [{ kind: "call", rung: 4 }],
      next: { rung: 4, nudgesAtRung: 1, called: true, nextCheckAt: at(p.directEvery) },
    };
  }

  // Top of the ladder for this block.
  const missedPattern = ctx.missedThisWeek + 1 >= p.missedBlocksForParent;
  if (!block.parentAlerted && (dueSoon || missedPattern)) {
    return {
      actions: [
        // Transparency rule: the student hears it first.
        { kind: "student", purpose: "heads_up_parent", rung: 5 },
        { kind: "parent_alert", rung: 5, reason: dueSoon ? "due_soon" : "missed_pattern" },
      ],
      next: { rung: 5, nudgesAtRung: 1, parentAlerted: true, nextCheckAt: at(p.directEvery * 2) },
    };
  }

  // Nothing left to escalate: mark the block missed so the planner reschedules.
  return {
    actions: [{ kind: "student", purpose: "missed", rung: block.rung }],
    next: { status: "missed", nextCheckAt: null },
  };
}

/** What a student reply does to a block. Any reply resets the ladder. */
export type ReplyEffect =
  | { kind: "started" }
  | { kind: "snooze"; minutes: number }
  | { kind: "done" }
  | { kind: "engaged" }; // stuck, a question, chit-chat: still counts as engagement

export const MAX_SNOOZES = 2;
export const MAX_SNOOZE_MINUTES = 45;

export function applyReply(block: BlockState, effect: ReplyEffect, now: Date): Partial<BlockState> & {
  snoozeDenied?: boolean;
} {
  const reset = { rung: 0, nudgesAtRung: 0 };
  switch (effect.kind) {
    case "started": {
      const duration = block.endAt.getTime() - block.startAt.getTime();
      const startAt = now;
      const endAt = new Date(now.getTime() + duration);
      const mid = new Date(now.getTime() + duration / 2);
      return { ...reset, status: "active", startAt, endAt, nextCheckAt: mid };
    }
    case "snooze": {
      if (block.snoozes >= MAX_SNOOZES) {
        return { ...reset, status: "pending", rung: 1, nudgesAtRung: 1, snoozeDenied: true, nextCheckAt: new Date(now.getTime() + 10 * MINUTE) };
      }
      const minutes = Math.min(Math.max(effect.minutes, 5), MAX_SNOOZE_MINUTES);
      const duration = block.endAt.getTime() - block.startAt.getTime();
      const startAt = new Date(now.getTime() + minutes * MINUTE);
      return {
        ...reset,
        status: "scheduled",
        snoozes: block.snoozes + 1,
        startAt,
        endAt: new Date(startAt.getTime() + duration),
        nextCheckAt: startAt,
      };
    }
    case "done":
      return { ...reset, status: "done", nextCheckAt: null };
    case "engaged":
      // Give them breathing room before the ladder restarts from rung 1.
      return {
        ...reset,
        status: block.status === "active" ? "active" : "pending",
        rung: block.status === "active" ? 0 : 1,
        nudgesAtRung: block.status === "active" ? 0 : 1,
        nextCheckAt: new Date(now.getTime() + 20 * MINUTE),
      };
  }
}
