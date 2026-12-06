import { describe, expect, it, vi } from "vitest";
import type { ApprovalRequest, WriteResponse } from "../api/types";
import { IssueActions, reviseKey, rejectKey, type ActionsEnv, type WriteClient } from "./actions.svelte";

const resp = (): WriteResponse => ({ id: "x-1", generation: 2, data_hash: "h" });

function setup(over: { writable?: boolean; postApproval?: WriteClient["postApproval"] } = {}) {
  const sent: Array<[string, ApprovalRequest]> = [];
  const toasts: Array<[string, string]> = [];
  const client = {
    postApproval: over.postApproval ?? vi.fn(async (id: string, req: ApprovalRequest) => (sent.push([id, req]), resp())),
  } as unknown as WriteClient;
  const env: ActionsEnv = {
    client,
    toasts: { push: (kind, text) => toasts.push([kind, text]) },
    writable: () => over.writable ?? true,
    refresh: async () => {},
    sticky: () => {},
  };
  return { actions: new IssueActions(env), client, sent, toasts };
}

describe("IssueActions.reviseBead", () => {
  it("sends the trimmed note as a change request, toasts, drops the draft and closes the form", async () => {
    const { actions, sent, toasts } = setup();
    actions.openRevise("x-1");
    actions.setDraft(reviseKey("x-1"), "  split it  ");
    await expect(actions.reviseBead("x-1", "  split it  ")).resolves.toBe(true);
    expect(sent).toEqual([["x-1", { changes: true, note: "split it" }]]);
    expect(toasts).toEqual([["success", "Sent x-1 back for changes"]]);
    expect(actions.getDraft(reviseKey("x-1"))).toBe("");
    expect(actions.reviseOpen).toBeNull();
  });

  it("does nothing for a blank note, and keeps the form and draft when the write fails", async () => {
    const { actions, client } = setup();
    await expect(actions.reviseBead("x-1", "   ")).resolves.toBe(false);
    expect(client.postApproval).not.toHaveBeenCalled();

    const failing = setup({ postApproval: vi.fn(async () => Promise.reject(new Error("bd: locked"))) });
    failing.actions.openRevise("x-1");
    failing.actions.setDraft(reviseKey("x-1"), "split it");
    await expect(failing.actions.reviseBead("x-1", "split it")).resolves.toBe(false);
    expect(failing.toasts).toEqual([["danger", "bd: locked"]]);
    expect(failing.actions.reviseOpen).toBe("x-1");
    expect(failing.actions.getDraft(reviseKey("x-1"))).toBe("split it");
  });

  it("sends nothing without write access", async () => {
    const { actions, client } = setup({ writable: false });
    await expect(actions.reviseBead("x-1", "split it")).resolves.toBe(false);
    expect(client.postApproval).not.toHaveBeenCalled();
  });

  it("opens one of the rejection and request-changes forms at a time", () => {
    const { actions } = setup();
    actions.openReject("x-1");
    actions.openRevise("x-1");
    expect(actions.rejectOpen).toBeNull();
    expect(actions.reviseOpen).toBe("x-1");
    actions.openReject("x-1");
    expect(actions.reviseOpen).toBeNull();
    expect(actions.rejectOpen).toBe("x-1");
    actions.closeRevise();
    expect(rejectKey("x-1")).not.toBe(reviseKey("x-1"));
  });
});
