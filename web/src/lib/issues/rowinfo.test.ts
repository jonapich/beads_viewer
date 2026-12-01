import { describe, expect, it } from "vitest";
import { infoTags, isReady } from "./rowinfo";
import { mkItem } from "./test-helpers";

const now = Date.parse("2026-11-30T12:00:00Z");
const week = "2026-12-06T12:00:00Z";
const past = "2026-11-01T12:00:00Z";

describe("infoTags", () => {
  it("is empty for a plain open bead", () => {
    expect(infoTags(mkItem("a"), now)).toEqual([]);
    expect(infoTags(mkItem("a", { status: "pinned" }), now)).toEqual([]);
  });

  it("shows the blocker count for a blocked bead", () => {
    const it = mkItem("a", { blocked: true, blocked_by: ["x", "y"] });
    expect(infoTags(it, now)).toEqual([{ kind: "blocked", count: 2, title: "Blocked by x, y" }]);
  });

  it("leaves blocked out under its blocker, and shows a bare marker for a blocked status with no blocker", () => {
    const it = mkItem("a", { blocked: true, blocked_by: ["x"] });
    expect(infoTags(it, now, { showBlocked: false })).toEqual([]);
    expect(infoTags(mkItem("a", { status: "blocked" }), now)).toEqual([{ kind: "blocked", count: 0, title: "Blocked" }]);
  });

  it("shows the deferral with its date, or bare", () => {
    expect(infoTags(mkItem("a", { status: "deferred", defer_until: week }), now)).toEqual([{ kind: "deferred", date: "Dec 6", title: "Deferred until Dec 6" }]);
    expect(infoTags(mkItem("a", { status: "open", defer_until: week }), now)).toEqual([{ kind: "deferred", date: "Dec 6", title: "Deferred until Dec 6" }]);
    expect(infoTags(mkItem("a", { status: "deferred" }), now)).toEqual([{ kind: "deferred", date: "", title: "Deferred" }]);
    expect(infoTags(mkItem("a", { status: "deferred", defer_until: past }), now)).toEqual([{ kind: "deferred", date: "", title: "Deferred" }]);
    expect(infoTags(mkItem("a", { status: "open", defer_until: past }), now)).toEqual([]);
  });

  it("shows waiting for a wait_on and in progress for that status", () => {
    expect(infoTags(mkItem("a", { wait_on: "mock" }), now)).toEqual([{ kind: "waiting", title: "Waiting on: mock" }]);
    expect(infoTags(mkItem("a", { status: "in_progress" }), now)).toEqual([{ kind: "progress" }]);
  });

  it("lists several tags in display order", () => {
    const it = mkItem("a", { status: "in_progress", blocked: true, blocked_by: ["x"], wait_on: "build" });
    expect(infoTags(it, now).map((t) => t.kind)).toEqual(["blocked", "waiting", "progress"]);
  });

  it("gives a closed bead only its dispute marker", () => {
    expect(infoTags(mkItem("a", { status: "closed", wait_on: "mock", defer_until: week }), now)).toEqual([]);
    expect(infoTags(mkItem("a", { status: "closed", signoff: "disputed" }), now)).toEqual([
      { kind: "disputed", text: "Disputed", title: "Sign-off disputed, not handled yet" },
    ]);
  });

  it("names the follow-up of a handed-off dispute without the local prefix", () => {
    const it = mkItem("beads-a", { status: "closed", signoff: "handed_off", signoff_resolved_by: "beads-b.2" });
    expect(infoTags(it, now, { prefix: "beads" })).toEqual([
      { kind: "disputed", text: "Disputed → b.2", title: "Sign-off disputed; waiting on beads-b.2" },
    ]);
    const other = mkItem("beads-a", { status: "closed", signoff: "handed_off", signoff_resolved_by: "other-q" });
    expect(infoTags(other, now, { prefix: "beads" })[0]).toMatchObject({ text: "Disputed → other-q" });
  });
});

describe("isReady", () => {
  it("is an open, ready bead that is not an epic", () => {
    expect(isReady(mkItem("a"))).toBe(true);
    expect(isReady(mkItem("a", { issue_type: "epic" }))).toBe(false);
    expect(isReady(mkItem("a", { ready: false }))).toBe(false);
    expect(isReady(mkItem("a", { status: "in_progress" }))).toBe(false);
  });
});
