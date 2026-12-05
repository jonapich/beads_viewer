import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import type { ApprovalBulkResponse, WriteResponse } from "../api/types";
import type { ToastAction } from "../toasts.svelte";
import { answerKey, changesKey, commentKey, IssueActions, noteKey, optionKey, rejectKey, type ActionsEnv, type WriteClient } from "./actions.svelte";

const resp = (over: Partial<WriteResponse> = {}): WriteResponse => ({ id: "x-1", generation: 2, data_hash: "h", ...over });

function setup(over: { writable?: boolean; client?: Partial<WriteClient>; refresh?: () => Promise<void> } = {}) {
  const log: string[] = [];
  const client: WriteClient = {
    postSignoff: vi.fn(async (id, req) => (log.push(`signoff ${id} ${JSON.stringify(req)}`), resp())),
    postAnswer: vi.fn(async (id, req) => (log.push(`answer ${id} ${JSON.stringify(req)}`), resp())),
    postComment: vi.fn(async (id, req) => (log.push(`comment ${id} ${JSON.stringify(req)}`), resp())),
    postApproval: vi.fn(async (id, req) => (log.push(`approval ${id} ${JSON.stringify(req)}`), resp())),
    postApproveAll: vi.fn(async (ids) => (log.push(`approve-all ${ids.join(",")}`), { approved: [...ids], failed: [], generation: 2, data_hash: "h" })),
    postDefer: vi.fn(async (id, req) => (log.push(`defer ${id} ${JSON.stringify(req)}`), resp())),
    postUndefer: vi.fn(async (id) => (log.push(`undefer ${id}`), resp())),
    putPriority: vi.fn(async (id, p) => (log.push(`priority ${id} ${p}`), resp())),
    setCloseCandidate: vi.fn(async (id, on) => (log.push(`candidate ${id} ${on}`), resp())),
    ...over.client,
  };
  const toasts: Array<[string, string]> = [];
  const toastActions: ToastAction[] = [];
  const sticky: string[] = [];
  const env: ActionsEnv = {
    client,
    toasts: { push: (kind, text, action) => (action && toastActions.push(action), toasts.push([kind, text])) },
    writable: () => over.writable ?? true,
    refresh: over.refresh ?? (async () => void log.push("refresh")),
    sticky: (id) => (log.push(`sticky ${id}`), sticky.push(id)),
  };
  return { actions: new IssueActions(env), client, toasts, toastActions, sticky, log };
}

