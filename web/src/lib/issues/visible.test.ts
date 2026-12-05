import { describe, expect, it } from "vitest";
import type { ListItem } from "../api/types";
import { defaultFilters, type ListFilters } from "./filter";
import { buildIndex } from "./model";
import { comparator } from "./sort";
import { flattenTree, makeTreeOrder, sortedRoots, subtreeInfo, type TreeRow } from "./tree";
import { mkItem, mkResponse } from "./test-helpers";
import { listView } from "./visible";

type Kids = Record<string, Array<string | [string, "child" | "block" | "resolves"]>>;

/** The view of a small tracker, plus the rows the list would render with everything expanded. */
function build(items: ListItem[], roots: string[], children: Kids = {}) {
  const ix = buildIndex(mkResponse(items, roots, children));
  const run = (f: ListFilters = defaultFilters(), hits: ReadonlyMap<string, number> | null = null, sticky?: ReadonlySet<string>, expanded: ReadonlySet<string> | "all" = "all") => {
    const view = listView(ix.tree, ix.byId, f, sticky, hits);
    const cmp = comparator(hits ? "relevance" : "default", view.rank ?? hits);
    const rows = flattenTree({
      roots: sortedRoots([...view.roots], ix.byId, cmp),
      children: ix.tree.children,
      byId: ix.byId,
      isExpanded: (id) => view.open.has(id) || expanded === "all" || expanded.has(id),
      compare: cmp,
      order: makeTreeOrder(ix.tree.children, ix.byId, cmp, view.keep),
      info: subtreeInfo(ix.tree.children, ix.byId, view.keep),
    }).rows;
    return { view, rows, ids: rows.map((r: TreeRow) => (r.kind === "cycle" ? `~${r.id}` : r.id)), counted: view.counted.map((i) => i.id).sort() };
  };
  return { ix, run };
}

const withState = (state: ListFilters["state"]): ListFilters => ({ ...defaultFilters(), state });

describe("the top-level rows", () => {
  const { run } = build(
    [
      mkItem("epic", { issue_type: "epic" }),
      mkItem("feat", { issue_type: "feature" }),
      mkItem("task", { issue_type: "task", priority: 0 }),
      mkItem("child", { issue_type: "task", parent_id: "epic" }),
      mkItem("done", { status: "closed" }),
    ],
    ["epic", "feat", "task", "done"], // "child" is under the epic, so it is never a top-level row
    { epic: ["child"] },
  );
  const roots = (f: ListFilters, hits: ReadonlyMap<string, number> | null = null, sticky?: ReadonlySet<string>) => [...run(f, hits, sticky).view.roots];

  it("shows the top-level rows, epics included, under the default filters (closed ones aside)", () => {
    expect(roots(defaultFilters())).toEqual(["epic", "feat", "task"]);
  });

  it("an included type picks top-level rows of that type only, whatever sits below them", () => {
    expect(roots({ ...defaultFilters(), type: ["task"] })).toEqual(["task"]);
    expect(roots({ ...defaultFilters(), type: ["feature"] })).toEqual(["feat"]);
  });

  it("excluding the epic type leaves the top-level rows that are not epics", () => {
    expect(roots({ ...defaultFilters(), notType: ["epic"] })).toEqual(["feat", "task"]);
  });

  it("never lets a matching child pull its parent in without a search", () => {
    expect(roots({ ...defaultFilters(), type: ["task"], priority: [2] })).toEqual([]);
  });

  it("ignores ids that are not in the list, and keeps a sticky closed row under Active", () => {
    const ix = buildIndex(mkResponse([mkItem("task")], ["gone", "task"]));
    expect(listView(ix.tree, ix.byId, defaultFilters(), undefined, null).roots).toEqual(new Set(["task"]));
    expect(roots(defaultFilters(), null, new Set(["done"]))).toEqual(["epic", "feat", "task", "done"]);
  });

  it("with a search, a root needs a hit of its own or below it", () => {
    expect(roots(defaultFilters(), new Map([["feat", 0]]))).toEqual(["feat"]);
    expect(roots(defaultFilters(), new Map())).toEqual([]);
    // The child hit pulls the epic in.
    expect(roots(defaultFilters(), new Map([["feat", 0], ["child", 1]]))).toEqual(["epic", "feat"]);
  });
});

