import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { getDb } from "./db";
import { getMessenger } from "./messenger";
import * as repo from "./repo";

/**
 * Login and phone verification, without passwords.
 *
 *  - A parent proves they own their mobile number with a 6-digit code sent by
 *    text. That happens at signup (before the family is created) and at every
 *    login.
 *  - A successful code starts a session: a random 256-bit token kept in an
 *    HttpOnly cookie. Only its SHA-256 hash is stored, so a database leak
 *    doesn't hand out live sessions.
 *  - Codes expire after 10 minutes, allow 5 guesses, and are rate limited per
 *    phone number and per IP address.
 *
 * This module has no Next.js imports so it can be unit tested; the cookie
 * handling lives in session.ts.
 *
 * Auth always uses the real clock, never the simulator's fast-forward clock.
 */

export const CODE_TTL_MS = 10 * 60_000;
export const SESSION_TTL_MS = 30 * 24 * 3600_000;
export const MAX_ATTEMPTS = 5;
export const LIMITS = { perPhone15m: 3, perPhoneDay: 10, perIpHour: 10 };

export type Purpose = "login" | "signup";

export interface SignupData {
  parentName: string;
  parentPhone: string;
  parentEmail: string | null;
  timezone: string;
  quietStart: string;
  quietEnd: string;
  schoolEnd: string;
  kickoffTime: string;
  studentName: string;
  studentPhone: string;
  birthYear: number | null;
  coachStyle: string;
}

export class AuthError extends Error {}

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
export const newToken = () => randomBytes(32).toString("base64url");

function sameHash(a: string, b: string) {
  const x = Buffer.from(a, "hex");
  const y = Buffer.from(b, "hex");
  return x.length === y.length && timingSafeEqual(x, y);
}

async function count(sql: string, params: unknown[]) {
  const db = await getDb();
  const [row] = await db.query<{ n: number | string }>(sql, params);
  return Number(row?.n ?? 0);
}

/**
 * Sends a code to `phone` and returns the challenge token the browser keeps
 * (in a short-lived cookie) to finish verification.
 *
 * For a login to a number with no account, nothing is sent but a challenge is
 * still returned, so the login page doesn't reveal which numbers have accounts.
 */
export async function startVerification(opts: {
  phone: string;
  purpose: Purpose;
  payload?: SignupData;
  ip?: string | null;
  at?: Date;
}): Promise<string> {
  const at = opts.at ?? new Date();
  const db = await getDb();
  await db.query("DELETE FROM auth_codes WHERE created_at < $1::timestamptz - interval '2 days'", [at]);
  await db.query("DELETE FROM sessions WHERE expires_at < $1", [at]);

  const since = (ms: number) => new Date(at.getTime() - ms);
  if (
    (await count("SELECT count(*) AS n FROM auth_codes WHERE phone = $1 AND created_at > $2", [opts.phone, since(15 * 60_000)])) >=
      LIMITS.perPhone15m ||
    (await count("SELECT count(*) AS n FROM auth_codes WHERE phone = $1 AND created_at > $2", [opts.phone, since(24 * 3600_000)])) >=
      LIMITS.perPhoneDay ||
    (opts.ip &&
      (await count("SELECT count(*) AS n FROM auth_codes WHERE ip = $1 AND created_at > $2", [opts.ip, since(3600_000)])) >=
        LIMITS.perIpHour)
  ) {
    throw new AuthError("Too many codes requested. Wait 15 minutes and try again.");
  }

  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const challenge = newToken();
  const sim = process.env.SIM_MODE === "1";
  await db.query(
    `INSERT INTO auth_codes (challenge_hash, phone, purpose, code_hash, payload, ip, sim_code, expires_at, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [
      sha256(challenge), opts.phone, opts.purpose, sha256(code),
      opts.payload ? JSON.stringify(opts.payload) : null, opts.ip ?? null,
      sim ? code : null, new Date(at.getTime() + CODE_TTL_MS), at,
    ],
  );

  const hasAccount = opts.purpose === "signup" || Boolean(await repo.familyByParentPhone(opts.phone));
  if (hasAccount) {
    await getMessenger().sms(
      opts.phone,
      `Your DueDateBuddy code is ${code}. It expires in 10 minutes. Don't share it with anyone.`,
    );
  }
  return challenge;
}

