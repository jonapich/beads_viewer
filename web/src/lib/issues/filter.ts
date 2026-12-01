import type { ListItem } from "../api/types";

/** "Active" is the default: not closed, plus closed issues still awaiting sign-off. */
export type StateFilter = "active" | "open" | "ready" | "closed" | "all";

export const STATE_FILTERS: readonly StateFilter[] = ["active", "open", "ready", "closed", "all"];

export interface ListFilters {
  state: StateFilter;
  /** 0..4; empty = any. */
  priority: number[];
  type: string[];
  label: string[];
  /**
   * Excluded facet values (Excel-style quick filter): an issue matching any of them is hidden.
   * Absent (never an empty array) when nothing is excluded, so a default filter set stays the
   * four plain facets. Exclude wins over include for the same value.
   */
  notPriority?: number[];
  notType?: string[];
  notLabel?: string[];
}

export function defaultFilters(): ListFilters {
  return { state: "active", priority: [], type: [], label: [] };
}

export function isDefaultFilters(f: ListFilters): boolean {
  return (
    f.state === "active" &&
    f.priority.length === 0 &&
    f.type.length === 0 &&
    f.label.length === 0 &&
    !f.notPriority?.length &&
    !f.notType?.length &&
    !f.notLabel?.length
  );
}

export function isStateFilter(v: unknown): v is StateFilter {
  return typeof v === "string" && (STATE_FILTERS as readonly string[]).includes(v);
}

/**
 * `sticky`: ids that stay in "Active" although they no longer qualify (a sign-off
 * just approved), so the row does not vanish under the cursor. The list state
 * empties it whenever the filters or the query change.
 */
export function stateMatches(item: ListItem, s: StateFilter, sticky?: ReadonlySet<string>): boolean {
  switch (s) {
    case "active":
      // "disputed" stays in: it still needs attention. "handed_off" (a dispute a follow-up bead
      // has taken over) is settled and drops out; the follow-up carries it.
      return item.status !== "closed" || item.signoff === "pending" || item.signoff === "disputed" || !!sticky?.has(item.id);
    case "open":
      return item.status !== "closed";
    case "ready":
      return item.ready;
    case "closed":
      return item.status === "closed";
    default:
      return true;
  }
}

/**
 * Facets AND across chips; within one chip the included values are OR (a label chip with two labels matches either).
 * An excluded value hides the issue whatever the includes say. The list applies this to its top-level
 * rows only; the children of an open row are shown whatever the filters say.
 */
export function passesFilters(item: ListItem, f: ListFilters, sticky?: ReadonlySet<string>): boolean {
  if (!stateMatches(item, f.state, sticky)) return false;
  if (f.priority.length > 0 && !f.priority.includes(item.priority)) return false;
  if (f.type.length > 0 && !f.type.includes(item.issue_type)) return false;
  if (f.label.length > 0 && !item.labels.some((l) => f.label.includes(l))) return false;
  if (f.notPriority?.includes(item.priority)) return false;
  if (f.notType?.includes(item.issue_type)) return false;
  if (f.notLabel && item.labels.some((l) => f.notLabel?.includes(l))) return false;
  return true;
}

/**
 * The top-level rows the list shows: the roots that pass the filters and, with a search, are among
 * its `hits` (pass null for no search). Only the roots are judged: the list shows everything under
 * an open row whatever the filters and the search say.
 */
export function matchingRoots(
  roots: readonly string[],
  byId: ReadonlyMap<string, ListItem>,
  f: ListFilters,
  sticky: ReadonlySet<string> | undefined,
  hits: { has(id: string): boolean } | null,
): Set<string> {
  const out = new Set<string>();
  for (const id of roots) {
    const item = byId.get(id);
    if (item && passesFilters(item, f, sticky) && (hits === null || hits.has(id))) out.add(id);
  }
  return out;
}

/** True when a query or any non-default filter is set. */
export function isTriggered(query: string, f: ListFilters): boolean {
  return query.trim() !== "" || !isDefaultFilters(f);
}

