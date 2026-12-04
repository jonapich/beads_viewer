<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { closeRefCard, getBead, getRefHover } from "../../lib/beadrefs.svelte";
  import { placeCard } from "../../lib/glossary.svelte";
  import { displayStatus } from "../../lib/issues/model";
  import { route } from "../../lib/router/router.svelte";
  import StatusGlyph from "../issues/StatusGlyph.svelte";
  import TypeIcon from "../issues/TypeIcon.svelte";

  // The one hover card of the bead ids: every id in bead text asks for it (lib/beadrefs.svelte.ts).
  // Mounted once, in App, for the same reason as GlossaryCard. It shows the type icon, the status
  // glyph and the title, and nothing in it is interactive, so it ignores the pointer.
  const hover = $derived(getRefHover());
  const bead = $derived(hover ? getBead(hover.id) : undefined);

  let el = $state<HTMLElement>();

  // Fixed position through CSSOM (setProperty), not a style attribute, so the CSP stays default-src 'self'.
  function place(): void {
    const target = el;
    const h = hover;
    if (!target || !h) return;
    const { x, y } = placeCard(
      h.anchor,
      { width: target.offsetWidth, height: target.offsetHeight },
      { width: window.innerWidth, height: window.innerHeight },
    );
    target.style.setProperty("--bc-x", `${x}px`);
    target.style.setProperty("--bc-y", `${y}px`);
  }

  $effect(() => {
    void hover;
    void bead;
    void el;
    untrack(place);
  });

  // A new page takes the card with it.
  $effect(() => {
    void route.path;
    untrack(closeRefCard);
  });

  // Scrolling anything, resizing or leaving the window closes it.
  onMount(() => {
    document.addEventListener("scroll", closeRefCard, true);
    window.addEventListener("blur", closeRefCard);
    window.addEventListener("resize", closeRefCard);
    return () => {
      document.removeEventListener("scroll", closeRefCard, true);
      window.removeEventListener("blur", closeRefCard);
      window.removeEventListener("resize", closeRefCard);
    };
  });
</script>

{#if hover && bead}
  <div class="card" role="tooltip" data-bead-card bind:this={el}>
    <span class="ic"><TypeIcon type={bead.issue_type} size={14} /></span>
    <span class="sg"><StatusGlyph status={displayStatus(bead)} /></span>
    <span class="title" class:closed={bead.status === "closed"}>{bead.title}</span>
  </div>
{/if}

<style>
  .card {
    position: fixed;
    left: var(--bc-x, 0);
    top: var(--bc-y, 0);
    z-index: 60;
    display: flex;
    align-items: flex-start;
    gap: var(--space-2);
    width: max-content;
    max-width: 360px;
    padding: 6px var(--space-3);
    background: var(--bg-raised);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-pop);
    font-size: var(--text-sm);
    line-height: 1.4;
    pointer-events: none;
  }
  .ic {
    flex: none;
    display: inline-flex;
    margin-top: 2px;
  }
  .sg {
    flex: none;
    display: inline-flex;
    margin-top: 1px;
  }
  .title {
    min-width: 0;
    font-weight: 600;
    color: var(--text);
    overflow-wrap: anywhere;
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    overflow: hidden;
  }
  .title.closed {
    color: var(--text-muted);
  }
</style>