/** The phone number a challenge was sent to, for display ("code sent to ...1234"). */
export async function challengeInfo(challenge: string, at = new Date()) {
  const db = await getDb();
  const [row] = await db.query<{ phone: string; purpose: Purpose; sim_code: string | null; payload: string | null }>(
    "SELECT phone, purpose, sim_code, payload FROM auth_codes WHERE challenge_hash = $1 AND used_at IS NULL AND expires_at > $2",
    [sha256(challenge), at],
  );
  if (!row) return undefined;
  return {
    phone: row.phone,
    purpose: row.purpose,
    /** Only in SIM_MODE, where no real text is sent. */
    simCode: row.sim_code,
    payload: row.payload ? (JSON.parse(row.payload) as SignupData) : undefined,
  };
}

/** Checks a code. Returns the verified phone, purpose and signup data, or throws. */
export async function verifyCode(challenge: string, code: string, at = new Date()) {
  const db = await getDb();
  const [row] = await db.query<{
    id: number; phone: string; purpose: Purpose; code_hash: string; payload: string | null;
    attempts: number; expires_at: Date; used_at: Date | null;
  }>("SELECT * FROM auth_codes WHERE challenge_hash = $1", [sha256(challenge)]);

  if (!row || row.used_at || new Date(row.expires_at) <= at) throw new AuthError("That code has expired. Request a new one.");
  if (row.attempts >= MAX_ATTEMPTS) throw new AuthError("Too many wrong tries. Request a new code.");
  await db.query("UPDATE auth_codes SET attempts = attempts + 1 WHERE id = $1", [row.id]);

  if (!sameHash(sha256(code.replace(/\D/g, "")), row.code_hash)) {
    const left = MAX_ATTEMPTS - row.attempts - 1;
    throw new AuthError(left > 0 ? `That code isn't right. ${left} tries left.` : "Too many wrong tries. Request a new code.");
  }
  await db.query("UPDATE auth_codes SET used_at = $2 WHERE id = $1", [row.id, at]);

  return {
    phone: row.phone,
    purpose: row.purpose,
    payload: row.payload ? (JSON.parse(row.payload) as SignupData) : undefined,
  };
}

// ---- sessions ---------------------------------------------------------------

export async function createSession(familyId: number, at = new Date()): Promise<string> {
  const token = newToken();
  const db = await getDb();
  await db.query("INSERT INTO sessions (token_hash, family_id, expires_at, created_at) VALUES ($1,$2,$3,$4)", [
    sha256(token), familyId, new Date(at.getTime() + SESSION_TTL_MS), at,
  ]);
  return token;
}

export async function familyForSession(token: string | undefined | null, at = new Date()) {
  if (!token) return undefined;
  const db = await getDb();
  const [row] = await db.query<{ family_id: number }>(
    "SELECT family_id FROM sessions WHERE token_hash = $1 AND expires_at > $2",
    [sha256(token), at],
  );
  return row ? repo.getFamily(row.family_id) : undefined;
}

export async function endSession(token: string | undefined | null) {
  if (!token) return;
  const db = await getDb();
  await db.query("DELETE FROM sessions WHERE token_hash = $1", [sha256(token)]);
}

/** Signs a family out everywhere, e.g. after a lost phone. */
export async function endAllSessions(familyId: number) {
  const db = await getDb();
  await db.query("DELETE FROM sessions WHERE family_id = $1", [familyId]);
}

// ---- Google sign-in state -----------------------------------------------------

/** One-time state for the Google OAuth round trip, bound to the family and student. */
export async function createOAuthState(familyId: number, studentId: number, at = new Date()) {
  const state = newToken();
  const db = await getDb();
  await db.query("DELETE FROM oauth_states WHERE expires_at < $1", [at]);
  await db.query("INSERT INTO oauth_states (state_hash, family_id, student_id, expires_at) VALUES ($1,$2,$3,$4)", [
    sha256(state), familyId, studentId, new Date(at.getTime() + 15 * 60_000),
  ]);
  return state;
}

export async function consumeOAuthState(state: string, at = new Date()) {
  const db = await getDb();
  const [row] = await db.query<{ family_id: number; student_id: number }>(
    "DELETE FROM oauth_states WHERE state_hash = $1 AND expires_at > $2 RETURNING family_id, student_id",
    [sha256(state), at],
  );
  return row ? { familyId: row.family_id, studentId: row.student_id } : undefined;
}
