<script lang="ts">
  import { summaryText, type Stats } from "../../lib/issues/summary";

  interface Props {
    stats: Stats;
    query: string;
    /** Phase 2 (triage scores) is still being computed. */
    computing: boolean;
    /** The tracker was loaded open-issues-only, so State Closed/All are otherwise silently empty. */
    openOnly: boolean;
    searching: boolean;
    searchFailed: boolean;
    queryTooLong: boolean;
  }

  let { stats, query, computing, openOnly, searching, searchFailed, queryTooLong }: Props = $props();
</script>

<div class="summary" aria-live="polite">
  <span>
    {summaryText(stats, query)}
    {#if queryTooLong}· Query too long{/if}
    {#if searchFailed}· Search failed{/if}
    {#if searching}· searching…{/if}
    {#if computing}· computing triage…{/if}
    {#if openOnly}· closed issues not loaded (large tracker){/if}
  </span>
</div>

<style>
  .summary {
    font-size: var(--text-sm);
    color: var(--text-muted);
    margin: 4px 0 8px;
    min-height: 18px;
    display: flex;
    gap: 12px;
    flex-wrap: wrap;
    align-items: center;
  }
</style>
