import type { ListItem } from "../api/types";
import { isDisputed } from "./model";

/**
 * "Open" is every bead that is not closed. "Active" is the default: Open, plus the closed beads
 * whose sign-off dispute is unresolved (disputed, handed_off), so they show under their follow-up.
 * Both also keep the sticky set.
 */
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
 * `sticky`: ids that stay in "Active" and "Open" although they no longer qualify (a quick action
 * just changed it), so the row does not vanish under the cursor. The list state
 * empties it whenever the filters or the query change.
 */
export function stateMatches(item: ListItem, s: StateFilter, sticky?: ReadonlySet<string>): boolean {
  switch (s) {
    case "active":
      // A closed bead stays while its dispute is unresolved, so it shows under its follow-up.
      return item.status !== "closed" || isDisputed(item) || !!sticky?.has(item.id);
    case "open":
      return item.status !== "closed" || !!sticky?.has(item.id);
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
 * rows only; below them only the State rule (stateMatches) applies (see listView in visible.ts).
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

/** True when a query or any non-default filter is set. */
export function isTriggered(query: string, f: ListFilters): boolean {
  return query.trim() !== "" || !isDefaultFilters(f);
}

