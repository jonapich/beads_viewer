<script lang="ts">
  import { fitLabels } from "../../lib/issues/label-fit";
  import { labelClass, systemKind } from "../../lib/issues/label-color";

  let { labels }: { labels: readonly string[] } = $props();

  /** The gap between chips (the CSS `gap`). */
  const GAP = 4;

  let box = $state<HTMLElement>();
  let meas = $state<HTMLElement>();

  // Measured, not guessed: a hidden copy of every chip gives the natural widths, the column gives
  // the room. Until both are known (first render, or the column is display: none) all chips are
  // rendered and the column clips them.
  let avail = $state(0);
  let widths = $state<readonly number[]>([]);
  let moreWidth = $state(0);
  let measuredFor = $state("");

  const key = $derived(labels.join("\u0000"));
  const count = $derived(
    avail > 0 && measuredFor === key && widths.length === labels.length ? fitLabels(widths, avail, GAP, moreWidth) : labels.length,
  );
  const shown = $derived(labels.slice(0, count));
  const rest = $derived(labels.slice(count));

  function measure(): void {
    if (!box || !meas) return;
    avail = box.clientWidth;
    widths = [...meas.querySelectorAll<HTMLElement>(".mlbl:not(.more)")].map((e) => e.getBoundingClientRect().width);
    moreWidth = meas.querySelector<HTMLElement>(".mlbl.more")?.getBoundingClientRect().width ?? 0;
    measuredFor = labels.join("\u0000");
  }

  // The column resizing (the list resized, a container query changed its width) and the hidden
  // copy resizing (the font arrived) both measure again.
  $effect(() => {
    void key;
    if (!box || !meas) return;
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(box);
    ro.observe(meas);
    return () => ro.disconnect();
  });
</script>

{#snippet text(l: string)}{systemKind(l) === "need" ? "? " : ""}{l}{/snippet}

<span class="c-labels" title={labels.join(", ")} bind:this={box}>
  {#each shown as l (l)}
    <span class="lbl {labelClass(l)}">{@render text(l)}</span>
  {/each}
  {#if rest.length > 0}
    <span class="lbl more" data-more title={rest.join(", ")}>+{rest.length}</span>
  {/if}
  <span class="meas" aria-hidden="true" bind:this={meas}>
    {#each labels as l (l)}
      <span class="mlbl {labelClass(l)}">{@render text(l)}</span>
    {/each}
    <span class="mlbl more">+{labels.length}</span>
  </span>
</span>

<style>
  .c-labels {
    order: 9;
    position: relative;
    display: flex;
    gap: 4px;
    flex: none;
    width: 220px;
    overflow: hidden;
  }
  .lbl,
  .mlbl {
    flex: none;
    max-width: 140px;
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
  /* A hidden copy of every chip, only for measuring: it takes no room and is never seen. */
  .meas {
    position: absolute;
    top: 0;
    left: 0;
    display: flex;
    gap: 4px;
    width: max-content;
    visibility: hidden;
    pointer-events: none;
  }
  .more {
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    color: var(--text-muted);
  }
  /* The column grows with the list: the room the triage score used to take, and more. */
  @container list (min-width: 1040px) {
    .c-labels {
      width: 340px;
    }
  }
  @container list (min-width: 1400px) {
    .c-labels {
      width: 520px;
    }
  }
  @container list (max-width: 779px) {
    .c-labels {
      display: none;
    }
  }
</style>
