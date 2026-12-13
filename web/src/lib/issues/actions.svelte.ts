import type { AnswerRequest, ApprovalBulkResponse, CommentRequest, ApprovalRequest, DeferRequest, SignoffRequest, WaitOnKind, WriteResponse } from "../api/types";
import type { ToastAction, ToastKind } from "../toasts.svelte";

/** The write calls (lib/api/client.ts); tests pass a fake. */
export interface WriteClient {
  postSignoff(id: string, req: SignoffRequest): Promise<WriteResponse>;
  postAnswer(id: string, req: AnswerRequest): Promise<WriteResponse>;
  postComment(id: string, req: CommentRequest): Promise<WriteResponse>;
  postApproval(id: string, req: ApprovalRequest): Promise<WriteResponse>;
  postApproveAll(ids: readonly string[]): Promise<ApprovalBulkResponse>;
  postDefer(id: string, req: DeferRequest): Promise<WriteResponse>;
  postUndefer(id: string): Promise<WriteResponse>;
  putPriority(id: string, priority: number): Promise<WriteResponse>;
  setCloseCandidate(id: string, on: boolean): Promise<WriteResponse>;
}

export interface ActionsEnv {
  client: WriteClient;
  toasts: { push(kind: ToastKind, text: string, action?: ToastAction): unknown };
  /** meta.capabilities.writes: with false every action is refused without a request. */
  writable: () => boolean;
  /** IssuesFeed.refresh: resolves once the list has been refetched. */
  refresh: () => Promise<void>;
  /** The row stays in the list under the "Active" filter until the filters change. */
  sticky: (id: string) => void;
  /**
   * A write failed (the server refused it or the request did not complete): called with the id and
   * the message the error toast shows, so a view can mark the row itself. Not called for a write that
   * was never sent (read-only tracker, busy, blank note).
   */
  onFailed?: (id: string, message: string) => void;
}

/** A draft key: the dispute note, the rejection reason or the answer text of one issue. */
export const noteKey = (id: string) => `d:${id}`;
export const rejectKey = (id: string) => `r:${id}`;
export const answerKey = (id: string) => `a:${id}`;
/** The unsent "Request changes" text of a design review. */
export const changesKey = (id: string) => `c:${id}`;
/** The unsent "What should change?" text of an approval sent back to the agent. */
export const reviseKey = (id: string) => `v:${id}`;
/** The unsent "Before it comes back, wait for" choice of that form: a wait kind, or "" for nothing. */
export const reviseWaitKey = (id: string) => `w:${id}`;
/** The unsent text of the detail view's comment box. */
export const commentKey = (id: string) => `m:${id}`;
/** What "Approve mock" posts as the answer. */
export const APPROVED_TEXT = "approved";
/** The picked option of a decision (the key letter), "" when the user has not picked. */
export const optionKey = (id: string) => `o:${id}`;

/**
 * The quick actions the list, the peek drawer and the agent desk offer (sign-off approve and
 * dispute, answer, priority, close-candidate, and the desk's approve, reject, approve-all, defer and undefer),
 * one request at a time per issue. Holds the UI state around them: which issues are busy,
 * which dispute or rejection form is open, and the unsent drafts (they survive the drawer re-rendering on a data
 * refresh and are dropped only when the write succeeded).
 */
export class IssueActions {
  /** Issues with a write in flight; replaced immutably. */
  busy = $state.raw<ReadonlySet<string>>(new Set());
  /** The issue whose dispute note form is open, if any. */
  disputeOpen = $state<string | null>(null);
  /** The issue whose rejection reason form is open, if any. */
  rejectOpen = $state<string | null>(null);
  /** The issue whose "Request changes" text form is open, if any. */
  changesOpen = $state<string | null>(null);
  /** The approval whose "What should change?" form is open, if any. */
  reviseOpen = $state<string | null>(null);
  /** The issue whose Defer choice (until when, why) is open, if any. */
  deferOpen = $state<string | null>(null);
  private drafts = $state.raw<Readonly<Record<string, string>>>({});
  /** The follow-up bead a dispute filed, by disputed issue id (the full-page view links to it). */
  followUps = $state.raw<Readonly<Record<string, string>>>({});

  private readonly env: ActionsEnv;

  constructor(env: ActionsEnv) {
    this.env = env;
  }

  getDraft(key: string): string {
    return this.drafts[key] ?? "";
  }

  setDraft(key: string, value: string): void {
    this.drafts = { ...this.drafts, [key]: value };
  }

  private dropDrafts(...keys: string[]): void {
    const next = { ...this.drafts };
    for (const k of keys) delete next[k];
    this.drafts = next;
  }

  isBusy(id: string): boolean {
    return this.busy.has(id);
  }

  private setBusy(id: string, on: boolean): void {
    const next = new Set(this.busy);
    if (on) next.add(id);
    else next.delete(id);
    this.busy = next;
  }

