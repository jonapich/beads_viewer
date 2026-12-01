<script lang="ts">
  import { onMount, tick, untrack } from "svelte";
  import FilterChips from "../components/issues/FilterChips.svelte";
  import PeekDrawer from "../components/issues/PeekDrawer.svelte";
  import RowActionsPopover from "../components/issues/RowActionsPopover.svelte";
  import FlatRowView from "../components/issues/FlatRow.svelte";
  import ListEmpty from "../components/issues/ListEmpty.svelte";
  import ListSkeleton from "../components/issues/ListSkeleton.svelte";
  import ListSummary from "../components/issues/ListSummary.svelte";
  import CycleRowView from "../components/issues/CycleRow.svelte";
  import Toolbar from "../components/issues/Toolbar.svelte";
  import TreeRowView from "../components/issues/TreeRow.svelte";
  import VirtualList from "../components/VirtualList.svelte";
  import { postAnswer, postApproval, postApproveAll, postDefer, postSignoff, postUndefer, putPriority, setCloseCandidate } from "../lib/api/client";
  import { IssueActions } from "../lib/issues/actions.svelte";
  import { isDefaultFilters, passesFilters } from "../lib/issues/filter";
  import { IssuesFeed } from "../lib/issues/feed.svelte";
  import { reloadNotice } from "../lib/issues/reload-notice";
  import { IssueListState } from "../lib/issues/list-state.svelte";
  import { buildIndex } from "../lib/issues/model";
  import { loadPrefs, prefsKey, savePrefs, serializePrefs, type Prefs } from "../lib/issues/persist";
  import { isNarrow, rowHeight } from "../lib/issues/rows";
  import type { PeekSection } from "../lib/issues/peek";
  import { SearchRunner } from "../lib/issues/search.svelte";
  import { comparator, effectiveSort } from "../lib/issues/sort";
  import { summarize } from "../lib/issues/summary";
  import {
    findPath,
    flattenTree,
    idsWithKids,
    makeTreeOrder,
    subtreeInfo,
    type TreeRow,
  } from "../lib/issues/tree";
  import { fromQuery, onlyQueryDiffers, toQuery } from "../lib/issues/url";
  import { replaceQuery, route } from "../lib/router/router.svelte";
  import { toasts } from "../lib/toasts.svelte";

  /** A row of the list: a tree placement (or cycle marker) or a flat search/filter hit. */
  type Row = TreeRow | { kind: "flat"; key: string; id: string };

  /** How long the revealed row keeps its highlight (matches the .flash animation). */
  const FLASH_MS = 1300;

  const feed = new IssuesFeed();
  const list = new IssueListState();
  const runner = new SearchRunner((rank) => (list.rank = rank));

  let flashTimer: ReturnType<typeof setTimeout> | undefined;
  onMount(() => {
    const stopFeed = feed.start();
    return () => {
      stopFeed();
      runner.stop();
      clearTimeout(flashTimer);
    };
  });

  // Writes (the quick actions) need a tracker bv can write to: meta.capabilities.writes.
  const writes = $derived(feed.meta?.capabilities?.writes ?? false);
  const actions = new IssueActions({
    client: { postSignoff, postAnswer, postApproval, postApproveAll, postDefer, postUndefer, putPriority, setCloseCandidate },
    toasts,
    writable: () => writes,
    refresh: () => feed.refresh(),
    sticky: (id) => list.markSticky(id),
  });

  const index = $derived(feed.data ? buildIndex(feed.data) : null);
  // Relative ages are computed once per data refresh, not per row render.
  const now = $derived.by(() => {
    void feed.data;
    return Date.now();
  });

  // ---- hydrate once the first data and meta are in: URL, then remembered prefs, then defaults.
  let lastSaved = "";
  // The query string this view last wrote or adopted, so it can tell its own replaceQuery
  // echo from a navigation (the nav link, Back/Forward) that changed route.query.
  let lastWritten = "";
  const currentPrefs = (): Prefs => ({
    expanded: [...list.expanded],
    ...(list.sortPick ? { sort: list.sortPick } : {}),
  });

  const parseUrl = (p: URLSearchParams) => fromQuery(p);
  $effect(() => {
    const ix = index;
    const meta = feed.meta;
    if (list.hydrated || !ix || !meta) return;
    untrack(() => {
      lastWritten = route.query.toString();
      list.hydrate({
        tree: ix.tree,
        byId: ix.byId,
        url: parseUrl(route.query),
        prefs: loadPrefs(prefsKey(meta)),
      });
      lastSaved = serializePrefs(currentPrefs());
    });
  });

  // A same-route navigation (the nav link to a bare /issues, Back/Forward between /issues
  // entries) changes route.query without remounting the view: adopt it.
  $effect(() => {
    const qs = route.query.toString();
    if (!list.hydrated || route.path !== "/issues" || qs === lastWritten) return;
    untrack(() => {
      lastWritten = qs;
      list.applyUrl(parseUrl(route.query), loadPrefs(prefsKey(feed.meta))?.sort ?? null);
    });
  });

  // Reflect the view state in the URL (replace only: Back leaves /issues rather than undoing a
  // filter step). Only text typing is debounced; every other change is written at once, because
  // a pending write cannot be flushed on unmount (location has already moved on by then).
  $effect(() => {
    if (!list.hydrated) return;
    const params = toQuery({
      query: list.query,
      filters: list.filters,
      sortPick: list.sortPick,
      modePick: list.modePick,
      peek: list.peek,
    });
    const qs = params.toString();
    if (qs === untrack(() => lastWritten)) return;
    const write = () => {
      if (location.pathname !== "/issues") return;
      lastWritten = qs;
      replaceQuery(params);
    };
    if (untrack(() => onlyQueryDiffers(params, new URLSearchParams(lastWritten)))) {
      const t = setTimeout(write, 300);
      return () => clearTimeout(t);
    }
    write();
  });

  // Remember expansion and sort per tracker (filters are URL-only).
  $effect(() => {
    const meta = feed.meta;
    if (!list.hydrated || !meta) return;
    const s = serializePrefs(currentPrefs());
    if (s === lastSaved) return;
    lastSaved = s;
    savePrefs(prefsKey(meta), currentPrefs());
  });
  // ---- search: the debounced query goes to /api/v1/search; the previous ranking stays until the new one lands.
  $effect(() => {
    if (!list.hydrated) return;
    const q = list.query;
    untrack(() => runner.run(q));
  });

  // ---- derived chain: index -> matches -> rows
  const hasQuery = $derived(list.query.trim() !== "");
  const compare = $derived(comparator(effectiveSort(list.sortPick, list.mode, hasQuery), list.rank));
  const matches = $derived.by(() => {
    const out = new Set<string>();
    if (!index) return out;
    // A query with no ranking yet (first request in flight, too long, failed) matches nothing.
    if (hasQuery && list.rank === null) return out;
    for (const it of index.items) {
      if (passesFilters(it, list.filters, list.sticky, index.byId) && (!hasQuery || list.rank?.has(it.id))) out.add(it.id);
    }
    return out;
  });
  const order = $derived(index ? makeTreeOrder(index.tree, index.byId, compare) : null);
  const info = $derived(index ? subtreeInfo(index.tree.children, index.byId, matches) : null);

  const flat = $derived.by((): { rows: Row[]; truncated: boolean } => {
    if (!index || !order || !info || !list.hydrated) return { rows: [], truncated: false };
    if (list.mode === "tree") {
      return flattenTree({
        roots: index.tree.roots,
        children: index.tree.children,
        byId: index.byId,
        matches,
        isExpanded: (id) => list.isExpanded(id),
        compare,
        order,
        info,
      });
    }
    const rows = index.items
      .filter((i) => matches.has(i.id))
      .sort(compare)
      .map((i): Row => ({ kind: "flat", key: i.id, id: i.id }));
    return { rows, truncated: false };
  });

  const stats = $derived.by(() => {
    if (!index) return summarize([]);
    return summarize([...matches].flatMap((id) => index.byId.get(id) ?? []));
  });

  const staleNotice = $derived(reloadNotice(feed.meta));
  const ready = $derived(list.hydrated && index !== null);
  const showError = $derived(feed.error !== null && !(feed.data && feed.meta));
  const emptyKind = $derived(
    !index || index.items.length === 0 ? "empty" : hasQuery ? "query" : list.triggered ? "filters" : "active",
  );
  const canIncludeClosed = $derived(["active", "open", "ready"].includes(list.filters.state));

  // The list scroller's measured width: under the breakpoint rows turn into two lines.
  let listWidth = $state(0);
  const narrow = $derived(isNarrow(listWidth));

  // Set when the peeked issue turned out to be gone (404): shown above the list until dismissed.
  let missingNotice = $state<string | null>(null);

  function openPeek(id: string, section?: PeekSection): void {
    missingNotice = null;
    list.openPeek(id, section ?? null);
  }

  // ---- the row actions popover: one instance, here, because a row sits inside the virtual list's
  // transformed window, where position: fixed would be relative to the window and clipped.
  // `rowKey` is the opener row's own key (an issue under two parents has two rows): "" for the drawer.
  type Pop = { kind: "prio" | "menu"; id: string; anchor: DOMRect; el: HTMLElement; from: "row" | "drawer"; rowKey: string };
  let pop = $state.raw<Pop | null>(null);
  const popItem = $derived(pop && index ? index.byId.get(pop.id) : undefined);

  // The popover goes with its issue (it left the tracker) and with write access, except a flat
  // row's menu, which also holds "Show in tree" and so opens on a read-only tracker too.
  const popAllowed = $derived(writes || (pop?.kind === "menu" && pop.from === "row" && list.mode === "flat"));
  $effect(() => {
    if (pop && (!popItem || !popAllowed)) pop = null;
  });

  function togglePop(kind: Pop["kind"], id: string, el: HTMLElement, from: Pop["from"], rowKey = ""): void {
    // The same button again closes it.
    if (pop && pop.el === el) {
      pop = null;
      return;
    }
    pop = { kind, id, anchor: el.getBoundingClientRect(), el, from, rowKey };
  }
  /** Which of a row's buttons has its popover open, for aria-expanded. Matched by row, not issue id. */
  const rowPopKind = (key: string): "prio" | "menu" | null => (pop && pop.from === "row" && pop.rowKey === key ? pop.kind : null);

  // A live update can reorder or move rows while the popover is open, and its anchor is a rect
  // measured at opening: measure it again from the opener (it moves with its row), or close the
  // popover when the opener is gone (scrolled out of the window, collapsed away).
  $effect(() => {
    void flat.rows;
    const p = untrack(() => pop);
    if (!p || p.from !== "row") return;
    void tick().then(() => {
      if (pop !== p) return;
      if (!p.el.isConnected) {
        // Closing unmounts the popover: if it holds focus, park it on the list, not <body>.
        const held = !!document.getElementById("row-actions-pop")?.contains(document.activeElement);
        pop = null;
        if (held) {
          void tick().then(() =>
            document.querySelector<HTMLElement>('[role="region"][aria-label="Issues"]')?.focus({ preventScroll: true }),
          );
        }
        return;
      }
      const a = p.el.getBoundingClientRect();
      if (a.left !== p.anchor.left || a.top !== p.anchor.top || a.width !== p.anchor.width || a.height !== p.anchor.height) {
        pop = { ...p, anchor: a };
      }
    });
  });

  async function closePop(restoreFocus: boolean): Promise<void> {
    const p = pop;
    pop = null;
    if (!restoreFocus || !p) return;
    await tick();
    const target = p.el.isConnected
      ? p.el
      : document.querySelector<HTMLElement>(`[data-row][data-id="${CSS.escape(p.id)}"] [data-pop-anchor="${p.kind}"]`);
    target?.focus({ preventScroll: true });
  }

  /**
   * A write that reorders or re-renders the list moves the row's DOM node, which drops focus to
   * <body> for a keyboard user. Once it has landed, put focus back on the button the popover
   * was opened from, unless the user has moved it elsewhere meanwhile.
   */
  async function refocus(write: Promise<boolean>, p: Pop | null): Promise<void> {
    await write;
    await tick();
    if (!p || (document.activeElement && document.activeElement !== document.body)) return;
    const target = p.el.isConnected
      ? p.el
      : document.querySelector<HTMLElement>(
          p.from === "drawer"
            ? `aside.drawer [data-pop-anchor="${p.kind}"]`
            : `[data-row][data-id="${CSS.escape(p.id)}"] [data-pop-anchor="${p.kind}"]`,
        );
    target?.focus({ preventScroll: true });
  }

  /** Opens the drawer at a form (sign-off note, answer) and puts the cursor in it, even when it is already open there. */
  async function openAt(id: string, section: PeekSection): Promise<void> {
    missingNotice = null;
    list.openPeek(id, null);
    await tick();
    list.openPeek(id, section);
  }

  function peekMissing(id: string): void {
    missingNotice = `${id} is no longer in the tracker.`;
    list.closePeek();
  }

  type ListApi = {
    getScrollTop: () => number;
    setScrollTop: (px: number) => void;
    scrollToIndex: (i: number, align?: "center" | "nearest") => void;
  };
  let vl = $state<ListApi>();

  // A different list (mode, text or filters) starts at the top, except while revealing or going back.
  let keepScroll = false;
  $effect(() => {
    void list.mode;
    void list.query;
    void list.filters;
    untrack(() => {
      if (!keepScroll) vl?.setScrollTop(0);
    });
  });

  function flash(id: string): void {
    clearTimeout(flashTimer);
    list.flashId = id;
    flashTimer = setTimeout(() => (list.flashId = null), FLASH_MS);
  }

  /**
   * "Show in tree" and the breadcrumb segments: switch to the tree, open the
   * ancestors of the first placement, scroll it to the centre and flash it. The
   * path is looked up after the mode switch has settled, because the sort (and so the
   * display order) differs between flat-with-query and tree.
   */
  async function reveal(id: string): Promise<void> {
    if (!index) return;
    keepScroll = true;
    try {
      list.beginReveal(vl?.getScrollTop() ?? 0);
      await tick();
      const path = order && info ? findPath(order, info, id) : null;
      if (path) {
        list.expandPath(path);
        await tick();
      }
      const i = flat.rows.findIndex((r) => r.kind === "issue" && r.id === id);
      if (i >= 0) vl?.scrollToIndex(i, "center");
    } finally {
      keepScroll = false;
    }
    flash(id);
  }

  async function goBack(): Promise<void> {
    const top = list.back();
    if (top === null) return;
    keepScroll = true;
    try {
      await tick();
      vl?.setScrollTop(top);
    } finally {
      keepScroll = false;
    }
  }

  // One delegated click listener (VirtualList adds it natively): a row click opens the peek,
  // unless it landed on a button or link. The title button is the keyboard path.
  function onRowClick(e: MouseEvent): void {
    const target = e.target as Element | null;
    if (!target || target.closest("button, a")) return;
    const id = target.closest("[data-row]")?.getAttribute("data-id");
    if (id) openPeek(id);
  }

  const key = (r: Row) => r.key;
