<script lang="ts">
  import { MAX_TEXT, READ_ONLY_TITLE, tooLong } from "../../lib/issues/writes";

  interface Props {
    issueId: string;
    /** A write on this issue is in flight. */
    busy: boolean;
    /** The tracker (or this issue) takes no writes. */
    disabled: boolean;
    /** The "Request changes" text form is showing. */
    open: boolean;
    /** The unsent text; the owner keeps it, so it survives a re-render. */
    text: string;
    onapprove: () => void;
    /** Show the text form. */
    onopen: () => void;
    /** Hide the text form (the text is kept). */
    oncancel: () => void;
    ontext: (text: string) => void;
    onrequest: (text: string) => void;
  }

  let { issueId, busy, disabled, open, text, onapprove, onopen, oncancel, ontext, onrequest }: Props = $props();

  const blank = $derived(text.trim() === "");
  const long = $derived(tooLong(text));
  const inert = $derived(busy || disabled);
</script>

<div class="da" data-design-review={issueId}>
  {#if !open}
    <div class="acts">
      <button type="button" class="btn primary" disabled={inert} title={disabled ? READ_ONLY_TITLE : "Posts “approved” and removes needs-design: it leaves the inbox"} onclick={onapprove}>
        {busy ? "Saving…" : "Approve mock"}
      </button>
      <button type="button" class="btn" disabled={inert} title={disabled ? READ_ONLY_TITLE : "Asks for another round: the label stays and so does the card"} onclick={onopen}>
        Request changes…
      </button>
    </div>
  {:else}
    <label class="lab" for="changes-text-{issueId}">What should change?</label>
    <textarea
      id="changes-text-{issueId}"
      class="ta"
      rows="4"
      maxlength={MAX_TEXT}
      placeholder="What is wrong or missing in the mock?"
      disabled={inert}
      aria-invalid={long ? "true" : undefined}
      aria-describedby={long ? `changes-long-${issueId}` : undefined}
      value={text}
      oninput={(e) => ontext(e.currentTarget.value)}
    ></textarea>
    {#if long}<p class="warn" id="changes-long-{issueId}" role="alert">Too long: the text can be at most {MAX_TEXT} bytes.</p>{/if}
    <div class="acts">
      <button type="button" class="btn primary" disabled={inert || blank || long} title={disabled ? READ_ONLY_TITLE : ""} onclick={() => onrequest(text)}>
        {busy ? "Saving…" : "Send changes"}
      </button>
      <button type="button" class="btn" disabled={busy} onclick={oncancel}>Cancel</button>
    </div>
  {/if}
</div>

<style>
  .da {
    margin-top: 8px;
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
    min-height: 72px;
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
</style>
