import { describe, expect, it, vi } from "vitest";
import type { ApprovalRequest, WriteResponse } from "../api/types";
import { IssueActions, reviseKey, reviseWaitKey, type ActionsEnv, type WriteClient } from "./actions.svelte";

const resp = (): WriteResponse => ({ id: "x-1", generation: 2, data_hash: "h" });

function setup(postApproval?: WriteClient["postApproval"]) {
  const sent: Array<[string, ApprovalRequest]> = [];
  const toasts: Array<[string, string]> = [];
  const client = {
    postApproval: postApproval ?? vi.fn(async (id: string, req: ApprovalRequest) => (sent.push([id, req]), resp())),
  } as unknown as WriteClient;
  const env: ActionsEnv = {
    client,
    toasts: { push: (kind, text) => toasts.push([kind, text]) },
    writable: () => true,
    refresh: async () => {},
    sticky: () => {},
  };
  return { actions: new IssueActions(env), sent, toasts };
}

describe("IssueActions.reviseBead with a wait", () => {
  it("sends wait_on, says what it waits on, and drops both drafts and the form", async () => {
    const { actions, sent, toasts } = setup();
    actions.openRevise("x-1");
    actions.setDraft(reviseKey("x-1"), "need a capture to decide");
    actions.setDraft(reviseWaitKey("x-1"), "capture");
    await expect(actions.reviseBead("x-1", "need a capture to decide", "capture")).resolves.toBe(true);
    expect(sent).toEqual([["x-1", { changes: true, note: "need a capture to decide", wait_on: "capture" }]]);
    expect(toasts).toEqual([["success", "Sent x-1 back for changes; it returns when a capture is linked"]]);
    expect(actions.getDraft(reviseKey("x-1"))).toBe("");
    expect(actions.getDraft(reviseWaitKey("x-1"))).toBe("");
    expect(actions.reviseOpen).toBeNull();
  });

  it("sends no wait_on without a choice", async () => {
    const { actions, sent } = setup();
    await actions.reviseBead("x-1", "split it");
    expect(sent).toEqual([["x-1", { changes: true, note: "split it" }]]);
  });

  it("keeps the choice when the write fails", async () => {
    const { actions } = setup(vi.fn(async () => Promise.reject(new Error("bd: locked"))));
    actions.openRevise("x-1");
    actions.setDraft(reviseWaitKey("x-1"), "build");
    await expect(actions.reviseBead("x-1", "split it", "build")).resolves.toBe(false);
    expect(actions.getDraft(reviseWaitKey("x-1"))).toBe("build");
    expect(reviseWaitKey("x-1")).not.toBe(reviseKey("x-1"));
  });
});
