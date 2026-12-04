<script lang="ts">
  import { untrack } from "svelte";
  import { backBead, beadModal, closeBead, openBead, topBead } from "../../lib/bead-modal.svelte";
  import { route } from "../../lib/router/router.svelte";
  import { session } from "../../lib/session.svelte";
  // This is the issue page itself, on purpose: the modal looks and behaves like /issues/<id> because it is that component.
  import IssueDetail from "../../views/IssueDetail.svelte";

  // The detail of a bead opened from an id in bead text (lib/bead-modal.svelte.ts). Mounted once, in App.
  // A plain fixed overlay, not <dialog>.showModal(): a modal dialog sits in the top layer and makes
  // everything outside it inert, so the hover cards (also mounted in App) would draw behind it.
  const top = $derived(topBead());
  let body = $state<HTMLElement>();

  // Another bead in the same panel starts at its top, as a page change does (router.svelte.ts scrolls <main>).
  $effect(() => {
    void top;
    untrack(() => body?.scrollTo(0, 0));
  });

  // A new page takes the modal with it. The URL never changes while it is open.
  $effect(() => {
    void route.path;
    untrack(closeBead);
  });

  // Closes only when the press AND the click both landed on the backdrop itself: a text selection
  // dragged from the panel to the backdrop fires its click on the backdrop and must not close it.
  let pressedBackdrop = false;

  function onbackdroppress(e: PointerEvent): void {
    pressedBackdrop = e.target === e.currentTarget;
  }

  function onbackdropclick(e: MouseEvent): void {
    const hit = pressedBackdrop && e.target === e.currentTarget;
    pressedBackdrop = false;
    if (hit) closeBead();
  }

  // The modal is not mounted under the session guard: it must not cover the signed-out screen.
  $effect(() => {
    if (session.status === "signed-out") untrack(closeBead);
  });

  // Every plain click on a link to another issue inside the panel (a related bead, the parent, an id in text) swaps the content.
  // Same guards as the router's click handler (router.svelte.ts): a link that opens a tab or downloads is left alone.
  function intercept(e: MouseEvent): void {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target instanceof Element ? e.target.closest("a[href]") : null;
    if (!(a instanceof HTMLAnchorElement) || a.hasAttribute("data-page-link") || a.origin !== location.origin) return;
    if (a.hasAttribute("download") || (a.target && a.target !== "_self")) return;
    if (a.pathname.startsWith("/api") || a.pathname.startsWith("/auth")) return;
    const m = /^\/issues\/([^/]+)$/.exec(a.pathname);
    if (!m || m[1] === undefined) {
      // Any other page: the router navigates. Close here too, as the path may be the one already shown (no route change then).
      closeBead();
      return;
    }
    e.preventDefault();
    openBead(decodeURIComponent(m[1]));
  }
</script>

{#if top !== undefined}
  <!-- The backdrop closes on a mouse press and release on itself; the X button is the accessible way to close. -->
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="bm-back" data-bead-modal onpointerdown={onbackdroppress} onclick={onbackdropclick}>
    <!-- Never focused (mouse only, no keyboard route): the click handler only intercepts links inside, which are focusable themselves. -->
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_interactive_supports_focus -->
    <div class="bm" role="dialog" aria-modal="true" aria-label="Issue {top}" onclick={intercept}>
      <div class="bm-bar">
        {#if beadModal.stack.length > 1}
          <button type="button" class="tb" data-bead-back onclick={backBead}>&lsaquo; Back</button>
        {/if}
        <span class="sp"></span>
        <!-- data-page-link: a real navigation, which closes the modal on the route change. -->
        <a class="tb" data-page-link href="/issues/{encodeURIComponent(top)}" onclick={closeBead}>Open full page</a>
        <button type="button" class="x" aria-label="Close" onclick={closeBead}>✕</button>
      </div>
      <div class="bm-body" bind:this={body}><IssueDetail id={top} /></div>
    </div>
  </div>
{/if}

<style>
  .bm-back {
    position: fixed;
    inset: 0;
    z-index: 55;
    background: rgb(0 0 0 / 0.55);
    display: flex;
    justify-content: center;
    align-items: flex-start;
    padding: var(--space-5);
  }
  .bm {
    width: min(1120px, 100%);
    max-height: 100%;
    display: flex;
    flex-direction: column;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-pop);
    overflow: hidden;
  }
  .bm-bar {
    flex: none;
    display: flex;
    align-items: center;
    gap: var(--space-2);
    height: 40px;
    padding: 0 var(--space-3);
    border-bottom: 1px solid var(--border);
    background: var(--bg-raised);
    font-size: var(--text-sm);
  }
  .sp {
    flex: 1;
  }
  .bm-body {
    flex: 1;
    min-height: 0;
    overflow: auto;
    padding: var(--space-5);
  }
  .tb {
    display: inline-flex;
    align-items: center;
    height: 28px;
    padding: 0 var(--space-3);
    border: 0;
    border-radius: var(--radius-md);
    background: none;
    color: var(--text-muted);
    font-size: var(--text-sm);
    text-decoration: none;
    cursor: pointer;
  }
  .tb:hover {
    background: var(--bg-hover);
  }
  .x {
    width: 28px;
    height: 28px;
    border: 0;
    background: none;
    border-radius: var(--radius-sm);
    color: var(--text-muted);
    font-size: 16px;
    cursor: pointer;
  }
  .x:hover {
    background: var(--bg-hover);
  }
</style>
