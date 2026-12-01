import { describe, expect, it } from "vitest";
import { defaultFilters } from "./filter";
import { buildIndex } from "./model";
import { IssueListState, type HydrateArgs } from "./list-state.svelte";
import { parsePrefs } from "./persist";
import { fromQuery } from "./url";
import { mkItem, mkResponse } from "./test-helpers";

const ix = buildIndex(
  mkResponse([mkItem("e"), mkItem("a", { parent_id: "e" }), mkItem("b"), mkItem("c", { parent_id: "b" })], ["e", "b"], {
    e: ["a"],
    b: ["c"],
  }),
);

const args = (search: string, over: Partial<HydrateArgs> = {}): HydrateArgs => {
  return { tree: ix.tree, byId: ix.byId, url: fromQuery(new URLSearchParams(search)), prefs: null, ...over };
};

describe("IssueListState triggered", () => {
  it("is set by a query or a non-default filter and clears with them", () => {
    const s = new IssueListState();
    expect(s.triggered).toBe(false);
    s.setQuery("cart");
    expect(s.triggered).toBe(true);
    s.setQuery("");
    expect(s.triggered).toBe(false);
    s.setFilters({ ...defaultFilters(), state: "closed" });
    expect(s.triggered).toBe(true);
    s.clearFilters();
    expect(s.triggered).toBe(false);
  });
});

describe("IssueListState expansion", () => {
  it("toggles per id, immutably", () => {
    const s = new IssueListState();
    const before = s.expanded;
    s.toggle("e");
    expect(s.isExpanded("e")).toBe(true);
    expect(before.has("e")).toBe(false);
    s.toggle("e");
    expect(s.isExpanded("e")).toBe(false);
  });

  it("expands and collapses all", () => {
    const s = new IssueListState();
    s.expandAll(new Set(["e", "b"]));
    expect(s.isExpanded("b")).toBe(true);
    s.collapseAll();
    expect(s.isExpanded("b")).toBe(false);
    expect(s.isExpanded("e")).toBe(false);
  });

  it("keeps every row collapsed while a query or filter is set (no all-open view)", () => {
    const s = new IssueListState();
    s.setQuery("x");
    s.setFilters({ ...defaultFilters(), state: "all" });
    expect(s.isExpanded("e")).toBe(false);
    s.toggle("e");
    expect(s.isExpanded("e")).toBe(true);
    expect(s.expanded.has("e")).toBe(true);
  });
});

describe("IssueListState.hydrate", () => {
  it("starts collapsed, with the default filters", () => {
    const s = new IssueListState();
    s.hydrate(args(""));
    expect(s.hydrated).toBe(true);
    expect(s.expanded.size).toBe(0);
    expect(s.isExpanded("e")).toBe(false);
    expect(s.filters).toEqual(defaultFilters());
  });

  it("applies the URL over remembered prefs, and drops unknown expanded ids", () => {
    const s = new IssueListState();
    s.hydrate(
      args("state=closed&sort=updated&peek=a", { prefs: { expanded: ["e", "gone"], sort: "triage" } }),
    );
    expect(s.filters.state).toBe("closed");
    expect(s.sortPick).toBe("updated");
    expect(s.peek).toBe("a");
    expect([...s.expanded]).toEqual(["e"]);
  });

  it("opens a follow-up with a disputed source even when remembered expansion left it closed", () => {
    const fx = buildIndex(
      mkResponse(
        [mkItem("e"), mkItem("fu", { parent_id: "e" }), mkItem("src", { status: "closed", signoff: "handed_off", signoff_resolved_by: "fu" })],
        ["e"],
        { e: ["fu"], fu: [["src", "resolves"]] },
      ),
    );
    const s = new IssueListState();
    s.hydrate({ ...args(""), tree: fx.tree, byId: fx.byId, prefs: { expanded: ["e"], sort: "triage" } });
    expect(s.isExpanded("fu")).toBe(true);
    expect(s.isExpanded("e")).toBe(true);
    s.toggle("fu");
    expect(s.isExpanded("fu")).toBe(false);
    const d = new IssueListState();
    d.hydrate({ ...args(""), tree: fx.tree, byId: fx.byId });
    expect(d.isExpanded("fu")).toBe(true);
    // ...and nothing else is open: the epic above it stays collapsed by default.
    expect(d.isExpanded("e")).toBe(false);
  });

  it("falls back to the remembered sort", () => {
    const s = new IssueListState();
    s.hydrate(args("", { prefs: { expanded: [], sort: "triage" } }));
    expect(s.sortPick).toBe("triage");
    expect(s.expanded.size).toBe(0);
  });

  it("gives default filters on a bare URL even if storage holds some (filters are URL-only)", () => {
    const stored = { expanded: [], sort: "updated", filters: { state: "closed", type: ["bug"] } };
    const prefs = parsePrefs(JSON.stringify(stored));
    const s = new IssueListState();
    s.hydrate(args("", { prefs }));
    expect(s.filters).toEqual(defaultFilters());
  });

  it("opens an old link (mode=flat, epic=none) as the plain tree with those ignored", () => {
    const s = new IssueListState();
    s.hydrate(args("mode=flat&epic=none&state=all"));
    expect(s.filters).toEqual({ ...defaultFilters(), state: "all" });
    expect(s.expanded.size).toBe(0);
  });
});