  /**
   * One write: busy, call, toast, then wait for the refetch. Resolves true when the
   * server accepted it. A refused or failed write toasts the server's message (bd's
   * stderr for a tracker failure) and resolves false.
   */
  private async run(id: string, call: () => Promise<WriteResponse>, success: (r: WriteResponse) => string, action?: ToastAction): Promise<boolean> {
    if (this.busy.has(id) || !this.env.writable()) return false;
    this.setBusy(id, true);
    try {
      let resp: WriteResponse;
      try {
        resp = await call();
      } catch (err) {
        const message = err instanceof Error && err.message !== "" ? err.message : "The change was not saved.";
        this.env.toasts.push("danger", message);
        this.env.onFailed?.(id, message);
        return false;
      }
      if (action) this.env.toasts.push("success", success(resp), action);
      else this.env.toasts.push("success", success(resp));
      if (resp.warning) this.env.toasts.push("warning", resp.warning);
      // Before the refetch lands, so the row is not filtered out of the list under the cursor.
      this.env.sticky(id);
      await this.env.refresh();
      return true;
    } finally {
      this.setBusy(id, false);
    }
  }

  setPriority(id: string, priority: number): Promise<boolean> {
    return this.run(id, () => this.env.client.putPriority(id, priority), () => `Priority of ${id} set to P${priority}`);
  }

  /** `on`: mark as a close candidate; false removes the label. */
  setCloseCandidate(id: string, on: boolean): Promise<boolean> {
    return this.run(
      id,
      () => this.env.client.setCloseCandidate(id, on),
      () => (on ? `Marked ${id} close-candidate` : `Removed close-candidate from ${id}`),
    );
  }

  approve(id: string): Promise<boolean> {
    return this.run(id, () => this.env.client.postSignoff(id, { approve: true }), () => `Signed off ${id}`);
  }

  /** The note is required (the server refuses a blank one); the draft and the form go on success. */
  async dispute(id: string, note: string): Promise<boolean> {
    const text = note.trim();
    if (text === "") return false;
    const ok = await this.run(
      id,
      () => this.env.client.postSignoff(id, { approve: false, note: text }),
      (r) => {
        if (r.created_id) this.followUps = { ...this.followUps, [id]: r.created_id };
        return r.created_id ? `Disputed ${id} (follow-up ${r.created_id} filed)` : `Disputed ${id}`;
      },
    );
    if (ok) {
      this.dropDrafts(noteKey(id));
      if (this.disputeOpen === id) this.disputeOpen = null;
    }
    return ok;
  }

  /** Approves a bead that waits for approval (the desk's Approval tab); not the sign-off `approve`. */
  approveBead(id: string): Promise<boolean> {
    return this.run(id, () => this.env.client.postApproval(id, { approve: true }), () => `Approved ${id}`);
  }

  /** Rejects a bead and closes it. The reason is optional (blank sends none); the draft and the form go on success. */
  async rejectBead(id: string, note: string): Promise<boolean> {
    const text = note.trim();
    const ok = await this.run(
      id,
      () => this.env.client.postApproval(id, { approve: false, ...(text !== "" ? { note: text } : {}) }),
      () => `Rejected and closed ${id}`,
    );
    if (ok) {
      this.dropDrafts(rejectKey(id));
      if (this.rejectOpen === id) this.rejectOpen = null;
    }
    return ok;
  }

  /**
   * Sends a bead that waits for approval back to the agent with a note of what to change (bd approval
   * --revise). The note is required: blank is not sent. `waitOn` is the artifact the user needs to see
   * first: the bead then waits on it and returns to the user's queue once the agent links one. The drafts
   * and the form go on success.
   */
  async reviseBead(id: string, note: string, waitOn?: WaitOnKind): Promise<boolean> {
    const text = note.trim();
    if (text === "") return false;
    const ok = await this.run(
      id,
      () => this.env.client.postApproval(id, { changes: true, note: text, ...(waitOn ? { wait_on: waitOn } : {}) }),
      () => (waitOn ? `Sent ${id} back for changes; it returns when a ${waitOn} is linked` : `Sent ${id} back for changes`),
    );
    if (ok) {
      this.dropDrafts(reviseKey(id), reviseWaitKey(id));
      if (this.reviseOpen === id) this.reviseOpen = null;
    }
    return ok;
  }

