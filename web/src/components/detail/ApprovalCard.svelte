<script lang="ts">
  import type { Wait, WaitOnKind } from "../../lib/api/types";
  import { withArticle } from "../../lib/desk/desk";
  import { rejectKey, reviseKey, reviseWaitKey, type IssueActions } from "../../lib/issues/actions.svelte";
  import { MAX_TEXT, READ_ONLY_TITLE, WAIT_ON_KINDS, tooLong } from "../../lib/issues/writes";
  import NeedsCard from "./NeedsCard.svelte";

  interface Props {
    id: string;
    actions: IssueActions;
    /** Any write on this issue is in flight; defaults to the actions' own state. */
    busy?: boolean;
    /** The tracker (or this issue) takes no writes. */
    readOnly: boolean;
    /** The bead was sent back to the agent ("changes_requested"); anything else is awaiting approval. */
    state?: string;
    /** For a bead sent back: what the user asked to change. */
    changesNote?: string;
    /** For a bead sent back: the artifact it waits on, when it has a wait. */
    wait?: Pick<Wait, "on" | "note">;
    /** Hands a started write to the page, which keeps focus, advances and shows the "done" note once it landed. */
    onwrite: (write: Promise<boolean>, kind: "approved" | "rejected" | "changes") => void;
  }

  let { id, actions, readOnly, busy: busyProp, state = "pending", changesNote = "", wait, onwrite }: Props = $props();

  const busy = $derived(busyProp ?? actions.isBusy(id));
  const inert = $derived(busy || readOnly);
  const back = $derived(state === "changes_requested");
  const open = $derived(actions.rejectOpen === id);
  const note = $derived(actions.getDraft(rejectKey(id)));
  const long = $derived(tooLong(note));
  const reviseOpen = $derived(actions.reviseOpen === id);
  const revision = $derived(actions.getDraft(reviseKey(id)));
  const revisionBlank = $derived(revision.trim() === "");
  const revisionLong = $derived(tooLong(revision));
  // "" is "Nothing": a plain change request.
  const waitChoice = $derived(actions.getDraft(reviseWaitKey(id)));
  const waitOn = $derived(WAIT_ON_KINDS.find((k) => k === waitChoice));
  const waitNote = $derived((wait?.note ?? "").trim().replace(/[.\s]+$/, ""));
</script>