describe("IssueListState.applyUrl", () => {
  const url = (search: string) => fromQuery(new URLSearchParams(search));

  it("adopts a bare URL: defaults back, expansion kept", () => {
    const s = new IssueListState();
    s.hydrate(args("state=closed&peek=a&sort=updated"));
    s.expandAll(new Set(["e"]));
    s.applyUrl(url(""));
    expect(s.filters).toEqual(defaultFilters());
    expect(s.peek).toBeNull();
    expect(s.sortPick).toBeNull();
    expect(s.query).toBe("");
    expect(s.expanded.has("e")).toBe(true);
  });

  it("adopts filters from another /issues entry and falls back to the remembered sort", () => {
    const s = new IssueListState();
    s.hydrate(args(""));
    s.applyUrl(url("state=all&type=bug"), "triage");
    expect(s.filters).toEqual({ ...defaultFilters(), state: "all", type: ["bug"] });
    expect(s.sortPick).toBe("triage");
    s.applyUrl(url("sort=updated"), "triage");
    expect(s.sortPick).toBe("updated");
  });
});

describe("IssueListState peek", () => {
  it("opens with an optional section and closes both", () => {
    const s = new IssueListState();
    s.openPeek("a", "signoff");
    expect(s.peek).toBe("a");
    expect(s.peekSection).toBe("signoff");
    s.openPeek("b");
    expect(s.peekSection).toBeNull();
    s.openPeek("c", "answer");
    s.closePeek();
    expect(s.peek).toBeNull();
    expect(s.peekSection).toBeNull();
  });

  it("applyUrl adopts the peek and forgets the section", () => {
    const s = new IssueListState();
    s.openPeek("a", "answer");
    s.applyUrl(fromQuery(new URLSearchParams("peek=z")));
    expect(s.peek).toBe("z");
    expect(s.peekSection).toBeNull();
  });
});

describe("IssueListState sticky rows", () => {
  it("keeps marked ids until the filters or the query change", () => {
    const s = new IssueListState();
    s.markSticky("a");
    s.markSticky("b");
    expect([...s.sticky].sort()).toEqual(["a", "b"]);
    s.setFilters({ ...defaultFilters(), state: "open" });
    expect(s.sticky.size).toBe(0);

    s.markSticky("a");
    s.setQuery("cart");
    expect(s.sticky.size).toBe(0);

    s.markSticky("a");
    s.clearFilters();
    expect(s.sticky.size).toBe(0);

    s.markSticky("a");
    s.applyUrl(fromQuery(new URLSearchParams("")));
    expect(s.sticky.size).toBe(0);
  });

  it("is replaced, never mutated in place", () => {
    const s = new IssueListState();
    const before = s.sticky;
    s.markSticky("a");
    expect(s.sticky).not.toBe(before);
    expect(before.size).toBe(0);
  });
});
