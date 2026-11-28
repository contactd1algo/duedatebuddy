import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { openDb, setDb, type Db } from "@/lib/db";
import { handleInbound, tick } from "@/lib/engine";
import { parseQuickList } from "@/lib/intake/quick";
import { setMessenger } from "@/lib/messenger";
import * as repo from "@/lib/repo";
import { MINUTE } from "@/lib/time";

// Offline: no API key, so typed lists go through the quick parser.
delete process.env.ANTHROPIC_API_KEY;
process.env.SIM_MODE = "1";

const sent: { to: string; body: string }[] = [];
setMessenger({ sms: async (to, body) => void sent.push({ to, body }), call: async () => {} });

const TZ = "America/Los_Angeles";
const STUDENT = "+15550001111";
const PARENT = "+15550002222";
const tue3pm = new Date("2026-12-01T23:00:00Z");
const local = (d: Date) => d.toLocaleString("en-US", { timeZone: TZ, weekday: "short", hour: "numeric", minute: "2-digit" });
let db: Db;

async function setup(extraStudent = false) {
  if (db) await db.close();
  db = await openDb(undefined, { memory: true });
  setDb(db);
  sent.length = 0;
  const f = await repo.createFamily({
    parentName: "Sam", parentPhone: PARENT, parentEmail: null, timezone: TZ,
    quietStart: "21:30", quietEnd: "07:00", kickoffTime: "15:30", digestTime: "20:00", parentConsentAt: tue3pm,
  });
  const s = await repo.createStudent({ familyId: f.id, name: "Maya", phone: STUDENT, smsOptInAt: tue3pm, studentAgreedAt: tue3pm });
  if (extraStudent) await repo.createStudent({ familyId: f.id, name: "Leo", phone: "+15550003333", smsOptInAt: tue3pm });
  return { f, s };
}

async function run(from: Date, minutes: number) {
  for (let i = 0; i <= minutes; i++) await tick(new Date(from.getTime() + i * MINUTE));
}
const toStudent = () => sent.filter((m) => m.to === STUDENT).map((m) => m.body);
const toParent = () => sent.filter((m) => m.to === PARENT).map((m) => m.body);

beforeEach(() => void (sent.length = 0));
afterAll(async () => db && db.close());

describe("quick homework lists (no AI)", () => {
  it("reads one assignment per line with due days, classes and times", () => {
    const items = parseQuickList(
      "math p.112 1-20 due tmrw\nbio lab report fri\nenglish: read ch 6 by monday; spanish vocab 12/4 at 11:59pm\n- history essay next wed\nnone",
      tue3pm, TZ, "sms",
    );
    expect(items.map((i) => [i.course, i.title, local(i.dueAt)])).toEqual([
      ["Math", "P.112 1-20", "Wed 8:00 AM"],
      ["Biology", "Lab report", "Fri 8:00 AM"],
      ["English", "Read ch 6", "Mon 8:00 AM"],
      ["Spanish", "Vocab", "Fri 11:59 PM"],
      ["History", "Essay", "Wed 8:00 AM"],
    ]);
    expect(items[4].dueAt.getTime() - items[0].dueAt.getTime()).toBe(7 * 24 * 3600_000);
  });

  it("treats 'today'/'tonight' as due tonight and missing days as the next school day", () => {
    const [a, b] = parseQuickList("chem worksheet due tonight\nGatsby response", new Date("2026-12-04T23:00:00Z"), TZ, "sms");
    expect(local(a.dueAt)).toBe("Fri 11:59 PM");
    expect(local(b.dueAt)).toBe("Mon 8:00 AM"); // Friday -> Monday
  });

  it("can require an explicit due day", () => {
    expect(parseQuickList("ok cool", tue3pm, TZ, "sms", { requireDue: true })).toHaveLength(0);
    expect(parseQuickList("chem lab due thu", tue3pm, TZ, "sms", { requireDue: true })).toHaveLength(1);
  });
});

describe("daily homework check-in", () => {
  it("asks every school day, follows up twice, then tells the parent", async () => {
    const { s } = await setup();
    await run(tue3pm, 5 * 60 + 5); // to 8:05pm
    const asks = toStudent();
    expect(asks[0]).toMatch(/What homework did you get today\?/);
    expect(asks.filter((b) => /homework/i.test(b))).toHaveLength(3); // ask + 2 follow-ups
    expect(toParent().at(-1)).toMatch(/Didn't send today's homework list/);
    expect((await repo.getStudent(s.id)).checkinReminders).toBe(2);
  });

  it("takes a typed list in reply and stops asking", async () => {
    const { s } = await setup();
    await run(tue3pm, 20); // check-in at 3:15
    const r = await handleInbound(STUDENT, "math p.112 due tmrw\nbio lab fri", new Date(tue3pm.getTime() + 25 * MINUTE));
    expect(r.handledAs).toBe("new_assignment");
    expect(r.reply).toMatch(/^Added 2: Math P\.112 \(due Wed/);
    expect(await repo.openAssignments(s.id)).toHaveLength(2);
    sent.length = 0;
    await run(new Date(tue3pm.getTime() + 26 * MINUTE), 3 * 60);
    expect(toStudent().some((b) => /what homework did you get/i.test(b))).toBe(false);
  });

  it("accepts NONE and reports it in the digest", async () => {
    await setup();
    await run(tue3pm, 20);
    expect((await handleInbound(STUDENT, "none", new Date(tue3pm.getTime() + 21 * MINUTE))).handledAs).toBe("checkin_none");
    await run(new Date(tue3pm.getTime() + 22 * MINUTE), 5 * 60);
    expect(toParent().at(-1)).toMatch(/no new homework today/);
  });

  it("doesn't ask on weekends", async () => {
    await setup();
    await run(new Date("2026-12-05T23:00:00Z"), 3 * 60); // Saturday
    expect(toStudent()).toHaveLength(0);
  });

  it("can be turned off", async () => {
    const { s } = await setup();
    await repo.updateStudent(s.id, { checkinEnabled: false });
    await run(tue3pm, 60);
    expect(toStudent()).toHaveLength(0);
  });

  it("doesn't mistake an ordinary reply for homework when it wasn't asked", async () => {
    await setup();
    const r = await handleInbound(STUDENT, "ok cool", tue3pm);
    expect(r.handledAs).not.toBe("new_assignment");
  });
});

describe("parents texting homework", () => {
  it("adds it for their only student and tells both", async () => {
    const { s } = await setup();
    const at = new Date(tue3pm.getTime() + 60 * MINUTE);
    const r = await handleInbound(PARENT, "Spanish vocab quiz fri\nalgebra worksheet tmrw", at);
    expect(r.handledAs).toBe("parent_added");
    expect(toParent().at(-1)).toMatch(/^Added for Maya: Spanish Vocab quiz/);
    expect(toStudent().at(-1)).toMatch(/^Sam added homework/);
    expect(await repo.openAssignments(s.id)).toHaveLength(2);
  });

  it("asks which student when there are several, and accepts a name prefix", async () => {
    await setup(true);
    expect((await handleInbound(PARENT, "math p.5 due tmrw", tue3pm)).handledAs).toBe("parent_which_student");
    const r = await handleInbound(PARENT, "Leo: math p.5 due tmrw", tue3pm);
    expect(r.reply).toMatch(/^Added for Leo: Math P\.5/);
  });

  it("explains the format when it can't find homework", async () => {
    await setup();
    expect((await handleInbound(PARENT, "thanks!", tue3pm)).handledAs).toBe("parent_unrecognized");
  });
});
