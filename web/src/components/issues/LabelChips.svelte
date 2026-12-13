<script lang="ts">
  import { fitLabels } from "../../lib/issues/label-fit";
  import { labelClass, systemKind } from "../../lib/issues/label-color";

  let { labels }: { labels: readonly string[] } = $props();

  /** The gap between chips (the CSS `gap`). */
  const GAP = 4;

  let box = $state<HTMLElement>();
  let meas = $state<HTMLElement>();
  let measMore = $state<HTMLElement>();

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
    if (!box || !meas || !measMore) return;
    // The column is as wide as all the chips when they fit, to the sub-pixel: the epsilon keeps a
    // fractional width from folding the last chip into "+N" for 0.3px.
    avail = box.getBoundingClientRect().width + 0.5;
    widths = [...meas.querySelectorAll<HTMLElement>(".mlbl")].map((e) => e.getBoundingClientRect().width);
    moreWidth = measMore.querySelector<HTMLElement>(".mlbl")?.getBoundingClientRect().width ?? 0;
    measuredFor = labels.join("\u0000");
  }

  // The column resizing (the list resized, a container query changed its width) and the hidden
  // copies resizing (the font arrived) both measure again. The column's width comes from the hidden
  // copy of all the chips, not from the chips shown, so folding labels into "+N" never changes the
  // room it measures.
  $effect(() => {
    void key;
    if (!box || !meas || !measMore) return;
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(box);
    ro.observe(meas);
    ro.observe(measMore);
    return () => ro.disconnect();
  });
</script>

{#snippet text(l: string)}{systemKind(l) === "need" ? "? " : ""}{l}{/snippet}

{#if labels.length > 0}
  <span class="c-labels" title={labels.join(", ")} bind:this={box}>
    <!-- Takes the room: the hidden copy of every chip is the only thing in the flow, so the column is as
         wide as all the labels need (up to the cap, or what the title leaves) and does not depend on how
         many are shown. The visible chips sit against its right edge, next to the age. -->
    <span class="meas" aria-hidden="true" bind:this={meas}>
      {#each labels as l (l)}
        <span class="mlbl {labelClass(l)}">{@render text(l)}</span>
      {/each}
    </span>
    <span class="meas-more" aria-hidden="true" bind:this={measMore}>
      <span class="mlbl more">+{labels.length}</span>
    </span>
    <span class="shown">
      {#each shown as l (l)}
        <span class="lbl {labelClass(l)}">{@render text(l)}</span>
      {/each}
      {#if rest.length > 0}
        <span class="lbl more" data-more title={rest.join(", ")}>+{rest.length}</span>
      {/if}
    </span>
  </span>
{/if}

<style>
  /* Not a fixed width: the column is as wide as its chips (flex-basis auto), capped by the list width
     below, and shrinks (min-width: 0) before the title goes under its floor (TreeRow). */
  .c-labels {
    order: 9;
    position: relative;
    flex: 0 1 auto;
    min-width: 0;
    max-width: 220px;
    height: 18px;
    overflow: hidden;
  }
  .shown {
    position: absolute;
    top: 0;
    right: 0;
    display: flex;
    gap: 4px;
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
  /* A hidden copy of every chip, only for measuring and for sizing the column; it is never seen. */
  .meas {
    display: flex;
    gap: 4px;
    width: max-content;
    visibility: hidden;
    pointer-events: none;
  }
  .meas-more {
    position: absolute;
    top: 0;
    left: 0;
    visibility: hidden;
    pointer-events: none;
  }
  .more {
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    color: var(--text-muted);
  }
  /* The cap grows with the list: the room the triage score used to take, and more. */
  @container list (min-width: 1040px) {
    .c-labels {
      max-width: 340px;
    }
  }
  @container list (min-width: 1400px) {
    .c-labels {
      max-width: 520px;
    }
  }
  @container list (max-width: 779px) {
    .c-labels {
      display: none;
    }
  }
</style>