</script>

<section class="issues" aria-label="Issues">
  <h1 class="sr">Issues</h1>
  <div class="pane">
    {#if staleNotice}
      <p class="stale" role="status">{staleNotice}</p>
    {/if}
    {#if showError && feed.error}
      <div class="state" role="alert">
        <h3>Can't load issues</h3>
        <p>{feed.error.message}</p>
        <button type="button" class="btn" onclick={() => feed.reload()}>Retry</button>
      </div>
    {:else if !ready || !index}
      <ListSkeleton />
    {:else}
      {#if index.items.length > 0}
        <div class="bars">
          <Toolbar
            {list}
            onexpandall={() => list.expandAll(idsWithKids(index.tree))}
            oncollapseall={() => list.collapseAll(idsWithKids(index.tree))}
          />
          <FilterChips
            filters={list.filters}
            facets={index.facets}
            onchange={(f) => list.setFilters(f)}
            onclear={() => list.clearFilters()}
          />
          <ListSummary
            {stats}
            mode={list.mode}
            query={list.query}
            computing={feed.phase2Pending}
            openOnly={feed.meta?.loaded_open_only ?? false}
            searching={runner.pending}
            searchFailed={runner.error !== null}
            queryTooLong={runner.tooLong}
            canGoBack={list.backTo !== null && list.mode === "tree"}
            onback={() => void goBack()}
          />
        </div>
      {/if}
      {#if missingNotice}
        <p class="notice" role="status">
          {missingNotice}
          <button type="button" class="dismiss" onclick={() => (missingNotice = null)}>Dismiss</button>
        </p>
      {/if}
      {#if flat.rows.length === 0 && hasQuery && list.rank === null && runner.pending}
        <div class="body"><ListSkeleton /></div>
      {:else if flat.rows.length === 0}
        <div class="body">
          <ListEmpty
            kind={emptyKind}
            query={list.query}
            {canIncludeClosed}
            canClearFilters={!isDefaultFilters(list.filters)}
            onclearsearch={() => list.setQuery("")}
            onclearfilters={() => list.clearFilters()}
            onincludeclosed={() => list.setFilters({ ...list.filters, state: "all" })}
          />
        </div>
      {:else}
        {#if flat.truncated}
          <p class="notice">Too many rows to show expanded. Collapse some branches.</p>
        {/if}
        <div class="list">
          <VirtualList
            bind:this={vl}
            items={flat.rows}
            rowHeight={rowHeight(list.mode, narrow)}
            bind:width={listWidth}
            {key}
            row={renderRow}
            label="Issues"
            onclick={onRowClick}
          />
        </div>
      {/if}
    {/if}
  </div>
  {#if list.peek && ready && index}
    <PeekDrawer
      id={list.peek}
      item={index.byId.get(list.peek)}
      section={list.peekSection}
      {now}
      reloadKey={feed.data}
      onclose={() => list.closePeek()}
      onopen={(id) => openPeek(id)}
      onmissing={peekMissing}
      {actions}
      {writes}
      onpickpriority={(id, el) => togglePop("prio", id, el, "drawer")}
      prioOpen={pop?.from === "drawer" && pop.id === list.peek}
    />
  {/if}
  {#if pop && popItem && popAllowed}
    {#key `${pop.kind}:${pop.id}:${pop.from}`}
    <RowActionsPopover
      kind={pop.kind}
      item={popItem}
      anchor={pop.anchor}
      {writes}
      onreveal={pop.kind === "menu" && pop.from === "row" && list.mode === "flat"
        ? () => {
            const id = popItem.id;
            void closePop(false);
            void reveal(id);
          }
        : undefined}
      onclose={(restore) => void closePop(restore)}
      onpriority={(p) => {
        const id = popItem.id;
        const from = pop;
        void closePop(true);
        void refocus(actions.setPriority(id, p), from);
      }}
      oncandidate={(on) => {
        const id = popItem.id;
        const from = pop;
        void closePop(true);
        void refocus(actions.setCloseCandidate(id, on), from);
      }}
      onapprove={() => {
        const id = popItem.id;
        const from = pop;
        void closePop(true);
        void refocus(actions.approve(id), from);
      }}
      ondispute={() => {
        const id = popItem.id;
        void closePop(false);
        actions.openDispute(id);
        void openAt(id, "signoff");
      }}
      onanswer={() => {
        const id = popItem.id;
        void closePop(false);
        void openAt(id, "answer");
      }}
    />
    {/key}
  {/if}
</section>

{#snippet renderRow(r: Row)}
  {#if index}
    {@const item = index.byId.get(r.id)}
    {#if r.kind === "cycle"}
      <CycleRowView row={r} {item} {narrow} />
    {:else if item && r.kind === "flat"}
      <FlatRowView
        {item}
        {index}
        query={list.query}
        {now}
        selected={list.peek === r.id}
        {narrow}
        onpeek={openPeek}
        onreveal={(id) => void reveal(id)}
        {writes}
        busy={actions.isBusy(r.id)}
        onprio={(id, el) => togglePop("prio", id, el, "row", r.key)}
        onmenu={(id, el) => togglePop("menu", id, el, "row", r.key)}
        popKind={rowPopKind(r.key)}
      />
    {:else if item && r.kind === "issue"}
      <TreeRowView
        row={r}
        {item}
        {index}
        via={r.viaId ? index.byId.get(r.viaId) : undefined}
        {now}
        selected={list.peek === r.id}
        flash={list.flashId === r.id}
        {narrow}
        ontoggle={(id) => list.toggle(id)}
        onpeek={openPeek}
        {writes}
        busy={actions.isBusy(r.id)}
        onprio={(id, el) => togglePop("prio", id, el, "row", r.key)}
        onmenu={(id, el) => togglePop("menu", id, el, "row", r.key)}
        popKind={rowPopKind(r.key)}
      />
    {/if}
  {/if}
{/snippet}

<style>
  .issues {
    flex: 1;
    min-height: 0;
    display: flex;
  }
  .pane {
    flex: 1;
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  .bars {
    flex: none;
  }
  .body {
    flex: 1;
    min-height: 0;
    overflow: auto;
  }
  .list {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    border-top: 1px solid var(--border);
  }
  .state {
    padding: 40px 16px;
    text-align: center;
    color: var(--text-muted);
  }
  .state h3 {
    margin: 0 0 4px;
    font-size: var(--text-lg);
    color: var(--text);
  }
  .state p {
    margin: 4px 0 12px;
  }
  .btn {
    height: 28px;
    padding: 0 12px;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--bg-raised);
    font-size: var(--text-sm);
    cursor: pointer;
  }
  .btn:hover {
    background: var(--bg-hover);
  }
  .notice {
    margin: 0 0 var(--space-2);
    padding: var(--space-2) var(--space-3);
    border: 1px solid var(--warning);
    border-radius: var(--radius-md);
    background: var(--warning-subtle);
    color: var(--warning);
    font-size: var(--text-sm);
  }
  /* A failed reload: the list keeps showing the last good load. */
  .stale {
    flex: none;
    margin: 0 0 var(--space-3);
    padding: var(--space-2) var(--space-3);
    border: 1px solid var(--warning);
    border-radius: var(--radius-md);
    background: var(--bg-raised);
    color: var(--warning);
    font-size: var(--text-sm);
  }
  .dismiss {
    margin-left: var(--space-2);
    border: 0;
    background: none;
    color: inherit;
    text-decoration: underline;
    cursor: pointer;
    font: inherit;
  }
  .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
</style>