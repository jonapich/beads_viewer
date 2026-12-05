<script lang="ts">
  import { MAX_TEXT, tooLong } from "../../lib/issues/writes";

  interface Props {
    id: string;
    /** The unsent text; the owner keeps it, so it survives a re-render and a refetch. */
    text: string;
    /** A write on this issue is in flight. */
    busy: boolean;
    ontext: (text: string) => void;
    onpost: (text: string) => void;
  }

  let { id, text, busy, ontext, onpost }: Props = $props();

  const long = $derived(tooLong(text));
  const ready = $derived(text.trim() !== "" && !long);
</script>

<div class="cc" data-composer={id}>
  <label class="lab" for="comment-text-{id}">Add a comment</label>
  <textarea
    id="comment-text-{id}"
    class="ta"
    rows="3"
    maxlength={MAX_TEXT}
    disabled={busy}
    aria-invalid={long ? "true" : undefined}
    aria-describedby={long ? `comment-long-${id}` : undefined}
    value={text}
    oninput={(e) => ontext(e.currentTarget.value)}
  ></textarea>
  {#if long}<p class="warn" id="comment-long-{id}" role="alert">Too long: the comment can be at most {MAX_TEXT} bytes.</p>{/if}
  <button type="button" class="btn primary" disabled={busy || !ready} onclick={() => onpost(text)}>
    {busy ? "Saving…" : "Add comment"}
  </button>
</div>

<style>
  .cc {
    margin-top: var(--space-3);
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
    min-height: 56px;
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
    margin-top: 8px;
    padding: 0 12px;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--bg-raised);
    font-size: var(--text-sm);
    cursor: pointer;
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
</style>
