<script lang="ts">
  import { signoffPill } from "../../lib/issues/detail";

  /**
   * The sign-off state (pending, approved, disputed, handed_off, waived) as a coloured pill, by
   * [data-state]. A handed_off dispute reads "Disputed → <follow-up>" in the disputed (danger)
   * tone, the follow-up id a link to its page.
   */
  let { state, resolvedBy = "" }: { state: string; resolvedBy?: string } = $props();

  const pill = $derived(signoffPill(state));
  const tone = $derived(state === "handed_off" ? "disputed" : state);
</script>

<span class="pill" data-state={tone}>
  {#if pill.glyph}<span aria-hidden="true">{pill.glyph}</span>{/if}{pill.label}{#if state === "handed_off" && resolvedBy}<span aria-hidden="true">→</span><a class="to" href="/issues/{encodeURIComponent(resolvedBy)}" title="Open the follow-up">{resolvedBy}</a>{/if}
</span>

<style>
  .pill {
    --c: var(--text-muted);
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 22px;
    padding: 0 var(--space-2);
    border-radius: 11px;
    font-size: var(--text-sm);
    font-weight: 500;
    line-height: 1;
    white-space: nowrap;
    color: var(--c);
    background: color-mix(in srgb, var(--c) 14%, transparent);
    border: 1px solid color-mix(in srgb, var(--c) 30%, transparent);
  }
  .to {
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    color: inherit;
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .pill[data-state="pending"] {
    --c: var(--warning);
  }
  .pill[data-state="approved"] {
    --c: var(--success);
  }
  .pill[data-state="disputed"] {
    --c: var(--danger);
  }
  .pill[data-state="waived"] {
    --c: var(--status-closed);
  }
</style>
