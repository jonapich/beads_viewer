<script lang="ts">
  import { onMount } from "svelte";
  import BeadCard from "./components/detail/BeadCard.svelte";
  import BeadModal from "./components/detail/BeadModal.svelte";
  import GlossaryCard from "./components/detail/GlossaryCard.svelte";
  import Lightbox from "./components/files/Lightbox.svelte";
  import Header from "./components/Header.svelte";
  import Nav from "./components/Nav.svelte";
  import SignedOut from "./components/SignedOut.svelte";
  import Toasts from "./components/Toasts.svelte";
  import { startBeadRefs } from "./lib/beadrefs.svelte";
  import { startNavCounts } from "./lib/desk/nav-counts.svelte";
  import { startFileStats } from "./lib/files.svelte";
  import { startGlossary } from "./lib/glossary.svelte";
  import { refreshHealth } from "./lib/health";
  import { startLive } from "./lib/live.svelte";
  import { route, startRouter } from "./lib/router/router.svelte";
  import { session } from "./lib/session.svelte";
  import { routes } from "./routes";

  onMount(() => {
    const stopRouter = startRouter(routes);
    const stopLive = startLive();
    const stopNavCounts = startNavCounts();
    const stopFileStats = startFileStats();
    const stopGlossary = startGlossary();
    const stopBeadRefs = startBeadRefs();
    // A restarted server means a new token, so re-check when the tab returns.
    const onVisible = () => {
      if (document.visibilityState === "visible") void refreshHealth();
    };
    document.addEventListener("visibilitychange", onVisible);
    void refreshHealth();
    return () => {
      stopRouter();
      stopNavCounts();
      stopFileStats();
      stopGlossary();
      stopBeadRefs();
      stopLive();
      document.removeEventListener("visibilitychange", onVisible);
    };
  });
</script>

{#if session.status === "signed-out"}
  <SignedOut />
{:else}
  <div class="shell">
    <Header />
    <div class="body">
      <Nav />
      <main class:fill={route.def?.fill}>
        {#if session.status === "offline"}
          <div class="banner" role="alert">
            <span>Can't reach bv serve. It may have stopped.</span>
            <button type="button" onclick={() => void refreshHealth()}>Retry</button>
          </div>
        {/if}
        {#if route.def}
          {@const View = route.def.component}
          <View {...route.def.props} />
        {/if}
      </main>
    </div>
  </div>
{/if}
<BeadModal />
<Toasts />
<Lightbox />
<GlossaryCard />
<!-- After the glossary card: an id inside a definition opens its card above the definition (same z-index, DOM order decides). -->
<BeadCard />

<style>
  .shell {
    display: flex;
    flex-direction: column;
    height: 100%;
  }
  .body {
    display: flex;
    flex: 1;
    min-height: 0;
  }
  main {
    flex: 1;
    min-width: 0;
    overflow: auto;
    padding: var(--space-5);
  }
  /* A view that scrolls inside itself (a virtualised list): main stops scrolling and the
     view's root grows to fill it. */
  main.fill {
    overflow: hidden;
    display: flex;
    flex-direction: column;
  }
  /* Phones: the nav becomes a strip above the content and the content padding shrinks, so a
     list gets nearly the full width (the narrow row layout needs it). */
  @media (max-width: 639px) {
    .body {
      flex-direction: column;
    }
    main {
      padding: var(--space-3);
    }
  }
  .banner {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    margin-bottom: var(--space-4);
    padding: var(--space-2) var(--space-3);
    border: 1px solid var(--danger);
    border-radius: var(--radius-md);
    color: var(--danger);
    background: var(--bg-raised);
  }
  .banner button {
    padding: var(--space-1) var(--space-3);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
    cursor: pointer;
  }
  .banner button:hover {
    background: var(--bg-hover);
  }
</style>