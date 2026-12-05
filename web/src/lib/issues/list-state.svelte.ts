import type { ListItem, ListTree } from "../api/types";
import { defaultFilters, isTriggered, type ListFilters } from "./filter";
import type { Prefs } from "./persist";
import type { PeekSection } from "./peek";
import type { SortKey } from "./sort";
import { resolverIds } from "./tree";
import type { UrlState } from "./url";

export interface HydrateArgs {
  tree: ListTree;
  byId: ReadonlyMap<string, ListItem>;
  /** The mount URL, parsed. */
  url: UrlState;
  /** What localStorage held for this tracker (expansion and sort), if anything. */
  prefs: Prefs | null;
}

/**
 * The Issues view's state, one instance per mount. Plain values are
 * $state.raw and replaced immutably; the API data itself lives in IssuesFeed.
 * The list is a tree only: the filters and the query pick its top-level rows, and
 * every row starts collapsed.
 */
export class IssueListState {
  /** The debounced search text; the input keeps its own draft. */
  query = $state("");
  filters = $state.raw<ListFilters>(defaultFilters());
  sortPick = $state<SortKey | null>(null);
  peek = $state<string | null>(null);
  /** The drawer block to scroll to when it opens from a row chip ("Sign off", "Answer"). Not in the URL. */
  peekSection = $state<PeekSection | null>(null);
  expanded = $state.raw<Set<string>>(new Set());
  /** Issues a write just changed: kept in "Active" and "Open" until the filters or the query change (see stateMatches). */
  sticky = $state.raw<ReadonlySet<string>>(new Set());
  /** Search hits in rank order (id -> position); null = no query. */
  rank = $state.raw<Map<string, number> | null>(null);
  /** Set once the URL and remembered prefs have been applied. */
  hydrated = $state(false);

  /** A query or a non-default filter is set. */
  triggered = $derived(isTriggered(this.query, this.filters));

  /**
   * First apply: the URL (filters, query, peek, sort), then remembered
   * prefs (sort and expansion only), then the defaults. Filters are URL-only,
   * so a bare /issues is the default tree.
   */
  hydrate(a: HydrateArgs): void {
    this.applyUrl(a.url, a.prefs?.sort ?? null);
    // Nothing is open by default except every follow-up with a disputed source, so the source is
    // never hidden behind a collapsed caret. Remembered expansion keeps that (a collapse of one
    // lasts for the visit).
    this.expanded = new Set([
      ...(a.prefs?.expanded ?? []).filter((id) => a.byId.has(id)),
      ...[...resolverIds(a.tree)].filter((id) => a.byId.has(id)),
    ]);
    this.hydrated = true;
  }

  /**
   * Adopts the query string after an in-route change (the nav link to a bare
   * /issues, Back/Forward between /issues entries). Replaces filters, query,
   * sort and peek; expansion is left alone. A bare URL gives
   * the defaults (and the remembered sort).
   */
  applyUrl(u: UrlState, rememberedSort: SortKey | null = null): void {
    this.filters = u.filters;
    this.query = u.query;
    this.sortPick = u.sortPick ?? rememberedSort;
    this.peek = u.peek;
    this.peekSection = null;
    this.sticky = new Set();
  }

  isExpanded(id: string): boolean {
    return this.expanded.has(id);
  }

  /** A write changed this issue: keep its row in the list under "Active". */
  markSticky(id: string): void {
    this.sticky = new Set(this.sticky).add(id);
  }

  setQuery(q: string): void {
    this.sticky = new Set();
    this.query = q;
  }

  setFilters(f: ListFilters): void {
    this.sticky = new Set();
    this.filters = f;
  }

  clearFilters(): void {
    this.setFilters(defaultFilters());
  }

  setSort(k: SortKey | null): void {
    this.sortPick = k;
  }

  /** Opens or closes one node. Expansion is per issue id, so a duplicate placement follows. */
  toggle(id: string): void {
    const next = new Set(this.expanded);
    if (!next.delete(id)) next.add(id);
    this.expanded = next;
  }

  /** `ids`: every node that has children. */
  expandAll(ids: ReadonlySet<string>): void {
    this.expanded = new Set(ids);
  }

  collapseAll(): void {
    this.expanded = new Set();
  }

  openPeek(id: string, section: PeekSection | null = null): void {
    this.peek = id;
    this.peekSection = section;
  }

  closePeek(): void {
    this.peek = null;
    this.peekSection = null;
  }
}
