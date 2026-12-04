import type { ListItem, ListTree } from "../api/types";
import { passesFilters, stateMatches, type ListFilters } from "./filter";
import { kidsOf } from "./tree";

/**
 * What the Issues list shows (beads-4qw). The rule, one pass, shared by the rows, the "(n)" counts and
 * the summary line:
 *
 * - A top-level row must pass every facet (`passesFilters`). Below it only the State filter applies
 *   (`stateMatches`): type, priority and label judge the top-level rows only (beads-om0).
 * - The parent leads: a row that fails its rule hides its whole subtree, children that would pass included.
 * - With a search, a hit at any depth shows under its ancestors, each of which must still pass its own rule.
 *   Rows that are neither a hit nor above one are hidden, so the result count matches what is shown.
 */
export interface ListView {
  /** Top-level rows to show, unsorted. */
  roots: ReadonlySet<string>;
  /** A row below a shown row is shown. Id-only: a node's subtree is the same in every placement. */
  keep: (id: string) => boolean;
  /** With a query: shown rows that have a shown kid; the list renders them open. Empty without a query. */
  open: ReadonlySet<string>;
  /** What the summary counts: each shown id once (with a query, the hits only), whatever is expanded. */
  counted: ListItem[];
  /** With a query: best hit rank in the row's shown subtree, itself included. null without a query. */
  rank: Map<string, number> | null;
}

/** Nothing shown: a query whose ranking has not landed yet (first request in flight, too long, failed). */
export const EMPTY_VIEW: ListView = { roots: new Set(), keep: () => false, open: new Set(), counted: [], rank: null };

/**
 * @param hits the search ranking (id -> position), or null for no search.
 * Cost O(V+E); the walks use explicit stacks, so a chain thousands deep does not overflow.
 */
export function listView(
  tree: Pick<ListTree, "roots" | "children">,
  byId: ReadonlyMap<string, ListItem>,
  f: ListFilters,
  sticky: ReadonlySet<string> | undefined,
  hits: ReadonlyMap<string, number> | null,
): ListView {
  const childOk = (id: string): boolean => {
    const item = byId.get(id);
    return !!item && stateMatches(item, f.state, sticky);
  };

  // ---- with a query: the best hit rank in each node's subtree, itself included.
  let rank: Map<string, number> | null = null;
  if (hits !== null) {
    const best = new Map<string, number>();
    rank = best;
    interface Frame {
      id: string;
      edges: readonly { id: string }[];
      next: number;
      best: number;
    }
    const done = new Set<string>();
    const active = new Set<string>();
    const open = (id: string): Frame => {
      active.add(id);
      return { id, edges: kidsOf(tree.children, id), next: 0, best: hits.get(id) ?? Infinity };
    };
    const visit = (start: string): void => {
      if (done.has(start)) return;
      const stack: Frame[] = [open(start)];
      while (stack.length > 0) {
        const fr = stack[stack.length - 1] as Frame;
        if (fr.next < fr.edges.length) {
          const kid = (fr.edges[fr.next++] as { id: string }).id;
          // An id in progress contributes nothing (a cycle), as in subtreeInfo.
          if (!byId.has(kid) || active.has(kid)) continue;
          if (done.has(kid)) {
            if (childOk(kid)) fr.best = Math.min(fr.best, best.get(kid) ?? Infinity);
          } else {
            stack.push(open(kid));
          }
          continue;
        }
        stack.pop();
        active.delete(fr.id);
        done.add(fr.id);
        if (fr.best !== Infinity) best.set(fr.id, fr.best);
        const parent = stack[stack.length - 1];
        if (parent && childOk(fr.id)) parent.best = Math.min(parent.best, fr.best);
      }
    };
    for (const id of byId.keys()) visit(id);
  }

  const keep = rank === null ? childOk : (id: string): boolean => childOk(id) && (rank as Map<string, number>).has(id);

  const roots = new Set<string>();
  for (const id of tree.roots) {
    const item = byId.get(id);
    if (item && passesFilters(item, f, sticky) && (rank === null || rank.has(id))) roots.add(id);
  }

  // ---- what is shown: each id once, from the shown roots through the shown kids.
  const open = new Set<string>();
  const counted: ListItem[] = [];
  const seen = new Set<string>();
  const stack: string[] = [];
  for (const r of roots) {
    if (seen.has(r)) continue;
    seen.add(r);
    stack.push(r);
  }
  while (stack.length > 0) {
    const id = stack.pop() as string;
    const item = byId.get(id) as ListItem;
    if (hits === null || hits.has(id)) counted.push(item);
    let hasKid = false;
    for (const e of kidsOf(tree.children, id)) {
      if (!byId.has(e.id) || !keep(e.id)) continue;
      hasKid = true;
      if (!seen.has(e.id)) {
        seen.add(e.id);
        stack.push(e.id);
      }
    }
    if (hasKid && hits !== null) open.add(id);
  }

  return { roots, keep, open, counted, rank };
}