describe("State below the top level", () => {
  const items = [
    mkItem("f", { issue_type: "feature" }),
    mkItem("open", { parent_id: "f" }),
    mkItem("shut", { parent_id: "f", status: "closed", ready: false }),
    mkItem("blk", { parent_id: "f", ready: false, blocked: true }),
    mkItem("g", { parent_id: "shut" }),
  ];
  const { run } = build(items, ["f"], { f: ["open", "shut", "blk"], shut: ["g"] });

  it("Active and Open drop a closed child, with its whole subtree", () => {
    expect(run(withState("active")).ids).toEqual(["f", "blk", "open"]);
    expect(run(withState("open")).ids).toEqual(["f", "blk", "open"]);
    expect(run(withState("active")).counted).toEqual(["blk", "f", "open"]);
  });

  it("Ready and Closed apply to the children too, the parent leading", () => {
    expect(run(withState("ready")).ids).toEqual(["f", "open"]);
    // Closed: the open parent fails, so nothing shows although "shut" is closed.
    expect(run(withState("closed")).ids).toEqual([]);
    expect(run(withState("all")).ids).toEqual(["f", "blk", "open", "shut", "g"]);
  });

  it("the facets judge the top-level rows only", () => {
    const f = { ...defaultFilters(), type: ["feature"], priority: [2], notLabel: ["x"] };
    expect(run(f).ids).toEqual(["f", "blk", "open"]);
  });

  it("a sticky child stays under Active", () => {
    expect(run(withState("active"), null, new Set(["shut"])).ids).toEqual(["f", "blk", "open", "shut", "g"]);
  });

  it("a parent that fails the filter hides children that would pass", () => {
    const x = build([mkItem("e", { status: "closed", issue_type: "epic" }), mkItem("c", { parent_id: "e" })], ["e"], { e: ["c"] });
    expect(x.run(withState("active")).ids).toEqual([]);
    expect(x.run(withState("active")).counted).toEqual([]);
    expect(x.run(withState("all")).ids).toEqual(["e", "c"]);
  });

  it("a closed bead awaiting sign-off is not active, as a root or as a child", () => {
    for (const signoff of ["pending"] as const) {
      const x = build(
        [mkItem("p"), mkItem("kid", { parent_id: "p", status: "closed", signoff }), mkItem("top", { status: "closed", signoff })],
        ["p", "top"],
        { p: ["kid"] },
      );
      for (const s of ["active", "open"] as const) expect(x.run(withState(s)).ids).toEqual(["p"]);
      expect(x.run(withState("closed")).ids).toEqual(["top"]);
      expect(x.run(withState("all")).ids).toEqual(["p", "kid", "top"]);
    }
  });

  it("a closed bead with an unresolved dispute stays active under its follow-up; once approved it drops out", () => {
    for (const signoff of ["disputed", "handed_off"] as const) {
      const x = build(
        [mkItem("fu"), mkItem("shut", { status: "closed", signoff, signoff_resolved_by: "fu" })],
        ["fu"],
        { fu: [["shut", "resolves"]] },
      );
      expect(x.run(withState("active")).ids).toEqual(["fu", "shut"]);
      expect(x.run(withState("open")).ids).toEqual(["fu"]);
    }
    const done = build(
      [mkItem("fu"), mkItem("shut", { status: "closed", signoff: "approved", signoff_resolved_by: "fu" })],
      ["fu"],
      { fu: [["shut", "resolves"]] },
    );
    expect(done.run(withState("active")).ids).toEqual(["fu"]);
  });

  it("hasKids is false when every kid is hidden, and the (n) count and attention only see shown rows", () => {
    const x = build(
      [mkItem("p"), mkItem("shut", { parent_id: "p", status: "closed", labels: ["needs-decision"] }), mkItem("q"), mkItem("ok", { parent_id: "q" })],
      ["p", "q"],
      { p: ["shut"], q: ["ok"] },
    );
    const rows = x.run(withState("active"), null, undefined, new Set()).rows as Array<Extract<TreeRow, { kind: "issue" }>>;
    expect(rows[0]).toMatchObject({ id: "p", hasKids: false, descCount: 0, attention: null });
    expect(rows[1]).toMatchObject({ id: "q", hasKids: true, descCount: 1 });
    // The same bead is counted and flags attention once the State filter lets it through.
    const all = x.run(withState("all"), null, undefined, new Set()).rows as Array<Extract<TreeRow, { kind: "issue" }>>;
    expect(all[0]).toMatchObject({ id: "p", hasKids: true, descCount: 1, attention: "warning" });
  });

  it("counts a bead under two blockers once", () => {
    const x = build([mkItem("a"), mkItem("x"), mkItem("b", { blocked: true })], ["a", "x"], { a: [["b", "block"]], x: [["b", "block"]] });
    const r = x.run();
    expect(r.ids).toEqual(["a", "b", "x", "b"]);
    expect(r.counted).toEqual(["a", "b", "x"]);
  });

  it("terminates on a cycle", () => {
    const x = build([mkItem("p"), mkItem("q")], ["p"], { p: [["q", "block"]], q: [["p", "block"]] });
    expect(x.run().counted).toEqual(["p", "q"]);
    expect(x.run(defaultFilters(), new Map([["q", 0]])).counted).toEqual(["q"]);
  });
});

