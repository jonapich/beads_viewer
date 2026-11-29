<script lang="ts">
  import { labelClass, systemKind } from "../../lib/issues/label-color";

  let { labels }: { labels: readonly string[] } = $props();

  const shown = $derived(labels.slice(0, 2));
  const rest = $derived(labels.slice(2));
</script>

<span class="c-labels" title={labels.join(", ")}>
  {#each shown as l (l)}
    <span class="lbl {labelClass(l)}">{systemKind(l) === "need" ? "? " : ""}{l}</span>
  {/each}
  {#if rest.length > 0}
    <span class="lbl" title={rest.join(", ")}>+{rest.length}</span>
  {/if}
</span>

<style>
  .c-labels {
    order: 7;
    display: flex;
    gap: 4px;
    flex: none;
    width: 204px;
    overflow: hidden;
  }
  .lbl {
    flex: none;
    max-width: 100px;
    overflow: hidden;
    text-overflow: ellipsis;
    height: 18px;
    line-height: 16px;
    padding: 0 6px;
    border-radius: var(--radius-sm);
    font-size: var(--text-xs);
    background: var(--lc-bg, var(--bg-subtle));
    border: 1px var(--lc-bs, solid) var(--lc-bd, var(--border));
    white-space: nowrap;
    color: var(--lc-fg, var(--text-muted));
  }
  @container list (max-width: 779px) {
    .c-labels {
      display: none;
    }
  }
</style>