describe("IssueActions", () => {
  it("sets a priority: calls, toasts, marks the row sticky and waits for the refetch", async () => {
    const { actions, toasts, log } = setup();
    await expect(actions.setPriority("x-1", 2)).resolves.toBe(true);
    expect(toasts).toEqual([["success", "Priority of x-1 set to P2"]]);
    expect(log).toEqual(["priority x-1 2", "sticky x-1", "refresh"]);
    expect(actions.isBusy("x-1")).toBe(false);
  });

  it("stays busy until the refetch has landed", async () => {
    let land: () => void = () => {};
    const { actions } = setup({ refresh: () => new Promise<void>((r) => (land = r)) });
    const done = actions.setPriority("x-1", 0);
    await vi.waitFor(() => expect(actions.isBusy("x-1")).toBe(true));
    land();
    await done;
    expect(actions.isBusy("x-1")).toBe(false);
  });

  it("ignores a second write on the same issue while one is in flight, not on another issue", async () => {
    let release: (r: WriteResponse) => void = () => {};
    const { actions, client } = setup({
      client: { putPriority: vi.fn(() => new Promise<WriteResponse>((r) => (release = r))) },
    });
    const first = actions.setPriority("x-1", 1);
    await vi.waitFor(() => expect(actions.isBusy("x-1")).toBe(true));
    await expect(actions.setPriority("x-1", 3)).resolves.toBe(false);
    await expect(actions.setCloseCandidate("x-1", true)).resolves.toBe(false);
    expect(client.setCloseCandidate).not.toHaveBeenCalled();
    const other = actions.setCloseCandidate("x-2", true);
    await other;
    release(resp());
    await first;
    expect(client.putPriority).toHaveBeenCalledTimes(1);
  });

  it("does nothing without write access", async () => {
    const { actions, client, toasts } = setup({ writable: false });
    for (const r of [
      actions.setPriority("x-1", 1),
      actions.setCloseCandidate("x-1", true),
      actions.approve("x-1"),
      actions.approveBead("x-1"),
      actions.rejectBead("x-1", "no"),
      actions.dispute("x-1", "note"),
      actions.answer("x-1", { text: "t" }),
    ]) {
      await expect(r).resolves.toBe(false);
    }
    await expect(actions.approveAll(["x-1", "x-2"])).resolves.toBeNull();
    expect(Object.values(client).every((f) => (f as ReturnType<typeof vi.fn>).mock.calls.length === 0)).toBe(true);
    expect(toasts).toEqual([]);
  });

  it("toggles close-candidate both ways with the mock's messages", async () => {
    const { actions, toasts, log } = setup();
    await actions.setCloseCandidate("x-1", true);
    await actions.setCloseCandidate("x-1", false);
    expect(log.filter((l) => l.startsWith("candidate"))).toEqual(["candidate x-1 true", "candidate x-1 false"]);
    expect(toasts.map((t) => t[1])).toEqual(["Marked x-1 close-candidate", "Removed close-candidate from x-1"]);
  });

  it("approves a sign-off", async () => {
    const { actions, toasts, log } = setup();
    await expect(actions.approve("x-1")).resolves.toBe(true);
    expect(log[0]).toBe('signoff x-1 {"approve":true}');
    expect(toasts).toEqual([["success", "Signed off x-1"]]);
  });

  it("disputes with a trimmed note, names the follow-up, and drops the draft and the open form", async () => {
    const { actions, toasts, log } = setup({
      client: { postSignoff: vi.fn(async () => resp({ created_id: "x-9" })) },
    });
    actions.openDispute("x-1");
    actions.setDraft(noteKey("x-1"), "  it drops items  ");
    await expect(actions.dispute("x-1", "  it drops items  ")).resolves.toBe(true);
    expect(toasts).toEqual([["success", "Disputed x-1 (follow-up x-9 filed)"]]);
    expect(actions.getDraft(noteKey("x-1"))).toBe("");
    expect(actions.disputeOpen).toBeNull();
    expect(log).toContain("refresh");
  });

  it("remembers the follow-up a dispute filed, per disputed issue", async () => {
    const { actions } = setup({
      client: { postSignoff: vi.fn(async (id: string) => resp(id === "x-1" ? { created_id: "x-9" } : {})) },
    });
    expect(actions.followUps).toEqual({});
    await actions.dispute("x-1", "wrong");
    await actions.dispute("x-2", "also wrong");
    await actions.approve("x-3");
    expect(actions.followUps).toEqual({ "x-1": "x-9" });
  });

  it("refuses a blank dispute note without a request", async () => {
    const { actions, client } = setup();
    await expect(actions.dispute("x-1", "  \n ")).resolves.toBe(false);
    expect(client.postSignoff).not.toHaveBeenCalled();
  });

  it("answers with an option, text, or both, and nothing otherwise", async () => {
    const { actions, client, toasts } = setup();
    await expect(actions.answer("x-1", {})).resolves.toBe(false);
    await expect(actions.answer("x-1", { text: "   " })).resolves.toBe(false);
    expect(client.postAnswer).not.toHaveBeenCalled();

    actions.setDraft(answerKey("x-1"), "because");
    actions.setDraft(optionKey("x-1"), "b");
    await expect(actions.answer("x-1", { option: "b", text: " because " })).resolves.toBe(true);
    expect(client.postAnswer).toHaveBeenCalledWith("x-1", { option: "b", text: "because" });
    expect(toasts).toEqual([["success", "Answer posted on x-1"]]);
    expect(actions.getDraft(answerKey("x-1"))).toBe("");
    expect(actions.getDraft(optionKey("x-1"))).toBe("");

    await actions.answer("x-1", { option: "a" });
    expect(client.postAnswer).toHaveBeenLastCalledWith("x-1", { option: "a" });
  });

  it("toasts the server's message on a refused write, keeps the drafts and the open form, and frees the row", async () => {
    const { actions, toasts, sticky, log } = setup({
      client: {
        postSignoff: vi.fn(async () => {
          throw new ApiError(502, "tracker_failed", "Error: bd exploded");
        }),
      },
    });
    actions.openDispute("x-1");
    actions.setDraft(noteKey("x-1"), "note");
    await expect(actions.dispute("x-1", "note")).resolves.toBe(false);
    expect(toasts).toEqual([["danger", "Error: bd exploded"]]);
    expect(actions.getDraft(noteKey("x-1"))).toBe("note");
    expect(actions.disputeOpen).toBe("x-1");
    expect(actions.isBusy("x-1")).toBe(false);
    expect(sticky).toEqual([]);
    expect(log).not.toContain("refresh");
  });

  it("falls back to a generic message for a rejection with no usable message", async () => {
    for (const reject of [() => Promise.reject("boom"), () => Promise.reject(new Error(""))]) {
      const { actions, toasts } = setup({ client: { putPriority: vi.fn(reject) } });
      await expect(actions.setPriority("x-1", 1)).resolves.toBe(false);
      expect(toasts).toEqual([["danger", "The change was not saved."]]);
    }
  });

  it("toasts a warning next to the success when the write saved but the refresh failed", async () => {
    const { actions, toasts } = setup({
      client: { putPriority: vi.fn(async () => resp({ warning: "Saved, but refreshing the export failed" })) },
    });
    await expect(actions.setPriority("x-1", 1)).resolves.toBe(true);
    expect(toasts).toEqual([
      ["success", "Priority of x-1 set to P1"],
      ["warning", "Saved, but refreshing the export failed"],
    ]);
  });

  it("keeps drafts apart per issue and per kind", () => {
    const { actions } = setup();
    actions.setDraft(noteKey("a"), "1");
    actions.setDraft(answerKey("a"), "2");
    actions.setDraft(noteKey("b"), "3");
    expect([noteKey("a"), answerKey("a"), noteKey("b"), noteKey("c")].map((k) => actions.getDraft(k))).toEqual(["1", "2", "3", ""]);
  });
});

