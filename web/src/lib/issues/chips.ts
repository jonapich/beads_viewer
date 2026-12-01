import { isDefaultFilters, type ListFilters, type StateFilter } from "./filter";

/** The chips on the filter bar. "Without epic" is a plain checkbox beside them, not a chip. */
export type FilterKey = "state" | "priority" | "type" | "label";

export const FILTER_KEYS: readonly FilterKey[] = ["state", "priority", "type", "label"];

export const FILTER_NAMES: Record<FilterKey, string> = {
  state: "State",
  priority: "Priority",
  type: "Type",
  label: "Label",
};

/** The facets whose values can be included or excluded. */
export type FacetKey = "priority" | "type" | "label";

/** A facet value is included, excluded, or untouched (Excel's quick filter). */
export type FacetMode = "off" | "include" | "exclude";

export const STATE_LABELS: Record<StateFilter, string> = {
  active: "Active",
  open: "Open",
  ready: "Ready",
  closed: "Closed",
  all: "All",
};

/** One run of a chip's value text; excluded values are drawn struck through. */
export interface ChipPart {
  /** What precedes the text: "" for the first, ", " between values, " " before a "+n". */
  sep: string;
  text: string;
  excluded: boolean;
}

/**
 * The value text of a chip in pieces: included values first, then excluded ones.
 * A label chip shows its first value and a "+n" for the rest.
 */
export function chipParts(key: FilterKey, f: ListFilters): ChipPart[] {
  let items: ChipPart[];
  switch (key) {
    case "state":
      return [{ sep: "", text: STATE_LABELS[f.state], excluded: false }];
    case "priority": {
      const inc = [...f.priority].sort((a, b) => a - b).map((p) => ({ sep: ", ", text: `P${p}`, excluded: false }));
      const exc = [...(f.notPriority ?? [])].sort((a, b) => a - b).map((p) => ({ sep: ", ", text: `P${p}`, excluded: true }));
      items = [...inc, ...exc];
      break;
    }
    case "type":
      items = [...f.type.map((t) => ({ sep: ", ", text: t, excluded: false })), ...(f.notType ?? []).map((t) => ({ sep: ", ", text: t, excluded: true }))];
      break;
    case "label":
      items = [...f.label.map((l) => ({ sep: ", ", text: l, excluded: false })), ...(f.notLabel ?? []).map((l) => ({ sep: ", ", text: l, excluded: true }))];
      break;
  }
  const [first, ...rest] = items;
  if (key === "label" && first && rest.length > 0) {
    return [{ ...first, sep: "" }, { sep: " ", text: `+${rest.length}`, excluded: false }];
  }
  return items.map((p, i) => (i > 0 ? p : { ...p, sep: "" }));
}

/**
 * What one chip shows: its name, its value (empty = default) and whether it is non-default.
 * An excluded value is written with a leading minus sign ("bug, −epic").
 */
export function chipText(key: FilterKey, f: ListFilters): { name: string; value: string; on: boolean } {
  const name = FILTER_NAMES[key];
  if (key === "state") return { name, value: STATE_LABELS[f.state], on: f.state !== "active" };
  const parts = chipParts(key, f);
  const value = parts.map((p) => `${p.sep}${p.excluded ? "\u2212" : ""}${p.text}`).join("");
  return { name, value, on: parts.length > 0 };
}

export function showClearFilters(f: ListFilters): boolean {
  return !isDefaultFilters(f);
}

export function toggleValue<T>(values: readonly T[], v: T): T[] {
  return values.includes(v) ? values.filter((x) => x !== v) : [...values, v];
}

/** Flips "Without epic"; off removes the key so a default filter set stays equal to defaultFilters(). */
export function toggleNoEpic(f: ListFilters): ListFilters {
  const { noEpic, ...rest } = f;
  return noEpic ? rest : { ...rest, noEpic: true };
}

const NOT_KEY = { priority: "notPriority", type: "notType", label: "notLabel" } as const;

/** The mode of one facet value; exclude wins when a stale URL lists it in both. */
export function facetMode(f: ListFilters, facet: FacetKey, value: string | number): FacetMode {
  if ((f[NOT_KEY[facet]] as readonly (string | number)[] | undefined)?.includes(value)) return "exclude";
  return (f[facet] as readonly (string | number)[]).includes(value) ? "include" : "off";
}

/**
 * Puts one facet value in `mode`, taking it out of the other list. An emptied exclude
 * list is removed (not left as `[]`), so a default filter set stays equal to defaultFilters().
 */
export function setFacetMode(f: ListFilters, facet: FacetKey, value: string | number, mode: FacetMode): ListFilters {
  const key = NOT_KEY[facet];
  const rest = (list: readonly (string | number)[] | undefined) => (list ?? []).filter((x) => x !== value);
  const inc = rest(f[facet] as (string | number)[]);
  const exc = rest(f[key] as (string | number)[] | undefined);
  if (mode === "include") inc.push(value);
  if (mode === "exclude") exc.push(value);
  if (facet === "priority") {
    inc.sort((a, b) => (a as number) - (b as number));
    exc.sort((a, b) => (a as number) - (b as number));
  }
  const { [key]: _drop, ...without } = f;
  const next = { ...without, [facet]: inc } as ListFilters;
  return exc.length > 0 ? ({ ...next, [key]: exc } as ListFilters) : next;
}

/** The next mode when the include checkbox is clicked: include <-> off. */
export function toggleInclude(f: ListFilters, facet: FacetKey, value: string | number): ListFilters {
  return setFacetMode(f, facet, value, facetMode(f, facet, value) === "include" ? "off" : "include");
}

/** The next mode when the exclude button is clicked: exclude <-> off. */
export function toggleExclude(f: ListFilters, facet: FacetKey, value: string | number): ListFilters {
  return setFacetMode(f, facet, value, facetMode(f, facet, value) === "exclude" ? "off" : "exclude");
}

export interface FacetOption {
  value: string;
  label: string;
  count: number;
  selected: boolean;
  excluded: boolean;
}

/**
 * The checkbox list for Type or Label: every facet value with its
 * count plus any selected or excluded value the data no longer has (a stale URL), filtered
 * by the popover's search box, most common first.
 */
export function facetOptions(
  counts: ReadonlyMap<string, number>,
  selected: readonly string[],
  search: string,
  excluded: readonly string[] = [],
): FacetOption[] {
  const values = new Set<string>([...counts.keys(), ...selected, ...excluded]);
  const q = search.trim().toLowerCase();
  const out: FacetOption[] = [];
  for (const value of values) {
    const label = value;
    if (q !== "" && !label.toLowerCase().includes(q)) continue;
    out.push({
      value,
      label,
      count: counts.get(value) ?? 0,
      selected: selected.includes(value) && !excluded.includes(value),
      excluded: excluded.includes(value),
    });
  }
  return out.sort((a, b) => b.count - a.count || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0));
}