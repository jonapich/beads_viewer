import { describe, expect, it } from "vitest";
import { MAX_DEFER_REASON, deferDate, deferEntry, deferNotice, deferPillOf, deferPillText, deferReasonOf, deferRequest, localDay } from "./deferred";

// Midday instants, so the local day is the same in every time zone that matters.
const now = Date.parse("2026-11-29T12:00:00Z");
const week = "2026-12-06T12:00:00Z";
const nextYear = "2027-01-15T12:00:00Z";
const past = "2026-11-01T12:00:00Z";

describe("deferDate", () => {
  it("is the short date, with the year only when it is not this year's", () => {
    expect(deferDate(week, now)).toBe("Dec 6");
    expect(deferDate(nextYear, now)).toBe("Jan 15, 2027");
    expect(deferDate("nonsense", now)).toBe("");
  });
});

describe("the deferred pill", () => {
  it("reads 'deferred', with the date when one is still ahead", () => {
    expect(deferPillText(undefined, now)).toBe("deferred");
    expect(deferPillText(week, now)).toBe("deferred · Dec 6");
    expect(deferPillText(nextYear, now)).toBe("deferred · Jan 15, 2027");
    // A date that has passed says nothing: the tracker reopens the bead on its next read.
    expect(deferPillText(past, now)).toBe("deferred");
  });

  it("shows on a deferred status or a future date, never on a closed bead", () => {
    expect(deferPillOf({ status: "deferred" }, now)).toBe("deferred");
    expect(deferPillOf({ status: "deferred", defer_until: week }, now)).toBe("deferred · Dec 6");
    expect(deferPillOf({ status: "open", defer_until: week }, now)).toBe("deferred · Dec 6");
    expect(deferPillOf({ status: "open", defer_until: past }, now)).toBeNull();
    expect(deferPillOf({ status: "open" }, now)).toBeNull();
    expect(deferPillOf({ status: "in_progress" }, now)).toBeNull();
    expect(deferPillOf({ status: "closed", defer_until: week }, now)).toBeNull();
  });
});

describe("the deferred notice", () => {
  it("names the date and the reason, leaving out what is missing", () => {
    expect(deferNotice({ status: "deferred", defer_until: week, metadata: { defer_reason: "after the demo." } }, now)).toBe("Deferred until Dec 6: after the demo.");
    expect(deferNotice({ status: "deferred", metadata: { defer_reason: "  later  " } }, now)).toBe("Deferred: later.");
    expect(deferNotice({ status: "deferred", defer_until: week }, now)).toBe("Deferred until Dec 6.");
    expect(deferNotice({ status: "deferred" }, now)).toBe("Deferred.");
    expect(deferNotice({ status: "open" }, now)).toBe("");
  });

  it("reads the reason only when it is text", () => {
    expect(deferReasonOf({})).toBe("");
    expect(deferReasonOf({ metadata: { defer_reason: 3 } })).toBe("");
    expect(deferReasonOf({ metadata: { defer_reason: " why " } })).toBe("why");
  });
});

describe("the Defer form's request", () => {
  const today = localDay(now);

  it("sends no date for the icebox and +7d for a week", () => {
    expect(deferRequest("icebox", "", "", now)).toEqual({ ok: true, request: {} });
    expect(deferRequest("week", "", "", now)).toEqual({ ok: true, request: { until: "+7d" } });
  });

  it("sends a day after today as it is, and refuses today, the past and a missing day", () => {
    expect(deferRequest("date", localDay(now, 7), "", now)).toEqual({ ok: true, request: { until: localDay(now, 7) } });
    expect(deferRequest("date", localDay(now, 1), "", now)).toMatchObject({ ok: true });
    expect(deferRequest("date", today, "", now)).toEqual({ ok: false, error: "Pick a day after today." });
    expect(deferRequest("date", localDay(now, -3), "", now)).toEqual({ ok: false, error: "Pick a day after today." });
    expect(deferRequest("date", "", "", now)).toEqual({ ok: false, error: "Pick the day it comes back." });
  });

  it("trims the reason and leaves a blank one out", () => {
    expect(deferRequest("week", "", "  after the demo ", now)).toEqual({ ok: true, request: { until: "+7d", reason: "after the demo" } });
    expect(deferRequest("icebox", "", "   ", now)).toEqual({ ok: true, request: {} });
  });

  it("counts the reason in bytes, as the server does", () => {
    expect(deferRequest("icebox", "", "x".repeat(MAX_DEFER_REASON), now)).toMatchObject({ ok: true });
    expect(deferRequest("icebox", "", "x".repeat(MAX_DEFER_REASON + 1), now)).toMatchObject({ ok: false });
    // 250 two-byte characters fit; 251 do not.
    expect(deferRequest("icebox", "", "é".repeat(250), now)).toMatchObject({ ok: true });
    expect(deferRequest("icebox", "", "é".repeat(251), now)).toMatchObject({ ok: false });
  });

  it("formats the local day for the date picker", () => {
    expect(localDay(now)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(localDay(now, 1) > localDay(now)).toBe(true);
  });
});

describe("the priority popover's snowflake entry", () => {
  it("offers Defer on an open bead and Undefer on a deferred one", () => {
    expect(deferEntry({ status: "open" }, now, true)).toBe("defer");
    expect(deferEntry({ status: "in_progress" }, now, true)).toBe("defer");
    expect(deferEntry({ status: "deferred" }, now, true)).toBe("undefer");
    expect(deferEntry({ status: "open", defer_until: week }, now, true)).toBe("undefer");
  });

  it("treats a date that has passed as not deferred", () => {
    expect(deferEntry({ status: "open", defer_until: past }, now, true)).toBe("defer");
  });

  it("offers nothing on a closed bead or a read-only tracker", () => {
    expect(deferEntry({ status: "closed" }, now, true)).toBeNull();
    expect(deferEntry({ status: "closed", defer_until: week }, now, true)).toBeNull();
    expect(deferEntry({ status: "open" }, now, false)).toBeNull();
    expect(deferEntry({ status: "deferred" }, now, false)).toBeNull();
  });
});
