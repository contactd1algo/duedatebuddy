import { describe, expect, it } from "vitest";
import { inWindow, localParts, nextLocalTime, zonedTime } from "@/lib/time";
import { keywordRisk } from "@/lib/coach/safety";
import { keywordInterpret } from "@/lib/coach/claude";

describe("time helpers", () => {
  const tz = "America/Los_Angeles";
  it("detects quiet hours that wrap midnight", () => {
    expect(inWindow(new Date("2026-12-02T06:00:00Z"), tz, "21:30", "07:00")).toBe(true); // 10pm PT
    expect(inWindow(new Date("2026-12-02T14:30:00Z"), tz, "21:30", "07:00")).toBe(true); // 6:30am PT
    expect(inWindow(new Date("2026-12-02T00:00:00Z"), tz, "21:30", "07:00")).toBe(false); // 4pm PT
  });
  it("finds the next local time", () => {
    const next = nextLocalTime(new Date("2026-12-02T06:00:00Z"), tz, "07:00");
    expect(localParts(next, tz).minutes).toBe(7 * 60);
    expect(next.toISOString()).toBe("2026-12-02T15:00:00.000Z");
  });
  it("converts a local wall time to UTC", () => {
    expect(zonedTime("2026-12-02", "08:00", tz).toISOString()).toBe("2026-12-02T16:00:00.000Z");
    expect(zonedTime("2026-07-02", "08:00", tz).toISOString()).toBe("2026-07-02T15:00:00.000Z");
  });
});

describe("safety keywords", () => {
  it("flags crisis language", () => {
    expect(keywordRisk("honestly i want to die")).toBe("crisis");
    expect(keywordRisk("I've been cutting myself")).toBe("crisis");
  });
  it("flags concern without overreacting", () => {
    expect(keywordRisk("im so stressed about this test")).toBe("concern");
    expect(keywordRisk("this essay is killing me lol")).toBe("none");
  });
});

describe("offline reply parsing", () => {
  it("maps quick replies", () => {
    expect(keywordInterpret("1").intent).toBe("started");
    expect(keywordInterpret("2").intent).toBe("snooze");
    expect(keywordInterpret("3").intent).toBe("stuck");
    expect(keywordInterpret("give me 20 min").snooze_minutes).toBe(20);
    expect(keywordInterpret("done!").intent).toBe("done");
  });
});

import { AllowlistMessenger, parseAllowlist } from "@/lib/messenger";

describe("SMS allowlist", () => {
  it("only lets approved numbers through", async () => {
    const sent: string[] = [];
    const m = new AllowlistMessenger(
      { sms: async (to) => void sent.push(to), call: async (to) => void sent.push(to) },
      parseAllowlist(" +15550001111, +15550002222 ")!,
    );
    await m.sms("+15550001111", "hi");
    await m.sms("+15559999999", "hi");
    await m.call("+15550002222", "hi");
    expect(sent).toEqual(["+15550001111", "+15550002222"]);
    expect(parseAllowlist("")).toBeNull();
  });
});

import { isQuiet, quietEndsAt } from "@/lib/quiet";

describe("quiet hours", () => {
  const f = { timezone: "America/Los_Angeles", quietStart: "21:30", quietEnd: "07:00", schoolEnd: "15:00" };
  it("is quiet through the school day on weekdays", () => {
    expect(isQuiet(new Date("2026-12-01T18:00:00Z"), f)).toBe(true); // Tue 10am PT
    expect(isQuiet(new Date("2026-12-01T22:59:00Z"), f)).toBe(true); // Tue 2:59pm
    expect(isQuiet(new Date("2026-12-01T23:00:00Z"), f)).toBe(false); // Tue 3:00pm
    expect(isQuiet(new Date("2026-12-02T06:00:00Z"), f)).toBe(true); // Tue 10pm
  });
  it("only keeps night quiet hours on weekends", () => {
    expect(isQuiet(new Date("2026-12-05T18:00:00Z"), f)).toBe(false); // Sat 10am
    expect(isQuiet(new Date("2026-12-05T14:00:00Z"), f)).toBe(true); // Sat 6am
  });
  it("on a school night, the next allowed time is 3pm the next day", () => {
    expect(quietEndsAt(new Date("2026-12-02T06:00:00Z"), f).toISOString()).toBe("2026-12-02T23:00:00.000Z");
    // Friday night: Saturday 7am
    expect(quietEndsAt(new Date("2026-12-05T06:00:00Z"), f).toISOString()).toBe("2026-12-05T15:00:00.000Z");
  });
});
