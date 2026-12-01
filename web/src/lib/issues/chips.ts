import { isDefaultFilters, type ListFilters, type StateFilter } from "./filter";

export type FilterKey = "state" | "priority" | "type" | "label" | "epic";

export const FILTER_KEYS: readonly FilterKey[] = ["state", "priority", "type", "label", "epic"];

export const FILTER_NAMES: Record<FilterKey, string> = {
  state: "State",
  priority: "Priority",
  type: "Type",
  label: "Label",
  epic: "Epic",
};

export const STATE_LABELS: Record<StateFilter, string> = {
  active: "Active",
  open: "Open",
  ready: "Ready",
  closed: "Closed",
  all: "All",
};

/** What one chip shows: its name, its value (empty = default) and whether it is non-default. */
export function chipText(key: FilterKey, f: ListFilters): { name: string; value: string; on: boolean } {
  const name = FILTER_NAMES[key];
  switch (key) {
    case "state":
      return { name, value: STATE_LABELS[f.state], on: f.state !== "active" };
    case "priority": {
      const v = [...f.priority].sort((a, b) => a - b).map((p) => `P${p}`);
      return { name, value: v.join(", "), on: v.length > 0 };
    }
    case "type":
      return { name, value: f.type.join(", "), on: f.type.length > 0 };
    case "epic":
      return { name, value: f.noEpic ? "none" : "", on: !!f.noEpic };
    case "label": {
      const [first, ...rest] = f.label;
      return { name, value: first === undefined ? "" : rest.length > 0 ? `${first} +${rest.length}` : first, on: f.label.length > 0 };
    }
  }
}

export function showClearFilters(f: ListFilters): boolean {
  return !isDefaultFilters(f);
}

export function toggleValue<T>(values: readonly T[], v: T): T[] {
  return values.includes(v) ? values.filter((x) => x !== v) : [...values, v];
}

/** Flips "Epic: none"; off removes the key so a default filter set stays equal to defaultFilters(). */
export function toggleNoEpic(f: ListFilters): ListFilters {
  const { noEpic, ...rest } = f;
  return noEpic ? rest : { ...rest, noEpic: true };
}

export interface FacetOption {
  value: string;
  label: string;
  count: number;
  selected: boolean;
}

/**
 * The checkbox list for Type or Label: every facet value with its
 * count plus any selected value the data no longer has (a stale URL), filtered
 * by the popover's search box, most common first.
 */
export function facetOptions(counts: ReadonlyMap<string, number>, selected: readonly string[], search: string): FacetOption[] {
  const values = new Set<string>([...counts.keys(), ...selected]);
  const q = search.trim().toLowerCase();
  const out: FacetOption[] = [];
  for (const value of values) {
    const label = value;
    if (q !== "" && !label.toLowerCase().includes(q)) continue;
    out.push({ value, label, count: counts.get(value) ?? 0, selected: selected.includes(value) });
  }
  return out.sort((a, b) => b.count - a.count || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0));
}