describe("IssueActions approval", () => {
  it("approves a bead with approve:true and no sign-off call", async () => {
    const { actions, client, toasts, log } = setup();
    await expect(actions.approveBead("x-1")).resolves.toBe(true);
    expect(client.postApproval).toHaveBeenCalledWith("x-1", { approve: true });
    expect(client.postSignoff).not.toHaveBeenCalled();
    expect(toasts).toEqual([["success", "Approved x-1"]]);
    expect(log).toContain("refresh");
  });

  it("rejects with a trimmed reason, and drops the draft and the open form", async () => {
    const { actions, client, toasts } = setup();
    actions.openReject("x-1");
    actions.setDraft(rejectKey("x-1"), "  not now  ");
    await expect(actions.rejectBead("x-1", "  not now  ")).resolves.toBe(true);
    expect(client.postApproval).toHaveBeenCalledWith("x-1", { approve: false, note: "not now" });
    expect(toasts).toEqual([["success", "Rejected and closed x-1"]]);
    expect(actions.getDraft(rejectKey("x-1"))).toBe("");
    expect(actions.rejectOpen).toBeNull();
  });

  it("allows an empty reason and sends no note", async () => {
    const { actions, client } = setup();
    await expect(actions.rejectBead("x-1", "  \n")).resolves.toBe(true);
    expect(client.postApproval).toHaveBeenCalledWith("x-1", { approve: false });
  });

  it("keeps the reason draft and the form when the rejection fails", async () => {
    const { actions, toasts } = setup({ client: { postApproval: vi.fn(async () => Promise.reject(new ApiError(502, "tracker_failed", "bd exploded"))) } });
    actions.openReject("x-1");
    actions.setDraft(rejectKey("x-1"), "no");
    await expect(actions.rejectBead("x-1", "no")).resolves.toBe(false);
    expect(toasts).toEqual([["danger", "bd exploded"]]);
    expect(actions.getDraft(rejectKey("x-1"))).toBe("no");
    expect(actions.rejectOpen).toBe("x-1");
    expect(actions.isBusy("x-1")).toBe(false);
  });

  it("closing the reject form keeps the draft, and the draft is apart from the dispute note", () => {
    const { actions } = setup();
    actions.openReject("x-1");
    actions.setDraft(rejectKey("x-1"), "half");
    actions.closeReject();
    expect(actions.rejectOpen).toBeNull();
    expect(actions.getDraft(rejectKey("x-1"))).toBe("half");
    expect(actions.getDraft(noteKey("x-1"))).toBe("");
  });

  it("approves many with one request, marks them busy meanwhile, and toasts the count", async () => {
    let release: (r: ApprovalBulkResponse) => void = () => {};
    const { actions, client, toasts } = setup({ client: { postApproveAll: vi.fn(() => new Promise<ApprovalBulkResponse>((r) => (release = r))) } });
    const done = actions.approveAll(["a", "b", "c"]);
    expect(["a", "b", "c"].every((id) => actions.isBusy(id))).toBe(true);
    release({ approved: ["a", "b", "c"], failed: [], generation: 2, data_hash: "h" });
    await expect(done).resolves.toMatchObject({ approved: ["a", "b", "c"] });
    expect(client.postApproveAll).toHaveBeenCalledTimes(1);
    expect(toasts).toEqual([["success", "Approved 3 beads"]]);
    expect(["a", "b", "c"].some((id) => actions.isBusy(id))).toBe(false);
  });

  it("reports per-id failures through onFailed and keeps the approved ones", async () => {
    const failed: Array<[string, string]> = [];
    const s = setup({
      client: { postApproveAll: vi.fn(async () => ({ approved: ["a"], failed: [{ id: "b", message: "bd: b is locked" }], generation: 2, data_hash: "h" })) },
    });
    const actions = new IssueActions({
      client: s.client,
      toasts: { push: (kind, text) => s.toasts.push([kind, text]) },
      writable: () => true,
      refresh: async () => {},
      sticky: () => {},
      onFailed: (id, message) => failed.push([id, message]),
    });
    const resp = await actions.approveAll(["a", "b"]);
    expect(resp?.approved).toEqual(["a"]);
    expect(failed).toEqual([["b", "bd: b is locked"]]);
    expect(s.toasts).toEqual([
      ["success", "Approved a"],
      ["danger", "1 of 2 not approved"],
    ]);
  });

  it("fails every id when the request itself fails", async () => {
    const failed: string[] = [];
    const s = setup({ client: { postApproveAll: vi.fn(async () => Promise.reject(new ApiError(0, "network", "offline"))) } });
    const actions = new IssueActions({
      client: s.client,
      toasts: { push: (kind, text) => s.toasts.push([kind, text]) },
      writable: () => true,
      refresh: async () => {},
      sticky: () => {},
      onFailed: (id) => failed.push(id),
    });
    await expect(actions.approveAll(["a", "b"])).resolves.toBeNull();
    expect(failed).toEqual(["a", "b"]);
    expect(s.toasts).toEqual([["danger", "offline"]]);
    expect(actions.isBusy("a")).toBe(false);
  });

  it("sends nothing for an empty list", async () => {
    const { actions, client } = setup();
    await expect(actions.approveAll([])).resolves.toBeNull();
    expect(client.postApproveAll).not.toHaveBeenCalled();
  });
});

