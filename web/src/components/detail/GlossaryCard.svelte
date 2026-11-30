<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { closeCard, enterCard, getHover, leaveCard, placeCard } from "../../lib/glossary.svelte";
  import { route } from "../../lib/router/router.svelte";
  import Markdown from "./Markdown.svelte";

  // The one hover card of the app: every glossary term asks for it (lib/glossary.svelte.ts).
  // Mounted once, in App: position: fixed is relative to the nearest transformed ancestor, so it
  // cannot live inside a virtualised list or a drawer.
  const hover = $derived(getHover());

  let el = $state<HTMLElement>();

  // Fixed position through CSSOM (setProperty), not a style attribute, so the CSP stays
  // default-src 'self'. Measured with the definition rendered in; effects run before paint.
  function place(): void {
    const target = el;
    const h = hover;
    if (!target || !h) return;
    const { x, y } = placeCard(
      h.anchor,
      { width: target.offsetWidth, height: target.offsetHeight },
      { width: window.innerWidth, height: window.innerHeight },
    );
    target.style.setProperty("--gc-x", `${x}px`);
    target.style.setProperty("--gc-y", `${y}px`);
  }

  $effect(() => {
    void hover;
    void el;
    untrack(place);
  });

  // A new page takes the card with it.
  $effect(() => {
    void route.path;
    untrack(closeCard);
  });

  // Scrolling the page, resizing or leaving the window closes it. Scrolling the card's own text does not.
  onMount(() => {
    const onScroll = (e: Event): void => {
      if (e.target instanceof Node && el?.contains(e.target)) return;
      closeCard();
    };
    document.addEventListener("scroll", onScroll, true);
    window.addEventListener("blur", closeCard);
    window.addEventListener("resize", closeCard);
    return () => {
      document.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("blur", closeCard);
      window.removeEventListener("resize", closeCard);
    };
  });
</script>

{#if hover}
  <!-- Mouse only, and no title attribute (a second, native tooltip): the card stays while the pointer is on it. -->
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div class="card" role="tooltip" data-glossary-card bind:this={el} onmouseenter={enterCard} onmouseleave={leaveCard}>
    <div class="hd">
      <span class="term">{hover.entry.term}</span>
      <span class="tag">Glossary</span>
    </div>
    <div class="body"><Markdown src={hover.entry.definition} glossary={false} /></div>
  </div>
{/if}

<style>
  .card {
    position: fixed;
    left: var(--gc-x, 0);
    top: var(--gc-y, 0);
    z-index: 60;
    width: max-content;
    max-width: 360px;
    padding: var(--space-2) var(--space-3);
    background: var(--bg-raised);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-pop);
    font-size: var(--text-sm);
    line-height: 1.5;
  }
  .hd {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-3);
  }
  .term {
    font-weight: 600;
    color: var(--text);
    overflow-wrap: anywhere;
  }
  .tag {
    flex: none;
    font-size: var(--text-xs);
    color: var(--text-faint);
  }
  .body {
    margin-top: var(--space-1);
    max-height: 240px;
    overflow-y: auto;
  }
  .body :global(.prose) {
    font-size: var(--text-sm);
  }
</style>
