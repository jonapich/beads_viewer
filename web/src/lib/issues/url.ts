import { defaultFilters, isStateFilter, type ListFilters, type Mode } from "./filter";
import { isSortKey, type SortKey } from "./sort";

/** What the Issues view keeps in the query string (reload and Back from /issues/:id restore it). */
export interface UrlState {
  query: string;
  filters: ListFilters;
  sortPick: SortKey | null;
  modePick: Mode | null;
  peek: string | null;
}

/**
 * Facet values in the query string: an excluded value is written with a leading "-"
 * (`type=-epic`). An included value that itself starts with "-" or "\" gets a "\" in
 * front, so a label such as "-x" survives the round trip.
 */
function encodeFacet(v: string, excluded: boolean): string {
  if (excluded) return `-${v}`;
  return v.startsWith("-") || v.startsWith("\\") ? `\\${v}` : v;
}

/** Splits the raw values of one facet param into included and excluded lists (each de-duplicated). */
function decodeFacet(raw: readonly string[]): { inc: string[]; exc: string[] } {
  const inc = new Set<string>();
  const exc = new Set<string>();
  for (const r of raw) {
    if (r.startsWith("-")) {
      if (r.length > 1) exc.add(r.slice(1));
    } else if (r.startsWith("\\")) {
      if (r.length > 1) inc.add(r.slice(1));
    } else if (r !== "") inc.add(r);
  }
  return { inc: [...inc], exc: [...exc] };
}

/**
 * Serialises to the query string, omitting defaults. Repeated params rather
 * than comma lists, because labels may contain commas.
 */
export function toQuery(s: UrlState): URLSearchParams {
  const p = new URLSearchParams();
  const q = s.query.trim();
  if (q !== "") p.set("q", s.query);
  if (s.filters.state !== "active") p.set("state", s.filters.state);
  for (const n of [...s.filters.priority].sort((a, b) => a - b)) p.append("p", String(n));
  for (const n of [...(s.filters.notPriority ?? [])].sort((a, b) => a - b)) p.append("p", `-${n}`);
  for (const t of s.filters.type) p.append("type", encodeFacet(t, false));
  for (const t of s.filters.notType ?? []) p.append("type", encodeFacet(t, true));
  for (const l of s.filters.label) p.append("label", encodeFacet(l, false));
  for (const l of s.filters.notLabel ?? []) p.append("label", encodeFacet(l, true));
  if (s.filters.noEpic) p.set("epic", "none");
  if (s.sortPick !== null) p.set("sort", s.sortPick);
  if (s.modePick !== null) p.set("mode", s.modePick);
  if (s.peek) p.set("peek", s.peek);
  return p;
}

/** Parses the query string; unknown or invalid values are dropped silently. */
export function fromQuery(p: URLSearchParams): UrlState {
  const filters: ListFilters = defaultFilters();
  const state = p.get("state");
  if (isStateFilter(state)) filters.state = state;
  const prios = (re: RegExp, strip: boolean): number[] =>
    [
      ...new Set(
        p
          .getAll("p")
          .filter((v) => re.test(v))
          .map((v) => Number(strip ? v.slice(1) : v)),
      ),
    ].sort((a, b) => a - b);
  filters.priority = prios(/^[0-4]$/, false);
  const notPriority = prios(/^-[0-4]$/, true);
  if (notPriority.length > 0) filters.notPriority = notPriority;
  const types = decodeFacet(p.getAll("type"));
  filters.type = types.inc;
  if (types.exc.length > 0) filters.notType = types.exc;
  const labels = decodeFacet(p.getAll("label"));
  filters.label = labels.inc;
  if (labels.exc.length > 0) filters.notLabel = labels.exc;

  if (p.get("epic") === "none") filters.noEpic = true;

  const sort = p.get("sort");
  const mode = p.get("mode");
  return {
    query: p.get("q") ?? "",
    filters,
    sortPick: isSortKey(sort) ? sort : null,
    modePick: mode === "tree" || mode === "flat" ? mode : null,
    peek: p.get("peek") || null,
  };
}

/**
 * True when the two query strings differ in the text query `q` only. The view
 * debounces the write-back of text typing and writes every other change at once.
 */
export function onlyQueryDiffers(a: URLSearchParams, b: URLSearchParams): boolean {
  const strip = (p: URLSearchParams): string => {
    const c = new URLSearchParams(p);
    c.delete("q");
    return c.toString();
  };
  return strip(a) === strip(b);
}