describe("search below the top level", () => {
  const items = [
    mkItem("epic", { issue_type: "epic" }),
    mkItem("hit", { parent_id: "epic" }),
    mkItem("other", { parent_id: "epic" }),
    mkItem("deep", { parent_id: "hit" }),
    mkItem("lone"),
    mkItem("shut", { status: "closed", issue_type: "epic" }),
    mkItem("under", { parent_id: "shut" }),
  ];
  const { run } = build(items, ["epic", "lone", "shut"], { epic: ["hit", "other"], hit: ["deep"], shut: ["under"] });

  it("a child hit pulls its ancestors in, opens them, and only the hit is counted", () => {
    const r = run(defaultFilters(), new Map([["hit", 0]]), undefined, new Set());
    expect(r.ids).toEqual(["epic", "hit"]);
    expect(r.counted).toEqual(["hit"]);
    expect(r.view.open).toEqual(new Set(["epic"]));
  });

  it("hides the non-hit kids of a hit and of a path row", () => {
    expect(run(defaultFilters(), new Map([["epic", 0]])).ids).toEqual(["epic"]);
    expect(run(defaultFilters(), new Map([["hit", 0], ["deep", 1]])).ids).toEqual(["epic", "hit", "deep"]);
  });

  it("a hit under a row that fails State stays hidden (the parent leads)", () => {
    expect(run(defaultFilters(), new Map([["under", 0]])).ids).toEqual([]);
    expect(run(withState("all"), new Map([["under", 0]])).ids).toEqual(["shut", "under"]);
  });

  it("a path root sorts by its best descendant hit", () => {
    const r = run(defaultFilters(), new Map([["lone", 0], ["deep", 1]]));
    expect(r.ids).toEqual(["lone", "epic", "hit", "deep"]);
    const swapped = run(defaultFilters(), new Map([["deep", 0], ["lone", 1]]));
    expect(swapped.ids).toEqual(["epic", "hit", "deep", "lone"]);
    expect(swapped.view.rank?.get("epic")).toBe(0);
  });

  it("a query whose ranking is empty shows nothing", () => {
    expect(run(defaultFilters(), new Map()).ids).toEqual([]);
  });
});
