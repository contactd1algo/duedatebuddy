/**
 * First, deterministic layer of the wellbeing check. Runs on every inbound
 * message before (and independently of) the model, so a crisis signal is never
 * missed because an API call failed. The model adds a second layer.
 */

export type RiskLevel = "none" | "concern" | "crisis";

const CRISIS = [
  /\bkill(ing)? my ?self\b/i,
  /\bsuicid/i,
  /\bwant(ed)? to die\b/i,
  /\bend (it all|my life)\b/i,
  /\bno reason to (live|be here)\b/i,
  /\b(cut|cutting|hurt|hurting|harm|harming) my ?self\b/i,
  /\bself[- ]?harm/i,
  /\bbetter off (dead|without me)\b/i,
  /\b(he|she|they|dad|mom|someone) (hits|hurts|beats) me\b/i,
];

const CONCERN = [
  /\bcan'?t (do|take) (this|it) anymore\b/i,
  /\bhate my ?self\b/i,
  /\bpanic(king)? attack/i,
  /\b(so|really|super) (stressed|anxious|overwhelmed)\b/i,
  /\bhaven'?t slept\b/i,
  /\bi'?m (worthless|a failure|so stupid)\b/i,
];

export function keywordRisk(text: string): RiskLevel {
  if (CRISIS.some((r) => r.test(text))) return "crisis";
  if (CONCERN.some((r) => r.test(text))) return "concern";
  return "none";
}

export function maxRisk(a: RiskLevel, b: RiskLevel): RiskLevel {
  const order: RiskLevel[] = ["none", "concern", "crisis"];
  return order[Math.max(order.indexOf(a), order.indexOf(b))];
}

/** Sent immediately on a crisis signal. Nudging pauses for this student. */
export const CRISIS_REPLY =
  "I'm really glad you told me. Homework can wait. You matter more. " +
  "If you're thinking about hurting yourself, please call or text 988 (Suicide & Crisis Lifeline) " +
  "or text HOME to 741741, any time. If you're in danger right now, call 911. " +
  "I'm letting your parent know so someone can check in with you.";

export const CONCERN_REPLY_SUFFIX =
  " It sounds like a lot right now. Want to take 10 minutes, then pick the smallest piece together?";
