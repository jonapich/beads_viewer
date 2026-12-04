<script lang="ts">
  import { beadModal, openBead } from "../../lib/bead-modal.svelte";
  import { closeRefCard, hoverRef, leaveRef } from "../../lib/beadrefs.svelte";
  import { route } from "../../lib/router/router.svelte";

  /** One bead id found in bead text: a link to its page that opens the detail modal on a plain click, and asks for the shared hover card (BeadCard, mounted in App). */
  let { id, strong = false, code = false }: { id: string; strong?: boolean; code?: boolean } = $props();

  // An id that wraps over two lines has two boxes: the card goes against the one under the pointer.
  function enter(e: MouseEvent): void {
    const el = e.currentTarget;
    if (!(el instanceof HTMLElement)) return;
    const rects = [...el.getClientRects()];
    const r = rects.find((x) => e.clientY >= x.top && e.clientY <= x.bottom) ?? el.getBoundingClientRect();
    hoverRef(id, { left: r.left, top: r.top, bottom: r.bottom });
  }

  // A plain left click opens the modal; with a modifier (new tab, new window) the link works as a link.
  // The router's own click handler skips an event that is already default-prevented.
  function click(e: MouseEvent): void {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    closeRefCard();
    // The page already is this issue and no modal is over it: there is nothing more to show.
    if (beadModal.stack.length === 0 && route.params["id"] === id) return;
    openBead(id);
  }
</script>

{#snippet link()}
  <!-- Mouse only: the card has no keyboard route. The link itself is focusable and opens the page. -->
  <a class="bref" href="/issues/{encodeURIComponent(id)}" onmouseenter={enter} onmouseleave={leaveRef} onclick={click}>{id}</a>
{/snippet}

{#if code}<code>{@render link()}</code>{:else if strong}<strong>{@render link()}</strong>{:else}{@render link()}{/if}

<style>
  .bref {
    font-family: var(--font-mono);
    font-size: 0.92em;
    color: var(--accent);
    text-decoration: none;
    border-radius: 2px;
    cursor: pointer;
  }
  .bref:hover {
    text-decoration: underline;
    background: var(--accent-subtle);
  }
  /* Same look as the other code spans (Inlines, FileRef): the link takes the code's size, not .bref's own em on top of it. */
  code {
    font-size: var(--text-sm);
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    padding: 0 4px;
  }
  code .bref {
    font-size: inherit;
  }
</style>
