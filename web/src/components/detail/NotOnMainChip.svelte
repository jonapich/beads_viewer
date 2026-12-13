<script lang="ts">
  import type { LandingCommit } from "../../lib/api/types";
  import { notOnMain, notOnMainTitle } from "../../lib/issues/detail";

  interface Props {
    /** The bead's commits against main; the chip shows only when one is known not to be there. */
    landing: readonly LandingCommit[] | undefined;
  }

  let { landing }: Props = $props();
</script>

<!-- A closed bead whose commit is still on a side branch (a lane): bd close --commit recorded it, git says main lacks it. -->
{#if notOnMain(landing)}
  <span class="chip warn" data-landing="not-on-main" title={notOnMainTitle(landing)}>not on main</span>
{/if}

<style>
  .chip {
    display: inline-flex;
    align-items: center;
    height: 22px;
    padding: 0 var(--space-2);
    border-radius: 11px;
    font-size: var(--text-sm);
    border: 1px solid var(--border);
    white-space: nowrap;
  }
  .chip.warn {
    background: color-mix(in srgb, var(--warning) 16%, transparent);
    border-color: color-mix(in srgb, var(--warning) 40%, transparent);
    color: var(--warning);
  }
</style>
