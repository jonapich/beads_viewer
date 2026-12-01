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
  /**
   * "Without epic". Shows only non-epic issues that have no epic among their ancestors.
   * Absent (never `false`) when off, so a default filter set stays the four plain facets.
   */
  noEpic?: boolean;
}

export type Mode = "tree" | "flat";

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
    !f.notLabel?.length &&
    !f.noEpic
  );
}

/**
 * True when the issue sits under an epic: some ancestor (parent, grandparent, ...)
 * has issue_type "epic". `parent_id` names the first parent-child target that is in
 * the list, so an unresolved parent ends the walk. A cycle ends it too.
 */
export function hasEpicAncestor(item: ListItem, byId: ReadonlyMap<string, ListItem>): boolean {
  const seen = new Set<string>([item.id]);
  let pid = item.parent_id;
  while (pid && !seen.has(pid)) {
    seen.add(pid);
    const parent = byId.get(pid);
    if (!parent) return false;
    if (parent.issue_type === "epic") return true;
    pid = parent.parent_id;
  }
  return false;
}

/** The "Without epic" test: not an epic itself and not under one. */
export function isOutsideEpics(item: ListItem, byId: ReadonlyMap<string, ListItem>): boolean {
  return item.issue_type !== "epic" && !hasEpicAncestor(item, byId);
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
 * An excluded value hides the issue whatever the includes say. `byId` is needed by "Without epic"
 * for the ancestor walk; without it the walk sees no parents.
 */
export function passesFilters(
  item: ListItem,
  f: ListFilters,
  sticky?: ReadonlySet<string>,
  byId: ReadonlyMap<string, ListItem> = new Map(),
): boolean {
  if (!stateMatches(item, f.state, sticky)) return false;
  if (f.noEpic && !isOutsideEpics(item, byId)) return false;
  if (f.priority.length > 0 && !f.priority.includes(item.priority)) return false;
  if (f.type.length > 0 && !f.type.includes(item.issue_type)) return false;
  if (f.label.length > 0 && !item.labels.some((l) => f.label.includes(l))) return false;
  if (f.notPriority?.includes(item.priority)) return false;
  if (f.notType?.includes(item.issue_type)) return false;
  if (f.notLabel && item.labels.some((l) => f.notLabel?.includes(l))) return false;
  return true;
}

/** True when a query or any non-default filter is set: the list then shows flat results. */
export function isTriggered(query: string, f: ListFilters): boolean {
  return query.trim() !== "" || !isDefaultFilters(f);
}

/** The mode in effect: the explicit pick, else flat while triggered, else tree. */
export function resolveMode(pick: Mode | null, triggered: boolean): Mode {
  return pick ?? (triggered ? "flat" : "tree");
}

/**
 * Keeps the explicit Tree/Flat pick in step with the trigger. A forced "tree"
 * only means something while a query or filter would otherwise switch to flat,
 * so it resets when the trigger clears. An explicit "flat" survives clearing.
 */
export function nextModePick(pick: Mode | null, triggered: boolean): Mode | null {
  return !triggered && pick === "tree" ? null : pick;
}
