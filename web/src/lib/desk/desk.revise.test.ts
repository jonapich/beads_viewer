import { describe, expect, it } from "vitest";
import type { ApprovalItem, ApprovalResponse } from "../api/types";
import { OUTCOME_LABEL, approvalGroups, flatRows, openCount, sectionOf, splitSections } from "./desk";

const item = (id: string, over: Partial<ApprovalItem> = {}): ApprovalItem => ({
  id,
  title: `Bead ${id}`,
  issue_type: "task",
  priority: 2,
  created_at: "2026-03-03T09:00:00Z",
  state: "pending",
  ...over,
});

const resp = (items: ApprovalItem[], over: Partial<ApprovalResponse> = {}): ApprovalResponse => ({
  total: items.filter((i) => i.state === "pending").length,
  groups: [{ epic: "", items }],
  ...over,
});

describe("approvalGroups with beads sent back for changes", () => {
  const back = item("x-2", { state: "changes_requested", changes_note: "split the API part", changes_at: "2026-03-05T08:00:00Z" });
  const pending = item("x-1");

  it("makes a sent-back bead a waiting row, with the note and when, and a pending one stays ready", () => {
    const [one, two] = flatRows(approvalGroups(resp([pending, back], { changes_requested: 1 })));
    expect(one).toMatchObject({ id: "x-1", waiting: false });
    expect(one).not.toHaveProperty("waitingOn");
    expect(one).not.toHaveProperty("waitKind");
    expect(two).toMatchObject({ id: "x-2", waiting: true, waitingOn: "split the API part", waitAt: "2026-03-05T08:00:00Z", waitKind: "changes" });
  });

  it("places it under Waiting and leaves it out of the tab count", () => {
    const groups = approvalGroups(resp([pending, back]));
    const split = splitSections(groups);
    expect(flatRows(split.ready).map((r) => r.id)).toEqual(["x-1"]);
    expect(flatRows(split.waiting).map((r) => r.id)).toEqual(["x-2"]);
    expect(openCount(groups, new Map())).toBe(1);
    expect(sectionOf(flatRows(groups)[1]!)).toBe("waiting");
  });

  it("keeps a sent-back bead that the user also deferred in the Deferred section", () => {
    const row = flatRows(approvalGroups(resp([{ ...back, deferred: true, defer_reason: "later" }])))[0]!;
    expect(row).toMatchObject({ deferred: true, waiting: false });
    expect(sectionOf(row)).toBe("deferred");
  });

  it("labels the outcome", () => {
    expect(OUTCOME_LABEL.changes).toBe("Changes requested");
  });
});
