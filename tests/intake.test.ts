import { afterAll, describe, expect, it } from "vitest";
import { canvasItems } from "@/lib/intake/canvas";
import { classroomDue } from "@/lib/intake/classroom";
import { icsItems } from "@/lib/intake/ical";
import { toItems } from "@/lib/intake/extract";
import { assertPublicFeedUrl } from "@/lib/intake/safe-url";
import { ingest } from "@/lib/intake/sync";
import { openDb, setDb, type Db } from "@/lib/db";
import { setMessenger } from "@/lib/messenger";
import * as repo from "@/lib/repo";

const tz = "America/Los_Angeles";
const now = new Date("2026-12-01T22:00:00Z");

describe("calendar feeds", () => {
  const ics = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "BEGIN:VEVENT",
    "UID:event-assignment-123",
    "DTSTART:20261203T075900Z",
    "SUMMARY:Enzyme lab write-up [Biology 101]",
    "URL:https://school.instructure.com/courses/1/assignments/123",
    "DESCRIPTION:Answer questions 1-5\\nInclude a graph",
    "END:VEVENT",
    "BEGIN:VEVENT",
    "UID:schoology-9",
    "DTSTART;VALUE=DATE:20261204",
    "SUMMARY:Gatsby chapter 6 response with a very long title that the server folded onto",
    "  a second line",
    "END:VEVENT",
    "BEGIN:VEVENT",
    "UID:old",
    "DTSTART;TZID=America/New_York:20261101T090000",
    "SUMMARY:Old quiz",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");

  it("parses Canvas/Schoology style feeds", () => {
    const items = icsItems(ics, tz, now);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ externalId: "event-assignment-123", title: "Enzyme lab write-up", course: "Biology 101" });
    expect(items[0].dueAt.toISOString()).toBe("2026-12-03T07:59:00.000Z");
    expect(items[0].description).toContain("\nInclude a graph");
    expect(items[0].estMinutes).toBe(75);
  });

  it("unfolds long lines and treats all-day dates as end of day local", () => {
    const [, b] = icsItems(ics, tz, now);
    expect(b.title).toBe("Gatsby chapter 6 response with a very long title that the server folded onto a second line");
    expect(b.dueAt.toISOString()).toBe("2026-12-05T07:59:00.000Z"); // 11:59pm PT Dec 4
  });
});

describe("Canvas planner", () => {
  it("maps planner items and submission status", () => {
    const items = canvasItems([
      { plannable_id: 1, plannable_type: "assignment", context_name: "Algebra II", html_url: "https://x/1", plannable: { title: "Problem set 4.3", due_at: "2026-12-02T15:59:00Z" }, submissions: { submitted: true } },
      { plannable_id: 2, plannable_type: "quiz", plannable: { title: "Vocab quiz" }, plannable_date: "2026-12-03T15:00:00Z", submissions: false },
      { plannable_id: 3, plannable_type: "calendar_event", plannable: { title: "Pep rally" }, plannable_date: "2026-12-03T15:00:00Z" },
    ]);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ externalId: "assignment-1", course: "Algebra II", submitted: true });
    expect(items[1]).toMatchObject({ externalId: "quiz-2", submitted: false, estMinutes: 30 });
  });
});

describe("Google Classroom", () => {
  it("reads UTC due dates, defaulting to end of day", () => {
    expect(classroomDue({ dueDate: { year: 2026, month: 12, day: 3 }, dueTime: { hours: 7 } })!.toISOString()).toBe("2026-12-03T07:00:00.000Z");
    expect(classroomDue({ dueDate: { year: 2026, month: 12, day: 3 } })!.toISOString()).toBe("2026-12-03T23:59:00.000Z");
    expect(classroomDue({})).toBeNull();
  });
});

describe("AI extraction output", () => {
  it("drops items without a usable date and converts local due times", () => {
    const items = toItems(
      [
        { title: "Ch. 6 notes", course: "History", due_date: "2026-12-04", due_time: "10:30", est_minutes: null, notes: null },
        { title: "Someday project", course: null, due_date: "next month", due_time: null, est_minutes: null, notes: null },
      ],
      "photo",
      tz,
    );
    expect(items).toHaveLength(1);
    expect(items[0].dueAt.toISOString()).toBe("2026-12-04T18:30:00.000Z");
  });
});

describe("feed URL safety", () => {
  it("accepts public https and webcal URLs", () => {
    expect(assertPublicFeedUrl("webcal://app.schoology.com/calendar/feed/ical/123/abc/ical.ics")).toMatch(/^https:/);
  });
  it("rejects private and non-https targets", () => {
    for (const bad of ["http://example.com/a.ics", "https://localhost/a", "https://169.254.169.254/latest", "https://10.0.0.5/x", "https://[::1]/x"]) {
      expect(() => assertPublicFeedUrl(bad)).toThrow();
    }
  });
});

describe("ingest pipeline", () => {
  let db: Db;
  afterAll(async () => db?.close());

  it("dedupes by source + id, closes submitted work, and replans", async () => {
    delete process.env.ANTHROPIC_API_KEY;
    setMessenger({ sms: async () => {}, call: async () => {} });
    db = await openDb(undefined, { memory: true });
    setDb(db);
    const f = await repo.createFamily({
      parentName: "Sam", parentPhone: "+15550002222", parentEmail: null, timezone: tz,
      quietStart: "21:30", quietEnd: "07:00", kickoffTime: "15:30", digestTime: "20:00",
    });
    const s = await repo.createStudent({ familyId: f.id, name: "Maya", phone: "+15550001111", smsOptInAt: now });
    const item = { externalId: "a1", title: "Lab", dueAt: new Date("2026-12-03T16:00:00Z"), estMinutes: 45 };

    const first = await ingest(s.id, "canvas", [item], now);
    expect(first.created).toBe(1);
    expect((await repo.blocksForStudent(s.id, now)).length).toBeGreaterThan(0);

    const second = await ingest(s.id, "canvas", [{ ...item, submitted: true }], now);
    expect(second).toMatchObject({ created: 0, updated: 1, turnedIn: 1 });
    const [a] = await repo.allAssignments(s.id);
    expect(a).toMatchObject({ status: "done", verifiedBy: "lms" });
    expect((await repo.blocksForStudent(s.id, now)).every((b) => b.status === "done")).toBe(true);
  });
});
