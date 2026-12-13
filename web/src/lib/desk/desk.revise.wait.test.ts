import { describe, expect, it } from "vitest";
import type { ApprovalItem, ApprovalResponse } from "../api/types";
import { approvalGroups, flatRows, openCount, splitSections } from "./desk";

const item = (id: string, over: Partial<ApprovalItem> = {}): ApprovalItem => ({
  id,
  title: `Bead ${id}`,
  issue_type: "task",
  priority: 2,
  created_at: "2026-03-03T09:00:00Z",
  state: "pending",
  ...over,
});

const resp = (items: ApprovalItem[]): ApprovalResponse => ({
  total: items.filter((i) => i.state === "pending").length,
  groups: [{ epic: "", items }],
});

describe("approvalGroups with a bead sent back to wait for an artifact", () => {
  const back = item("x-2", {
    state: "changes_requested",
    changes_note: "need a capture to decide",
    changes_at: "2026-03-05T08:00:00Z",
    wait: { on: "capture", at: "2026-03-05T08:00:01Z", by: "jon" },
  });

  it("shows the awaited kind as the chip, the wait time, and keeps the user's words as the row text", () => {
    const [row] = flatRows(approvalGroups(resp([back])));
    expect(row).toMatchObject({ id: "x-2", waiting: true, waitingOn: "need a capture to decide", waitKind: "capture", waitAt: "2026-03-05T08:00:01Z" });
  });

  it("falls back to the time of the request when the wait has none", () => {
    const [row] = flatRows(approvalGroups(resp([{ ...back, wait: { on: "build" } }])));
    expect(row).toMatchObject({ waitKind: "build", waitAt: "2026-03-05T08:00:00Z" });
  });

  it("keeps it under Waiting, out of the count, and brings it back to the ready section once pending again", () => {
    const waiting = approvalGroups(resp([back]));
    expect(flatRows(splitSections(waiting).waiting).map((r) => r.id)).toEqual(["x-2"]);
    expect(openCount(waiting, new Map())).toBe(0);

    // bd link add ends the wait and puts it back to pending: the item carries no state change and no wait.
    const returned = approvalGroups(resp([item("x-2")]));
    expect(flatRows(splitSections(returned).ready).map((r) => r.id)).toEqual(["x-2"]);
    expect(openCount(returned, new Map())).toBe(1);
  });

  it("ignores a wait on a pending bead", () => {
    const [row] = flatRows(approvalGroups(resp([item("x-1", { wait: { on: "build" } })])));
    expect(row).toMatchObject({ waiting: false });
    expect(row).not.toHaveProperty("waitKind");
  });
});