<NeedsCard tone="pinned" label="Approval">
  {#snippet title()}{back ? "Changes requested" : "Awaiting your approval"}{/snippet}

  <div class="ap" data-issue={id}>
    {#if back && changesNote}<blockquote class="quote" data-changes-note>{changesNote}</blockquote>{/if}
    {#if back && wait}
      <p class="waitline" data-wait>Waiting on {withArticle(wait.on)}{waitNote ? `: ${waitNote}` : ""}. It comes back to your queue when the agent links it.</p>
    {/if}
    {#if reviseOpen}
      <textarea
        id="revise-note-{id}"
        class="ta"
        rows="4"
        maxlength={MAX_TEXT}
        placeholder="What should the agent change before you approve it?"
        aria-label="What should change?"
        disabled={inert}
        aria-invalid={revisionLong ? "true" : undefined}
        aria-describedby={revisionLong ? `revise-long-${id}` : undefined}
        value={revision}
        oninput={(e) => actions.setDraft(reviseKey(id), e.currentTarget.value)}
      ></textarea>
      {#if revisionLong}<p class="warn" id="revise-long-{id}" role="alert">Too long: the text can be at most {MAX_TEXT} bytes.</p>{/if}
      <fieldset class="wait" data-wait-choice disabled={inert}>
        <legend class="lab">Before it comes back, wait for</legend>
        <div class="pills">
          <label class="pill" class:on={waitOn === undefined}>
            <input type="radio" name="revise-wait-{id}" value="" checked={waitOn === undefined} onchange={() => actions.setDraft(reviseWaitKey(id), "")} />Nothing
          </label>
          {#each WAIT_ON_KINDS as kind (kind)}
            <label class="pill" class:on={waitOn === kind}>
              <input type="radio" name="revise-wait-{id}" value={kind} checked={waitOn === kind} onchange={() => actions.setDraft(reviseWaitKey(id), kind)} />{kind === "mock" ? "Mock" : kind === "capture" ? "Capture" : "Build"}
            </label>
          {/each}
        </div>
      </fieldset>
      <div class="acts">
        <button type="button" class="btn primary" disabled={inert || revisionBlank || revisionLong} title={readOnly ? READ_ONLY_TITLE : ""} onclick={() => onwrite(actions.reviseBead(id, revision, waitOn), "changes")}>
          {busy ? "Saving…" : "Send back"}
        </button>
        <button type="button" class="btn" disabled={busy} onclick={() => actions.closeRevise()}>Cancel</button>
      </div>
    {:else if !open}
      <div class="acts">
        <button type="button" class="btn primary" disabled={inert} title={readOnly ? READ_ONLY_TITLE : ""} onclick={() => onwrite(actions.approveBead(id), "approved")}>
          {busy ? "Saving…" : "Approve"}
        </button>
        <button type="button" class="btn" disabled={inert} title={readOnly ? READ_ONLY_TITLE : ""} onclick={() => actions.openRevise(id)}>Request changes…</button>
        <button type="button" class="btn ghost-danger" disabled={inert} title={readOnly ? READ_ONLY_TITLE : ""} onclick={() => actions.openReject(id)}>Reject</button>
      </div>
    {:else}
      <label class="lab" for="reject-note-{id}">Reason (optional, becomes the close reason)</label>
      <textarea
        id="reject-note-{id}"
        class="ta"
        rows="3"
        maxlength={MAX_TEXT}
        disabled={inert}
        aria-invalid={long ? "true" : undefined}
        aria-describedby={long ? `reject-long-${id}` : undefined}
        value={note}
        oninput={(e) => actions.setDraft(rejectKey(id), e.currentTarget.value)}
      ></textarea>
      {#if long}<p class="warn" id="reject-long-{id}" role="alert">Too long: the reason can be at most {MAX_TEXT} bytes.</p>{/if}
      <div class="acts">
        <button type="button" class="btn danger" disabled={inert || long} title={readOnly ? READ_ONLY_TITLE : ""} onclick={() => onwrite(actions.rejectBead(id, note), "rejected")}>
          {busy ? "Saving…" : "Reject and close"}
        </button>
        <button type="button" class="btn" disabled={busy} onclick={() => actions.closeReject()}>Cancel</button>
      </div>
    {/if}
  </div>
</NeedsCard>

<style>
  .ap {
    margin-top: 8px;
  }
  .quote {
    margin: 0 0 var(--space-3);
    padding: var(--space-2) var(--space-3);
    border-left: 3px solid var(--border-strong);
    background: var(--bg-subtle);
    font-size: var(--text-sm);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .waitline {
    margin: 0 0 var(--space-3);
    font-size: var(--text-xs);
    color: var(--text-muted);
  }
  .wait {
    margin: 8px 0 0;
    padding: 0;
    border: 0;
    min-width: 0;
  }
  .wait .lab {
    padding: 0;
  }
  .pills {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .pill {
    position: relative;
    display: inline-flex;
    align-items: center;
    height: 24px;
    padding: 0 10px;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    font-size: var(--text-sm);
    cursor: pointer;
  }
  .pill.on {
    border-color: var(--accent-strong);
    background: var(--bg-subtle);
  }
  /* The radio stays in the page for assistive tech; the pill shows its state. */
  .pill input {
    position: absolute;
    opacity: 0;
    width: 0;
    height: 0;
    margin: 0;
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 8px;
  }
  .lab {
    display: block;
    margin-bottom: 4px;
    font-size: var(--text-xs);
    color: var(--text-muted);
  }
  .ta {
    display: block;
    width: 100%;
    min-height: 60px;
    padding: 6px 8px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg);
    color: inherit;
    font: inherit;
    font-size: var(--text-sm);
    resize: vertical;
  }
  .warn {
    margin: 4px 0 0;
    font-size: var(--text-xs);
    color: var(--danger);
  }
  .btn {
    height: 28px;
    padding: 0 12px;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--bg-raised);
    font-size: var(--text-sm);
    cursor: pointer;
  }
  .btn:hover:not(:disabled) {
    background: var(--bg-hover);
  }
  .btn:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }
  .btn.primary {
    background: var(--accent-strong);
    border-color: var(--accent-strong);
    color: var(--on-accent);
  }
  .btn.primary:hover:not(:disabled) {
    background: var(--accent-strong);
    filter: brightness(1.1);
  }
  .btn.danger {
    border-color: var(--danger);
    color: var(--danger);
  }
  .btn.ghost-danger {
    border-color: transparent;
    background: transparent;
    color: var(--danger);
  }
  .btn.danger:hover:not(:disabled),
  .btn.ghost-danger:hover:not(:disabled) {
    background: var(--danger-subtle);
  }
</style>
