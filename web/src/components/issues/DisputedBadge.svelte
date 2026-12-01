<script lang="ts">
  import type { ListItem } from "../../lib/api/types";
  import { disputedMarker } from "../../lib/issues/model";

  /**
   * "Disputed" (danger tone) on a row whose sign-off was disputed and not resolved yet, so a closed
   * issue does not read as plainly completed. Once handed off it names the follow-up
   * ("Disputed → beads-xyz"). Renders nothing for any other sign-off state.
   */
  let { item }: { item: Pick<ListItem, "signoff" | "signoff_resolved_by"> } = $props();

  const label = $derived(disputedMarker(item));
</script>

{#if label}
  <span class="disputed" data-disputed title={item.signoff === "handed_off" ? `Sign-off disputed; waiting on ${item.signoff_resolved_by ?? "its follow-up"}` : "Sign-off disputed, not handled yet"}>{label}</span>
{/if}

<style>
  .disputed {
    order: 7;
    flex: 0 1 auto;
    min-width: 0;
    max-width: 240px;
    height: 20px;
    padding: 0 8px;
    border-radius: 10px;
    font-size: var(--text-xs);
    font-weight: 600;
    line-height: 18px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    background: var(--danger-subtle);
    color: var(--danger);
    border: 1px solid var(--danger);
  }
</style>
