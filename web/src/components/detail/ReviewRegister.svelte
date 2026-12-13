<script lang="ts">
  import type { Finding, ReviewRegister } from "../../lib/api/types";
  import { absTime } from "../../lib/issues/detail";
  import { countsText, decisionLine, historyLine, locationOf, roundBlocks, unstructuredNote } from "../../lib/issues/review";
  import Section from "./Section.svelte";

  interface Props {
    /** The issue the register belongs to: finding ids (R1-1) repeat on every bead, and the bead modal reuses this component. */
    issueId: string;
    review: ReviewRegister;
    open?: boolean;
  }

  let { issueId, review, open = $bindable(false) }: Props = $props();

  const blocks = $derived(roundBlocks(review));
  const note = $derived(unstructuredNote(review));
  // Which findings are expanded: view state keyed `<issue id>:<finding id>`, kept across refetches (the component stays mounted).
  let expanded = $state<Record<string, boolean>>({});
  const keyOf = (f: Finding): string => `${issueId}:${f.id}`;
</script>

<Section name="review" title="Review" count={review.counts.open} bind:open>
  <div class="chips" aria-label="Findings by status">
    <span>{countsText(review.counts)}</span>
    {#if review.open_blocking > 0}<span class="blocking">· {review.open_blocking} blocking open</span>{/if}
  </div>

  {#each blocks as b (b.round)}
    <div class="round" data-round={b.round}>
      <h3>Round {b.round} <span class="meta">{countsText(b.counts)}</span></h3>
      {#each b.findings as f (f.id)}
        {@render row(f)}
      {/each}
    </div>
  {/each}

  {#if note}<p class="note">{note}</p>{/if}
</Section>

{#snippet row(f: Finding)}
  {@const loc = locationOf(f)}
  {@const decision = decisionLine(f)}
  <div class="finding" data-status={f.status}>
    <button
      type="button"
      class="row"
      aria-expanded={expanded[keyOf(f)] ? "true" : "false"}
      onclick={() => (expanded[keyOf(f)] = !expanded[keyOf(f)])}
    >
      <span class="id">{f.id}</span>
      <span class="sev" data-sev={f.severity}>{f.severity || "-"}</span>
      <span class="status" data-status={f.status}>{f.status}</span>
      <span class="what">
        <span class="sum">{f.summary || "(raised by no review)"}</span>
        {#if loc}<span class="loc">{loc}</span>{/if}
      </span>
    </button>
    {#if expanded[keyOf(f)]}
      <div class="more">
        {#if f.fix}<p><span class="k">Fix</span> {f.fix}</p>{/if}
        {#if decision}<p><span class="k">Decision</span> {decision}</p>{/if}
        <ol class="hist">
          {#each f.history as e, i (i)}
            <li>{historyLine(e, absTime(e.at))}</li>
          {/each}
        </ol>
      </div>
    {/if}
  </div>
{/snippet}

<style>
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 0 var(--space-1);
    font-size: var(--text-sm);
    color: var(--text-muted);
    margin-bottom: var(--space-3);
  }
  .blocking {
    color: var(--danger);
    font-weight: 600;
  }
  .round {
    margin-bottom: var(--space-3);
  }
  h3 {
    display: flex;
    gap: 6px;
    align-items: baseline;
    margin: 0 0 2px;
    font-size: var(--text-sm);
    font-weight: 600;
    color: var(--text-muted);
  }
  .meta {
    font-weight: 400;
    color: var(--text-faint);
  }
  .finding[data-status="dropped"] {
    opacity: 0.6;
  }
  .row {
    display: grid;
    grid-template-columns: 56px 84px 72px minmax(0, 1fr);
    align-items: center;
    column-gap: var(--space-2);
    width: 100%;
    min-height: 28px;
    padding: 0;
    border: 0;
    border-radius: var(--radius-sm);
    background: none;
    color: var(--text);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .row:hover {
    background: var(--bg-hover);
  }
  .id {
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .sev,
  .status {
    --c: var(--text-muted);
    justify-self: start;
    font-size: var(--text-xs);
    font-weight: 600;
    line-height: 16px;
    padding: 0 6px;
    border-radius: var(--radius-sm);
    white-space: nowrap;
    color: var(--c);
    background: color-mix(in srgb, var(--c) 14%, transparent);
  }
  .sev[data-sev="blocking"] {
    --c: var(--danger);
    background: var(--danger-subtle);
  }
  .sev[data-sev="should-fix"] {
    --c: var(--warning);
    background: var(--warning-subtle);
  }
  .status {
    font-weight: 500;
    border: 1px solid color-mix(in srgb, var(--c) 30%, transparent);
    border-radius: 9px;
  }
  .status[data-status="open"] {
    --c: var(--text);
    background: none;
    border-color: var(--border-strong);
  }
  .status[data-status="fixed"] {
    --c: var(--success);
    background: var(--success-subtle);
  }
  .status[data-status="dropped"] {
    --c: var(--text-faint);
  }
  .what {
    display: flex;
    flex-direction: column;
    min-width: 0;
    padding: 2px 0;
  }
  .sum {
    font-size: var(--text-base);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .loc {
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    color: var(--text-faint);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .more {
    margin: 2px 0 var(--space-2) 56px;
    padding-left: var(--space-2);
    border-left: 2px solid var(--border);
    font-size: var(--text-sm);
  }
  .more p {
    margin: 0 0 var(--space-1);
  }
  .k {
    color: var(--text-muted);
    font-weight: 600;
    margin-right: var(--space-1);
  }
  .hist {
    list-style: none;
    margin: 0;
    padding: 0;
    color: var(--text-muted);
    font-size: var(--text-xs);
  }
  .note {
    margin: 0;
    font-size: var(--text-sm);
    color: var(--text-faint);
  }
</style>