describe("IssueActions onFailed", () => {
  const withFailed = (client: Partial<WriteClient>, writable = true) => {
    const s = setup({ client, writable });
    const failed: Array<[string, string]> = [];
    const env = {
      client: s.client,
      toasts: { push: (kind: string, text: string) => s.toasts.push([kind, text]) },
      writable: () => writable,
      refresh: async () => {},
      sticky: () => {},
      onFailed: (id: string, message: string) => failed.push([id, message]),
    } as ActionsEnv;
    return { actions: new IssueActions(env), failed, toasts: s.toasts };
  };

  it("reports a refused write with the id and the toast message", async () => {
    const { actions, failed, toasts } = withFailed({ postSignoff: vi.fn(async () => Promise.reject(new ApiError(409, "conflict", "bd said no"))) });
    await expect(actions.approve("x-1")).resolves.toBe(false);
    expect(failed).toEqual([["x-1", "bd said no"]]);
    expect(toasts).toEqual([["danger", "bd said no"]]);
  });

  it("falls back to the generic message for an error with none", async () => {
    const { actions, failed } = withFailed({ postAnswer: vi.fn(async () => Promise.reject("boom")) });
    await actions.answer("x-1", { text: "t" });
    expect(failed).toEqual([["x-1", "The change was not saved."]]);
  });

  it("is not called for a write that was never sent, nor for one that succeeded", async () => {
    const ro = withFailed({}, false);
    await ro.actions.approve("x-1");
    await ro.actions.answer("x-1", {});
    const ok = withFailed({});
    await ok.actions.approve("x-1");
    expect(ro.failed).toEqual([]);
    expect(ok.failed).toEqual([]);
  });
});

