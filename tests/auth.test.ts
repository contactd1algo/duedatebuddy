import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  AuthError, LIMITS, consumeOAuthState, createOAuthState, createSession, endAllSessions, endSession,
  familyForSession, startVerification, verifyCode, type SignupData,
} from "@/lib/auth";
import { openDb, setDb, type Db } from "@/lib/db";
import { handleInbound, replan, requestOptIn, tick } from "@/lib/engine";
import { setMessenger } from "@/lib/messenger";
import { normalizePhone } from "@/lib/phone";
import * as repo from "@/lib/repo";
import { MINUTE } from "@/lib/time";

delete process.env.ANTHROPIC_API_KEY;
process.env.SIM_MODE = "0"; // codes must not be stored in plain text outside the simulator

const sent: { to: string; body: string }[] = [];
setMessenger({ sms: async (to, body) => void sent.push({ to, body }), call: async () => {} });
const lastCode = () => sent.at(-1)!.body.match(/\b(\d{6})\b/)![1];

const PARENT = "+15550002222";
const STUDENT = "+15550001111";
const t0 = new Date("2026-12-01T23:00:00Z"); // Tue 3pm PT
let db: Db;

const signup: SignupData = {
  parentName: "Sam", parentPhone: PARENT, parentEmail: null, timezone: "America/Los_Angeles",
  quietStart: "21:30", quietEnd: "07:00", schoolEnd: "15:00", kickoffTime: "15:30",
  studentName: "Maya", studentPhone: STUDENT, birthYear: 2010, coachStyle: "friendly",
};

async function family() {
  return repo.createFamily({
    parentName: "Sam", parentPhone: PARENT, parentEmail: null, timezone: "America/Los_Angeles",
    quietStart: "21:30", quietEnd: "07:00", kickoffTime: "15:30", digestTime: "20:00", phoneVerifiedAt: t0,
  });
}

beforeEach(async () => {
  if (db) await db.close();
  db = await openDb(undefined, { memory: true });
  setDb(db);
  sent.length = 0;
});
afterAll(async () => db && db.close());

describe("phone numbers", () => {
  it("normalizes what people type to E.164", () => {
    expect(normalizePhone("(555) 123-4567")).toBe("+15551234567");
    expect(normalizePhone("1 555 123 4567")).toBe("+15551234567");
    expect(normalizePhone("+44 7700 900123")).toBe("+447700900123");
    expect(normalizePhone("12345")).toBeNull();
    expect(normalizePhone("call me")).toBeNull();
  });
});

describe("one-time codes", () => {
  it("texts a 6-digit code and accepts it once", async () => {
    const ch = await startVerification({ phone: PARENT, purpose: "signup", payload: signup, at: t0 });
    expect(sent.at(-1)!.to).toBe(PARENT);
    const r = await verifyCode(ch, lastCode(), new Date(t0.getTime() + MINUTE));
    expect(r).toMatchObject({ phone: PARENT, purpose: "signup" });
    expect(r.payload?.studentName).toBe("Maya");
    await expect(verifyCode(ch, lastCode(), t0)).rejects.toThrow(AuthError);
  });

  it("stores only hashes of codes and challenges", async () => {
    const ch = await startVerification({ phone: PARENT, purpose: "signup", payload: signup, at: t0 });
    const dump = JSON.stringify(await db.query("SELECT * FROM auth_codes"));
    expect(dump).not.toContain(lastCode());
    expect(dump).not.toContain(ch);
  });

  it("expires after 10 minutes", async () => {
    const ch = await startVerification({ phone: PARENT, purpose: "signup", payload: signup, at: t0 });
    await expect(verifyCode(ch, lastCode(), new Date(t0.getTime() + 11 * MINUTE))).rejects.toThrow(/expired/);
  });

  it("locks after 5 wrong guesses, even if the 6th is right", async () => {
    const ch = await startVerification({ phone: PARENT, purpose: "signup", payload: signup, at: t0 });
    const code = lastCode();
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++) await expect(verifyCode(ch, wrong, t0)).rejects.toThrow(AuthError);
    await expect(verifyCode(ch, code, t0)).rejects.toThrow(/Too many/);
  });

  it("rate limits codes per phone number and per IP", async () => {
    for (let i = 0; i < LIMITS.perPhone15m; i++) await startVerification({ phone: PARENT, purpose: "signup", payload: signup, at: t0 });
    await expect(startVerification({ phone: PARENT, purpose: "signup", payload: signup, at: t0 })).rejects.toThrow(/Too many/);

    for (let i = 0; i < LIMITS.perIpHour; i++) {
      await startVerification({ phone: `+1555000${3000 + i}`, purpose: "login", ip: "203.0.113.9", at: t0 });
    }
    await expect(startVerification({ phone: "+15550009999", purpose: "login", ip: "203.0.113.9", at: t0 })).rejects.toThrow(/Too many/);
  });

  it("doesn't text numbers without an account on login, and doesn't say so", async () => {
    const ch = await startVerification({ phone: "+15550004444", purpose: "login", at: t0 });
    expect(ch).toBeTruthy();
    expect(sent).toHaveLength(0);
  });

  it("logs a registered parent in", async () => {
    await family();
    const ch = await startVerification({ phone: PARENT, purpose: "login", at: t0 });
    expect(sent.at(-1)!.to).toBe(PARENT);
    expect((await verifyCode(ch, lastCode(), t0)).purpose).toBe("login");
  });
});

