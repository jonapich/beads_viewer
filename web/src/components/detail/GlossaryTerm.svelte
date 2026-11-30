<script lang="ts">
  import type { GlossaryEntry } from "../../lib/glossary";
  import { hoverTerm, leaveTerm } from "../../lib/glossary.svelte";

  /** One glossary term found in bead text: underlined, and hovering it asks for the shared card (GlossaryCard, mounted in App). */
  let { entry, text }: { entry: GlossaryEntry; text: string } = $props();

  // A term that wraps over two lines has two boxes: the card goes against the one under the pointer.
  function enter(e: MouseEvent): void {
    const el = e.currentTarget;
    if (!(el instanceof HTMLElement)) return;
    const rects = [...el.getClientRects()];
    const r = rects.find((x) => e.clientY >= x.top && e.clientY <= x.bottom) ?? el.getBoundingClientRect();
    hoverTerm(entry, { left: r.left, top: r.top, bottom: r.bottom });
  }
</script>

<!-- Mouse only (the card has no keyboard route), so the span is not given a role or tabindex. -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<span class="gterm" onmouseenter={enter} onmouseleave={leaveTerm}>{text}</span>

<style>
  .gterm {
    color: inherit;
    text-decoration-line: underline;
    text-decoration-style: dotted;
    text-decoration-thickness: 1.5px;
    text-underline-offset: 3px;
    text-decoration-color: var(--accent);
    cursor: help;
    border-radius: 2px;
  }
  .gterm:hover {
    background: var(--accent-subtle);
  }
</style>