describe("IssueActions defer and undefer", () => {
  it("defers with the form's request, toasts with an Undo and closes the form", async () => {
    const { actions, toasts, toastActions, log } = setup();
    actions.openDefer("x-1");
    await expect(actions.defer("x-1", { until: "+7d", reason: "after the demo" })).resolves.toBe(true);
    expect(log).toEqual(['defer x-1 {"until":"+7d","reason":"after the demo"}', "sticky x-1", "refresh"]);
    expect(toasts).toEqual([["success", "Deferred x-1"]]);
    expect(actions.deferOpen).toBeNull();
    expect(toastActions.map((a) => a.label)).toEqual(["Undo"]);
  });

  it("the toast's Undo undefers the same bead", async () => {
    const { actions, client, toastActions, toasts } = setup();
    await actions.defer("x-1", {});
    toastActions[0]?.run();
    await vi.waitFor(() => expect(client.postUndefer).toHaveBeenCalledWith("x-1"));
    await vi.waitFor(() => expect(toasts).toContainEqual(["success", "Undeferred x-1"]));
  });

  it("undefers and says so", async () => {
    const { actions, toasts, toastActions, log } = setup();
    await expect(actions.undefer("x-1")).resolves.toBe(true);
    expect(log).toEqual(["undefer x-1", "sticky x-1", "refresh"]);
    expect(toasts).toEqual([["success", "Undeferred x-1"]]);
    expect(toastActions).toEqual([]);
  });

  it("keeps the form open when the write fails, and sends nothing on a read-only tracker", async () => {
    const failing = setup({ client: { postDefer: vi.fn(async () => Promise.reject(new ApiError(409, "conflict", "x-1 is closed and cannot be deferred"))) } });
    failing.actions.openDefer("x-1");
    await expect(failing.actions.defer("x-1", {})).resolves.toBe(false);
    expect(failing.actions.deferOpen).toBe("x-1");
    expect(failing.toasts).toEqual([["danger", "x-1 is closed and cannot be deferred"]]);

    const ro = setup({ writable: false });
    await expect(ro.actions.defer("x-1", {})).resolves.toBe(false);
    await expect(ro.actions.undefer("x-1")).resolves.toBe(false);
    expect(ro.client.postDefer).not.toHaveBeenCalled();
    expect(ro.client.postUndefer).not.toHaveBeenCalled();
  });

  it("opens and closes the form", () => {
    const { actions } = setup();
    actions.openDefer("x-2");
    expect(actions.deferOpen).toBe("x-2");
    actions.closeDefer();
    expect(actions.deferOpen).toBeNull();
  });
});
describe("IssueActions design review", () => {
  it("Approve mock posts the answer 'approved' and drops the drafts", async () => {
    const { actions, toasts, log } = setup();
    actions.setDraft(answerKey("x-1"), "half-typed");
    actions.setDraft(changesKey("x-1"), "half-typed changes");
    await expect(actions.approveMock("x-1")).resolves.toBe(true);
    expect(log).toEqual(['answer x-1 {"text":"approved"}', "sticky x-1", "refresh"]);
    expect(toasts).toEqual([["success", "Approved the mock of x-1"]]);
    expect(actions.getDraft(answerKey("x-1"))).toBe("");
    expect(actions.getDraft(changesKey("x-1"))).toBe("");
  });

  it("Request changes posts the trimmed text as a change request, closes the form and drops its draft", async () => {
    const { actions, toasts, log } = setup();
    actions.openChanges("x-1");
    actions.setDraft(changesKey("x-1"), "  the badge is too small  ");
    await expect(actions.requestChanges("x-1", actions.getDraft(changesKey("x-1")))).resolves.toBe(true);
    expect(log).toEqual(['answer x-1 {"text":"the badge is too small","changes":true}', "sticky x-1", "refresh"]);
    expect(toasts).toEqual([["success", "Changes requested on x-1"]]);
    expect(actions.changesOpen).toBeNull();
    expect(actions.getDraft(changesKey("x-1"))).toBe("");
  });

  it("Request changes sends nothing for a blank text, and keeps the form and the draft when the write fails", async () => {
    const { actions, client } = setup();
    await expect(actions.requestChanges("x-1", "  \n ")).resolves.toBe(false);
    expect(client.postAnswer).not.toHaveBeenCalled();

    const failing = setup({ client: { postAnswer: vi.fn(async () => Promise.reject(new ApiError(409, "conflict", "x-1 is not waiting for a design review"))) } });
    failing.actions.openChanges("x-1");
    failing.actions.setDraft(changesKey("x-1"), "more contrast");
    await expect(failing.actions.requestChanges("x-1", "more contrast")).resolves.toBe(false);
    expect(failing.actions.changesOpen).toBe("x-1");
    expect(failing.actions.getDraft(changesKey("x-1"))).toBe("more contrast");
    expect(failing.toasts).toEqual([["danger", "x-1 is not waiting for a design review"]]);
  });

  it("a comment posts the trimmed text, toasts, refetches and drops its draft", async () => {
    const { actions, toasts, log } = setup();
    actions.setDraft(commentKey("x-1"), "  looks good  ");
    await expect(actions.addComment("x-1", actions.getDraft(commentKey("x-1")))).resolves.toBe(true);
    expect(log).toEqual(["comment x-1 {\"text\":\"looks good\"}", "sticky x-1", "refresh"]);
    expect(toasts).toEqual([["success", "Comment added to x-1"]]);
    expect(actions.getDraft(commentKey("x-1"))).toBe("");
    expect(actions.isBusy("x-1")).toBe(false);
  });

  it("a comment sends nothing when blank, while busy or on a read-only tracker, and keeps its draft when the write fails", async () => {
    const { actions, client } = setup();
    await expect(actions.addComment("x-1", " \n ")).resolves.toBe(false);
    expect(client.postComment).not.toHaveBeenCalled();

    const ro = setup({ writable: false });
    await expect(ro.actions.addComment("x-1", "hi")).resolves.toBe(false);
    expect(ro.client.postComment).not.toHaveBeenCalled();

    let release: (r: WriteResponse) => void = () => {};
    const slow = setup({ client: { postComment: vi.fn(() => new Promise<WriteResponse>((r) => (release = r))) } });
    const first = slow.actions.addComment("x-1", "one");
    await vi.waitFor(() => expect(slow.actions.isBusy("x-1")).toBe(true));
    await expect(slow.actions.addComment("x-1", "two")).resolves.toBe(false);
    release(resp());
    await first;
    expect(slow.client.postComment).toHaveBeenCalledTimes(1);

    const failing = setup({ client: { postComment: vi.fn(async () => Promise.reject(new ApiError(502, "tracker_failed", "bd exploded"))) } });
    failing.actions.setDraft(commentKey("x-1"), "keep me");
    await expect(failing.actions.addComment("x-1", "keep me")).resolves.toBe(false);
    expect(failing.actions.getDraft(commentKey("x-1"))).toBe("keep me");
    expect(failing.toasts).toEqual([["danger", "bd exploded"]]);
  });

  it("sends nothing on a read-only tracker", async () => {
    const ro = setup({ writable: false });
    await expect(ro.actions.approveMock("x-1")).resolves.toBe(false);
    await expect(ro.actions.requestChanges("x-1", "x")).resolves.toBe(false);
    expect(ro.client.postAnswer).not.toHaveBeenCalled();
  });

  it("opens and closes the changes form", () => {
    const { actions } = setup();
    actions.openChanges("x-2");
    expect(actions.changesOpen).toBe("x-2");
    actions.closeChanges();
    expect(actions.changesOpen).toBeNull();
  });
});