describe("sessions", () => {
  it("maps a cookie token to its family until it expires or is ended", async () => {
    const f = await family();
    const token = await createSession(f.id, t0);
    expect((await familyForSession(token, t0))?.id).toBe(f.id);
    expect(await familyForSession("forged", t0)).toBeUndefined();
    expect(await familyForSession(token, new Date(t0.getTime() + 31 * 24 * 3600_000))).toBeUndefined();
    await endSession(token);
    expect(await familyForSession(token, t0)).toBeUndefined();
  });

  it("logs out everywhere", async () => {
    const f = await family();
    const a = await createSession(f.id, t0);
    const b = await createSession(f.id, t0);
    await endAllSessions(f.id);
    expect(await familyForSession(a, t0)).toBeUndefined();
    expect(await familyForSession(b, t0)).toBeUndefined();
  });

  it("uses one-time Google sign-in state bound to the family", async () => {
    const f = await family();
    const s = await repo.createStudent({ familyId: f.id, name: "Maya", phone: STUDENT });
    const state = await createOAuthState(f.id, s.id, t0);
    expect(await consumeOAuthState(state, t0)).toEqual({ familyId: f.id, studentId: s.id });
    expect(await consumeOAuthState(state, t0)).toBeUndefined();
  });
});

describe("student opt-in by text", () => {
  async function newStudent() {
    const f = await family();
    const s = await repo.createStudent({ familyId: f.id, name: "Maya", phone: STUDENT, studentAgreedAt: t0 });
    await repo.upsertAssignment({ studentId: s.id, source: "manual", title: "Bio lab", dueAt: new Date(t0.getTime() + 20 * 3600_000), estMinutes: 45 });
    await replan(s.id, t0);
    return { f, s };
  }

  it("sends a welcome text and nothing else until the student replies YES", async () => {
    const { f, s } = await newStudent();
    expect(await requestOptIn(s, f, t0)).toBe(true);
    expect(sent.at(-1)).toMatchObject({ to: STUDENT });
    expect(sent.at(-1)!.body).toMatch(/Reply YES/);
    expect(await requestOptIn(await repo.getStudent(s.id), f, new Date(t0.getTime() + MINUTE))).toBe(false); // throttled

    sent.length = 0;
    for (let i = 0; i <= 90; i++) await tick(new Date(t0.getTime() + i * MINUTE));
    expect(sent.filter((m) => m.to === STUDENT)).toHaveLength(0);

    const later = new Date(t0.getTime() + 95 * MINUTE);
    expect((await handleInbound(STUDENT, "what is this", later)).handledAs).toBe("opt_in_pending");
    const yes = await handleInbound(STUDENT, "Yes!", later);
    expect(yes.handledAs).toBe("opt_in_yes");
    expect((await repo.getStudent(s.id)).smsOptInAt).toBeTruthy();
    expect(sent.some((m) => m.to === PARENT && /said yes/.test(m.body))).toBe(true);
  });

  it("still answers a crisis message before opt-in", async () => {
    const { s } = await newStudent();
    const r = await handleInbound(STUDENT, "i want to kill myself", t0);
    expect(r.handledAs).toBe("crisis");
    expect((await repo.getStudent(s.id)).smsOptInAt).toBeNull();
  });
});