  /**
   * Approves several beads with one request. Resolves with the server's per-id result (some ids may
   * have failed: `onFailed` is called for each of those), or null when nothing was sent or the whole
   * request failed (`onFailed` is then called for every id). Every id counts as busy meanwhile.
   */
  async approveAll(ids: readonly string[]): Promise<ApprovalBulkResponse | null> {
    const todo = ids.filter((id) => !this.busy.has(id));
    if (todo.length === 0 || !this.env.writable()) return null;
    const mark = (on: boolean): void => {
      const next = new Set(this.busy);
      for (const id of todo) {
        if (on) next.add(id);
        else next.delete(id);
      }
      this.busy = next;
    };
    mark(true);
    try {
      let resp: ApprovalBulkResponse;
      try {
        resp = await this.env.client.postApproveAll(todo);
      } catch (err) {
        const message = err instanceof Error && err.message !== "" ? err.message : "The change was not saved.";
        this.env.toasts.push("danger", message);
        for (const id of todo) this.env.onFailed?.(id, message);
        return null;
      }
      const n = resp.approved.length;
      if (n > 0) this.env.toasts.push("success", n === 1 ? `Approved ${resp.approved[0]}` : `Approved ${n} beads`);
      if (resp.warning) this.env.toasts.push("warning", resp.warning);
      if (resp.failed.length > 0) {
        this.env.toasts.push("danger", `${resp.failed.length} of ${todo.length} not approved`);
        for (const f of resp.failed) this.env.onFailed?.(f.id, f.message);
      }
      await this.env.refresh();
      return resp;
    } finally {
      mark(false);
    }
  }

  /**
   * Sets an open bead aside (bd defer). With no `until` it stays deferred until it is undeferred. The
   * success toast offers Undo, which undefers it. The form closes on success.
   */
  async defer(id: string, req: DeferRequest): Promise<boolean> {
    const ok = await this.run(id, () => this.env.client.postDefer(id, req), () => `Deferred ${id}`, { label: "Undo", run: () => void this.undefer(id) });
    if (ok && this.deferOpen === id) this.deferOpen = null;
    return ok;
  }

  /** Brings a deferred bead back (bd undefer). */
  undefer(id: string): Promise<boolean> {
    return this.run(id, () => this.env.client.postUndefer(id), () => `Undeferred ${id}`);
  }

  /** Needs an option or non-blank text; the drafts go on success. */
  async answer(id: string, req: AnswerRequest): Promise<boolean> {
    const option = req.option ?? "";
    const text = (req.text ?? "").trim();
    if (option === "" && text === "") return false;
    const body: AnswerRequest = { ...(option !== "" ? { option } : {}), ...(text !== "" ? { text } : {}) };
    const ok = await this.run(id, () => this.env.client.postAnswer(id, body), () => `Answer posted on ${id}`);
    if (ok) this.dropDrafts(answerKey(id), optionKey(id));
    return ok;
  }

  /** The user's own comment (kind user); blank text is not sent. The draft goes on success. */
  async addComment(id: string, text: string): Promise<boolean> {
    const body = text.trim();
    if (body === "") return false;
    const ok = await this.run(id, () => this.env.client.postComment(id, { text: body }), () => `Comment added to ${id}`);
    if (ok) this.dropDrafts(commentKey(id));
    return ok;
  }

  /**
   * "Approve mock" of a design review: the ordinary answer "approved" (a comment of kind answer, the
   * needs-design label removed, so the issue leaves the inbox like an answered decision).
   */
  async approveMock(id: string): Promise<boolean> {
    const ok = await this.run(id, () => this.env.client.postAnswer(id, { text: APPROVED_TEXT }), () => `Approved the mock of ${id}`);
    if (ok) this.dropDrafts(answerKey(id), optionKey(id), changesKey(id));
    return ok;
  }

  /**
   * "Request changes" of a design review: the text is posted as a comment of kind user and the label
   * stays, so the issue stays in the inbox. A blank text is not sent. The draft and the form go on success.
   */
  async requestChanges(id: string, text: string): Promise<boolean> {
    const body = text.trim();
    if (body === "") return false;
    const ok = await this.run(id, () => this.env.client.postAnswer(id, { text: body, changes: true }), () => `Changes requested on ${id}`);
    if (ok) {
      this.dropDrafts(changesKey(id));
      if (this.changesOpen === id) this.changesOpen = null;
    }
    return ok;
  }

  openChanges(id: string): void {
    this.changesOpen = id;
  }

  closeChanges(): void {
    this.changesOpen = null;
  }

  openDispute(id: string): void {
    this.disputeOpen = id;
  }

  closeDispute(): void {
    this.disputeOpen = null;
  }

  /** Opening the rejection form or the request-changes form closes the other: one at a time. */
  openReject(id: string): void {
    this.rejectOpen = id;
    this.reviseOpen = null;
  }

  closeReject(): void {
    this.rejectOpen = null;
  }

  openRevise(id: string): void {
    this.reviseOpen = id;
    this.rejectOpen = null;
  }

  closeRevise(): void {
    this.reviseOpen = null;
  }

  openDefer(id: string): void {
    this.deferOpen = id;
  }

  closeDefer(): void {
    this.deferOpen = null;
  }
}
