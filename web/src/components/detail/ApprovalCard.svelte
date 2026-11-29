<script lang="ts">
  import { rejectKey, type IssueActions } from "../../lib/issues/actions.svelte";
  import { MAX_TEXT, READ_ONLY_TITLE, tooLong } from "../../lib/issues/writes";
  import NeedsCard from "./NeedsCard.svelte";

  interface Props {
    id: string;
    actions: IssueActions;
    /** Any write on this issue is in flight; defaults to the actions' own state. */
    busy?: boolean;
    /** The tracker (or this issue) takes no writes. */
    readOnly: boolean;
    /** Hands a started write to the page, which keeps focus, advances and shows the "done" note once it landed. */
    onwrite: (write: Promise<boolean>, kind: "approved" | "rejected") => void;
  }

  let { id, actions, readOnly, busy: busyProp, onwrite }: Props = $props();

  const busy = $derived(busyProp ?? actions.isBusy(id));
  const inert = $derived(busy || readOnly);
  const open = $derived(actions.rejectOpen === id);
  const note = $derived(actions.getDraft(rejectKey(id)));
  const long = $derived(tooLong(note));
</script>

<NeedsCard tone="pinned" label="Approval">
  {#snippet title()}Awaiting your approval{/snippet}

  <div class="ap" data-issue={id}>
    <p class="hint">An agent filed this bead and will not start it until you approve it.</p>
    {#if !open}
      <div class="acts">
        <button type="button" class="btn primary" disabled={inert} title={readOnly ? READ_ONLY_TITLE : ""} onclick={() => onwrite(actions.approveBead(id), "approved")}>
          {busy ? "Saving…" : "Approve"}
        </button>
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
    <p class="faint">Rejecting closes the bead; reopen it to undo.</p>
  </div>
</NeedsCard>

<style>
  .ap {
    margin-top: 8px;
  }
  .hint {
    margin: 0 0 8px;
    font-size: var(--text-sm);
    color: var(--text-muted);
  }
  .faint {
    margin: 8px 0 0;
    font-size: var(--text-sm);
    color: var(--text-faint);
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
