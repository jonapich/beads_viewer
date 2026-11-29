<script lang="ts">
  import type { DeferRequest } from "../../lib/api/types";
  import { DEFER_CHOICES, MAX_DEFER_REASON, deferRequest, localDay, type DeferChoice } from "../../lib/issues/deferred";

  interface Props {
    /** The date of the page's last data refresh: the earliest day the picker offers is the day after. */
    now: number;
    /** The write is in flight. */
    busy: boolean;
    onsubmit: (req: DeferRequest) => void;
    oncancel: () => void;
  }

  let { now, busy, onsubmit, oncancel }: Props = $props();

  let choice = $state<DeferChoice>("icebox");
  let date = $state("");
  let reason = $state("");
  let error = $state("");
  const earliest = $derived(localDay(now, 1));

  function submit(e: SubmitEvent): void {
    e.preventDefault();
    const input = deferRequest(choice, date, reason, Date.now());
    if (!input.ok) {
      error = input.error;
      return;
    }
    error = "";
    onsubmit(input.request);
  }
</script>

<!-- The small inline choice under the pane's head: until when, and an optional reason. -->
<form class="defer" aria-label="Defer" onsubmit={submit}>
  <fieldset>
    <legend>Defer until</legend>
    {#each DEFER_CHOICES as c (c.value)}
      <label class="opt" title={c.hint}>
        <input type="radio" name="defer-until" value={c.value} bind:group={choice} />
        <span>{c.label}</span>
      </label>
      {#if c.value === "date"}
        <input
          class="date"
          type="date"
          aria-label="Day it comes back"
          min={earliest}
          bind:value={date}
          onfocus={() => (choice = "date")}
          oninput={() => (choice = "date")}
        />
      {/if}
    {/each}
  </fieldset>
  <label class="why">
    <span>Reason (optional)</span>
    <input type="text" maxlength={MAX_DEFER_REASON} placeholder="Why it can wait" bind:value={reason} />
  </label>
  {#if error}<p class="err" role="alert">{error}</p>{/if}
  <div class="acts">
    <button type="submit" class="btn primary" disabled={busy}>Defer</button>
    <button type="button" class="btn" onclick={oncancel}>Cancel</button>
  </div>
</form>

<style>
  .defer {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin: var(--space-3) 0;
    padding: var(--space-3);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--bg-subtle);
    font-size: var(--text-sm);
  }
  fieldset {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2) var(--space-4);
    min-width: 0;
    margin: 0;
    padding: 0;
    border: 0;
  }
  legend {
    float: left;
    margin-right: var(--space-3);
    padding: 0;
    color: var(--text-muted);
  }
  .opt {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    cursor: pointer;
  }
  .date,
  .why input {
    height: 28px;
    padding: 0 8px;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--bg-raised);
    color: var(--text);
    font: inherit;
  }
  .why {
    display: flex;
    align-items: center;
    gap: var(--space-3);
  }
  .why span {
    flex: none;
    color: var(--text-muted);
  }
  .why input {
    flex: 1;
    min-width: 0;
  }
  .err {
    margin: 0;
    color: var(--danger);
  }
  .acts {
    display: flex;
    gap: var(--space-2);
  }
  .btn {
    display: inline-flex;
    align-items: center;
    height: 28px;
    padding: 0 12px;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--bg-raised);
    font-size: var(--text-sm);
    color: var(--text);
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
</style>
