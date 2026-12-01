import { describe, expect, it } from "vitest";
import fixture from "../api/__fixtures__/issues-tree.json";
import type { IssuesResponse, ListItem } from "../api/types";
import { defaultFilters, passesFilters, type ListFilters } from "./filter";
import { buildIndex, type IssueIndex } from "./model";
import { comparator } from "./sort";
import { defaultExpanded, findPath, flattenTree, idsWithKids, makeTreeOrder, resolverIds, subtreeInfo, type TreeRow } from "./tree";
import { mkItem, mkResponse } from "./test-helpers";

const fx: IssuesResponse = fixture;
const compare = comparator("default");

function run(
  ix: IssueIndex,
  opts: { filters?: ListFilters; expanded?: ReadonlySet<string> | "all"; maxRows?: number; cmp?: typeof compare } = {},
) {
  const filters = opts.filters ?? defaultFilters();
  const matches = new Set(ix.items.filter((i) => passesFilters(i, filters)).map((i) => i.id));
  const expanded = opts.expanded ?? "all";
  return flattenTree({
    roots: ix.tree.roots,
    children: ix.tree.children,
    byId: ix.byId,
    matches,
    isExpanded: (id) => expanded === "all" || expanded.has(id),
    compare: opts.cmp ?? compare,
    maxRows: opts.maxRows,
  });
}

const shape = (rows: TreeRow[]) => rows.map((r) => (r.kind === "cycle" ? `~${r.id}` : r.id));

describe("flattenTree on the server fixture", () => {
  const ix = buildIndex(fx);

  it("walks the placement in display order, duplicating a blocked issue under each blocker", () => {
    const { rows, truncated } = run(ix);
    expect(truncated).toBe(false);
    expect(shape(rows)).toEqual([
      "fx-epic",
      "fx-a",
      "fx-b", // under fx-a (block)
      "fx-c",
      "fx-decide",
      "fx-done",
      "fx-epic2",
      "fx-x",
      "fx-b", // under fx-x (block)
      "fx-found",
      "fx-cy1",
      "fx-cy2",
      "~fx-cy1", // the cycle back-edge
      "fx-later",
    ]);
    const keys = rows.map((r) => r.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("records depth, edge kinds and the blocker", () => {
    const { rows } = run(ix);
    const bUnderA = rows[2] as Extract<TreeRow, { kind: "issue" }>;
    expect(bUnderA).toMatchObject({ id: "fx-b", depth: 2, edges: ["child", "block"], viaId: "fx-a" });
    expect(bUnderA.key).toMatch(/^fx-b~[0-9a-z]+\.[0-9a-z]+$/);
    expect((rows[0] as Extract<TreeRow, { kind: "issue" }>).key).toBe("fx-epic");
    const cycle = rows[12] as Extract<TreeRow, { kind: "cycle" }>;
    expect(cycle).toMatchObject({ kind: "cycle", depth: 2, edges: ["block", "block"] });
  });

  it("collapsed roots show their subtree count and no children", () => {
    const { rows } = run(ix, { expanded: new Set() });
    expect(shape(rows)).toEqual(["fx-epic", "fx-decide", "fx-done", "fx-epic2", "fx-found", "fx-cy1", "fx-later"]);
    const epic = rows[0] as Extract<TreeRow, { kind: "issue" }>;
    // fx-a, fx-b (under a), fx-c = 3 rows when fully expanded
    expect(epic).toMatchObject({ hasKids: true, expanded: false, descCount: 3, attention: "danger" });
    const cy1 = rows[5] as Extract<TreeRow, { kind: "issue" }>;
    expect(cy1).toMatchObject({ hasKids: true, descCount: 1 });
  });

  it("opens the default expansion (roots with children) one level", () => {
    const { rows } = run(ix, { expanded: defaultExpanded(ix.tree) });
    expect(shape(rows)).toEqual([
      "fx-epic",
      "fx-a",
      "fx-c",
      "fx-decide",
      "fx-done",
      "fx-epic2",
      "fx-x",
      "fx-found",
      "fx-cy1",
      "fx-cy2",
      "fx-later",
    ]);
    expect(idsWithKids(ix.tree)).toEqual(new Set(["fx-a", "fx-cy1", "fx-cy2", "fx-epic", "fx-epic2", "fx-x"]));
  });

  it("hides closed issues under Active unless they await sign-off", () => {
    const resp: IssuesResponse = { ...fx, items: fx.items.map((i) => (i.id === "fx-done" ? { ...i, signoff: "approved" } : i)) };
    const { rows } = run(buildIndex(resp));
    expect(shape(rows)).not.toContain("fx-done");
    expect(shape(run(ix).rows)).toContain("fx-done");
  });
});

describe("placement and context rows", () => {
  it("shows a closed epic with open children as a context row under Active", () => {
    const resp = mkResponse(
      [mkItem("e", { status: "closed", issue_type: "epic" }), mkItem("c", { parent_id: "e" }), mkItem("done", { status: "closed" })],
      ["e", "done"],
      { e: ["c"] },
    );
    const { rows } = run(buildIndex(resp));
    expect(shape(rows)).toEqual(["e", "c"]);
    expect(rows[0]).toMatchObject({ context: true, expanded: true });
    expect(rows[1]).toMatchObject({ context: false });
  });

  it("drops a branch with no match at all", () => {
    const resp = mkResponse([mkItem("e"), mkItem("c", { priority: 0 }), mkItem("d", { priority: 3 })], ["e"], { e: ["c", "d"] });
    const { rows } = run(buildIndex(resp), { filters: { ...defaultFilters(), priority: [0] } });
    expect(shape(rows)).toEqual(["e", "c"]);
    expect(rows[0]).toMatchObject({ context: true, descCount: 1 });
  });

  it("orders child edges before block edges, each by the comparator", () => {
    const resp = mkResponse(
      [mkItem("p"), mkItem("c1", { priority: 3 }), mkItem("c2", { priority: 1 }), mkItem("b1", { priority: 0 }), mkItem("b2", { priority: 2 })],
      ["p"],
      { p: [["b2", "block"], ["c1", "child"], ["b1", "block"], ["c2", "child"]] },
    );
    expect(shape(run(buildIndex(resp)).rows)).toEqual(["p", "c2", "c1", "b1", "b2"]);
  });

  it("lists an issue once per parent even when its edge repeats", () => {
    const resp = mkResponse([mkItem("p"), mkItem("c")], ["p"], { p: [["c", "child"], ["c", "block"]] });
    expect(shape(run(buildIndex(resp)).rows)).toEqual(["p", "c"]);
  });

  it("keeps a multi-blocker duplicate under each blocker, with the full subtree each time", () => {
    const resp = mkResponse(
      [mkItem("a"), mkItem("x"), mkItem("b", { blocked: true }), mkItem("leaf", { parent_id: "b" })],
      ["a", "x"],
      { a: [["b", "block"]], x: [["b", "block"]], b: ["leaf"] },
    );
    const { rows } = run(buildIndex(resp));
    expect(shape(rows)).toEqual(["a", "b", "leaf", "x", "b", "leaf"]);
    const bKeys = rows.filter((r) => r.kind === "issue" && r.id === "b").map((r) => r.key);
    expect(bKeys).toHaveLength(2);
    expect(new Set(bKeys).size).toBe(2);
    const leafKeys = rows.filter((r) => r.kind === "issue" && r.id === "leaf").map((r) => r.key);
    expect(new Set(leafKeys).size).toBe(2); // same id, same parent id, different path
    expect(new Set(rows.map((r) => r.key)).size).toBe(rows.length);
    expect((rows[0] as Extract<TreeRow, { kind: "issue" }>).descCount).toBe(2);
  });

  it("numbers the top-level groups: a root and everything under it share a group", () => {
    const resp = mkResponse(
      [mkItem("e1"), mkItem("a", { parent_id: "e1" }), mkItem("e2"), mkItem("b", { parent_id: "e2" }), mkItem("e3"), mkItem("x", { blocked: true })],
      ["e1", "e2", "e3"],
      { e1: ["a"], e2: ["b", ["x", "block"]], e3: [["x", "block"]], a: [["x", "block"]] },
    );
    const { rows } = run(buildIndex(resp));
    expect(rows.map((r) => `${r.kind === "cycle" ? "~" : ""}${r.id}:${r.group}`)).toEqual(["e1:0", "a:0", "x:0", "e2:1", "b:1", "x:1", "e3:2", "x:2"]);
  });

  it("does not count a root that is not shown, and keeps a collapsed root's group", () => {
    const resp = mkResponse([mkItem("p1", { priority: 0 }), mkItem("p2", { priority: 2 }), mkItem("p3", { priority: 0 })], ["p1", "p2", "p3"]);
    const hidden = run(buildIndex(resp), { filters: { ...defaultFilters(), priority: [0] } }).rows;
    expect(hidden.map((r) => [r.id, r.group])).toEqual([["p1", 0], ["p3", 1]]);
    const collapsed = run(buildIndex(resp), { expanded: new Set() }).rows;
    expect(collapsed.map((r) => r.group)).toEqual([0, 1, 2]);
  });

  it("gives a cycle row the group of its root", () => {
    const resp = mkResponse([mkItem("a0"), mkItem("p"), mkItem("q")], ["a0", "p"], { p: [["q", "block"]], q: [["p", "block"]] });
    const cy = run(buildIndex(resp)).rows.find((r) => r.kind === "cycle");
    expect(cy).toMatchObject({ id: "p", group: 1 });
  });
});

describe("handed-off sources under their follow-up", () => {
  const handed = (id: string, by: string, over: Partial<ListItem> = {}) =>
    mkItem(id, { status: "closed", signoff: "handed_off", signoff_resolved_by: by, ...over });

  it("nests a source from another epic dimmed under its follow-up, first among its kids", () => {
    // src lives in epic1; its follow-up fu is in epic2 and has a child of its own.
    const resp = mkResponse(
      [mkItem("epic1", { issue_type: "epic", status: "closed" }), handed("src", "fu", { parent_id: "epic1" }), mkItem("epic2", { issue_type: "epic" }), mkItem("fu", { parent_id: "epic2" }), mkItem("kid", { parent_id: "fu" })],
      ["epic1", "epic2"],
      { epic2: ["fu"], fu: [["src", "resolves"], "kid"] },
    );
    const { rows } = run(buildIndex(resp));
    // epic1 (closed) has nothing left to show: its only child moved.
    expect(shape(rows)).toEqual(["epic2", "fu", "src", "kid"]);
    const src = rows[2] as Extract<TreeRow, { kind: "issue" }>;
    expect(src).toMatchObject({ context: true, depth: 2, edges: ["child", "resolves"], viaId: "fu" });
    expect(rows[1]).toMatchObject({ context: false, hasKids: true });
  });

  it("shows the source undimmed when it matches itself", () => {
    const resp = mkResponse([mkItem("fu"), handed("src", "fu")], ["fu"], { fu: [["src", "resolves"]] });
    const { rows } = run(buildIndex(resp), { filters: { ...defaultFilters(), state: "closed" } });
    expect(shape(rows)).toEqual(["fu", "src"]);
    expect(rows[1]).toMatchObject({ context: false });
  });

  it("nests a chain A under B under C", () => {
    const resp = mkResponse([handed("a", "b"), handed("b", "c"), mkItem("c")], ["c"], { c: [["b", "resolves"]], b: [["a", "resolves"]] });
    const { rows } = run(buildIndex(resp));
    expect(shape(rows)).toEqual(["c", "b", "a"]);
    expect(rows.map((r) => (r.kind === "issue" ? [r.depth, r.context] : null))).toEqual([[0, false], [1, true], [2, true]]);
    expect(rows[0]).toMatchObject({ descCount: 2 });
  });

  it("shows the follow-up as a context row when only the source matches", () => {
    const resp = mkResponse([mkItem("fu", { priority: 3 }), handed("src", "fu")], ["fu"], { fu: [["src", "resolves"]] });
    const { rows } = run(buildIndex(resp), { filters: { ...defaultFilters(), state: "closed", priority: [2] } });
    expect(shape(rows)).toEqual(["fu", "src"]);
    expect(rows[0]).toMatchObject({ context: true });
    expect(rows[1]).toMatchObject({ context: false });
  });

  it("hides the pair when the follow-up is out and the source does not match either", () => {
    const resp = mkResponse([mkItem("fu", { priority: 3 }), handed("src", "fu")], ["fu"], { fu: [["src", "resolves"]] });
    expect(shape(run(buildIndex(resp), { filters: { ...defaultFilters(), priority: [0] } }).rows)).toEqual([]);
  });

  it("keeps a source whose follow-up is not in the list where the server put it", () => {
    // No resolves edge: the server left src under its parent because "ghost" is not listed.
    const resp = mkResponse([mkItem("e"), handed("src", "ghost", { parent_id: "e" })], ["e"], { e: ["src"] });
    expect(shape(run(buildIndex(resp), { filters: { ...defaultFilters(), state: "closed" } }).rows)).toEqual(["e", "src"]);
  });

  it("opens a nested follow-up by default so its disputed source is visible, not behind a collapsed caret", () => {
    // fu is not a root (it sits under an epic) and has only a "resolves" kid: a plain default left it collapsed.
    const resp = mkResponse(
      [mkItem("epic", { issue_type: "epic" }), mkItem("fu", { parent_id: "epic" }), handed("src", "fu"), mkItem("plain", { parent_id: "epic" }), mkItem("pk", { parent_id: "plain" })],
      ["epic"],
      { epic: ["fu", "plain"], fu: [["src", "resolves"]], plain: ["pk"] },
    );
    const ix = buildIndex(resp);
    const open = defaultExpanded(ix.tree);
    expect(open).toEqual(new Set(["epic", "fu"]));
    expect(resolverIds(ix.tree)).toEqual(new Set(["fu"]));
    const rows = run(ix, { expanded: open }).rows;
    expect(shape(rows)).toEqual(["epic", "fu", "src", "plain"]);
    expect(rows[1]).toMatchObject({ hasKids: true, expanded: true });
    expect(rows[3]).toMatchObject({ hasKids: true, expanded: false });
  });

  it("findPath reaches a dimmed source through its follow-up", () => {
    const resp = mkResponse([mkItem("fu"), handed("src", "fu")], ["fu"], { fu: [["src", "resolves"]] });
    const ix = buildIndex(resp);
    const matches = new Set(["fu"]);
    const order = makeTreeOrder(ix.tree, ix.byId, compare);
    expect(findPath(order, subtreeInfo(ix.tree.children, ix.byId, matches), "src")).toEqual(["fu"]);
  });
});

describe("cycle guard", () => {
  it("renders a 2-cycle once, then a cycle row", () => {
    const resp = mkResponse([mkItem("p"), mkItem("q")], ["p"], { p: [["q", "block"]], q: [["p", "block"]] });
    const { rows, truncated } = run(buildIndex(resp));
    expect(truncated).toBe(false);
    expect(shape(rows)).toEqual(["p", "q", "~p"]);
    expect(rows[1]).toMatchObject({ kind: "issue", expanded: true, descCount: 0 });
  });

  it("renders a self block as a cycle row", () => {
    const resp = mkResponse([mkItem("s")], ["s"], { s: [["s", "block"]] });
    const { rows } = run(buildIndex(resp));
    expect(shape(rows)).toEqual(["s", "~s"]);
    expect(rows[0]).toMatchObject({ hasKids: true });
  });

  it("terminates on a parent cycle", () => {
    const resp = mkResponse([mkItem("a", { parent_id: "b" }), mkItem("b", { parent_id: "a" })], ["a"], { a: ["b"], b: ["a"] });
    expect(shape(run(buildIndex(resp)).rows)).toEqual(["a", "b", "~a"]);
  });

  it("subtreeInfo is exact on a cycle where only one member matches", () => {
    const resp = mkResponse([mkItem("p"), mkItem("q", { priority: 0 })], ["p"], { p: [["q", "block"]], q: [["p", "block"]] });
    const ix = buildIndex(resp);
    const info = subtreeInfo(ix.tree.children, ix.byId, new Set(["q"]));
    expect(info("p").hasMatch).toBe(true);
    expect(info("q").hasMatch).toBe(true);
    expect(info("p").descCount).toBe(1);
  });
});

describe("attention", () => {
  it("flags a blocked descendant as danger and a decision as warning, danger winning", () => {
    const items = [
      mkItem("r1"),
      mkItem("blk", { blocked: true, ready: false }),
      mkItem("r2"),
      mkItem("ask", { labels: ["needs-decision"] }),
      mkItem("r3"),
      mkItem("both1", { blocked: true }),
      mkItem("both2", { labels: ["needs-design"] }),
    ];
    const resp = mkResponse(items, ["r1", "r2", "r3"], { r1: ["blk"], r2: ["ask"], r3: ["both1", "both2"] });
    const rows = run(buildIndex(resp), { expanded: new Set() }).rows as Array<Extract<TreeRow, { kind: "issue" }>>;
    expect(rows.map((r) => r.attention)).toEqual(["danger", "warning", "danger"]);
  });

  it("ignores the node's own flags", () => {
    const resp = mkResponse([mkItem("r", { blocked: true }), mkItem("c")], ["r"], { r: ["c"] });
    const rows = run(buildIndex(resp), { expanded: new Set() }).rows as Array<Extract<TreeRow, { kind: "issue" }>>;
    expect(rows[0]?.attention).toBeNull();
  });
});

describe("limits and caching", () => {
  it("truncates at maxRows", () => {
    const kids = Array.from({ length: 20 }, (_, i) => mkItem(`k${String(i).padStart(2, "0")}`));
    const resp = mkResponse([mkItem("p"), ...kids], ["p"], { p: kids.map((k) => k.id) });
    const { rows, truncated } = run(buildIndex(resp), { maxRows: 5 });
    expect(rows).toHaveLength(5);
    expect(truncated).toBe(true);
    expect(run(buildIndex(resp), { maxRows: 21 }).truncated).toBe(false);
  });

  it("guards a heavily duplicated DAG", () => {
    // 12 layers of two nodes, each feeding both nodes of the next layer: 2^12 paths.
    const items: ListItem[] = [];
    const children: Record<string, Array<[string, "block"]>> = {};
    const L = 12;
    for (let l = 0; l < L; l++) for (const s of ["a", "b"]) items.push(mkItem(`${s}${l}`));
    for (let l = 0; l < L - 1; l++) for (const s of ["a", "b"]) children[`${s}${l}`] = [[`a${l + 1}`, "block"], [`b${l + 1}`, "block"]];
    const resp = mkResponse(items, ["a0", "b0"], children);
    const { rows, truncated } = run(buildIndex(resp), { maxRows: 1000 });
    expect(truncated).toBe(true);
    expect(rows).toHaveLength(1000);
  });

  it("reuses a TreeOrder without changing the result", () => {
    const ix = buildIndex(fx);
    const order = makeTreeOrder(ix.tree, ix.byId, compare);
    expect(order.kids("fx-epic")).toBe(order.kids("fx-epic"));
    expect(order.roots()).toBe(order.roots());
    const matches = new Set(ix.items.map((i) => i.id));
    const info = subtreeInfo(ix.tree.children, ix.byId, matches);
    const base = { roots: ix.tree.roots, children: ix.tree.children, byId: ix.byId, matches, compare, order, info };
    const none = flattenTree({ ...base, isExpanded: () => false });
    const all = flattenTree({ ...base, isExpanded: () => true });
    expect(none.rows).toHaveLength(7);
    expect(all.rows).toHaveLength(14);
  });

  it("treats a prototype-named id as an ordinary leaf", () => {
    const resp = mkResponse([mkItem("constructor"), mkItem("toString")], ["constructor", "toString"]);
    expect(shape(run(buildIndex(resp)).rows)).toEqual(["constructor", "toString"]);
  });
});

describe("deep chains", () => {
  // Far past what a recursive walk survives (the JS stack gives out in the low
  // thousands of frames).
  const N = 20000;
  const ids = Array.from({ length: N }, (_, i) => `n${i}`);
  const chain = (kind: "child" | "block") => {
    const children: Record<string, Array<[string, "child" | "block"]>> = {};
    for (let i = 0; i < N - 1; i++) children[ids[i] as string] = [[ids[i + 1] as string, kind]];
    return mkResponse(
      ids.map((id) => mkItem(id)),
      ["n0"],
      children,
    );
  };

  /**
   * The time budget for walking a deep chain: a multiple of the time the same walk
   * takes on a flat list of N roots, measured in the same run. A fixed millisecond
   * budget flaked (1055 ms against 1000 on a throttled host, beads-c2o.66) because
   * the host's speed is not ours to fix; a slow host slows both measurements. What
   * the test guards is a walk that stops being linear in the depth (an O(depth^2)
   * path copy took many seconds, a hundred times the flat walk), so the ratio is
   * generous and a floor keeps a very fast flat walk from making it hair-trigger.
   */
  function chainBudgetMs(): number {
    const flat = buildIndex(mkResponse(ids.map((id) => mkItem(id)), ids));
    run(flat); // warm up the JIT, as the chain run below is
    const t0 = performance.now();
    run(flat);
    const flatMs = performance.now() - t0;
    return Math.max(300, 25 * flatMs);
  }

  for (const kind of ["child", "block"] as const) {
    it(`walks a ${N}-deep ${kind} chain quickly`, () => {
      const ix = buildIndex(chain(kind));
      const budget = chainBudgetMs();
      const t0 = performance.now();
      const { rows, truncated } = run(ix);
      const ms = performance.now() - t0;
      expect(truncated).toBe(false);
      expect(rows).toHaveLength(N);
      expect(rows.map((r) => r.id)).toEqual(ids);
      const last = rows[N - 1] as Extract<TreeRow, { kind: "issue" }>;
      expect(last).toMatchObject({ depth: N - 1, hasKids: false, descCount: 0 });
      expect(last.edges).toHaveLength(N - 1);
      expect(last.edges[0]).toBe(kind);
      expect(last.viaId).toBe(`n${N - 2}`);
      expect(rows[0]).toMatchObject({ depth: 0, descCount: N - 1 });
      expect(ms).toBeLessThan(budget);
    });

    it(`counts descendants and attention along a ${N}-deep ${kind} chain`, () => {
      const resp = chain(kind);
      const items = resp.items.map((i) => (i.id === `n${N - 1}` ? { ...i, blocked: true, ready: false } : i));
      const ix = buildIndex({ ...resp, items });
      const t0 = performance.now();
      const matches = new Set(ix.items.map((i) => i.id));
      const info = subtreeInfo(ix.tree.children, ix.byId, matches);
      expect(info("n0")).toEqual({ hasMatch: true, descCount: N - 1, attention: "danger" });
      expect(info(`n${N - 1}`)).toEqual({ hasMatch: true, descCount: 0, attention: null });
      expect(performance.now() - t0).toBeLessThan(1000);
    });

    it(`finds the path to the end of a ${N}-deep ${kind} chain`, () => {
      const ix = buildIndex(chain(kind));
      const matches = new Set(ix.items.map((i) => i.id));
      const order = makeTreeOrder(ix.tree, ix.byId, compare);
      const info = subtreeInfo(ix.tree.children, ix.byId, matches);
      const t0 = performance.now();
      expect(findPath(order, info, `n${N - 1}`)).toEqual(ids.slice(0, N - 1));
      expect(performance.now() - t0).toBeLessThan(1000);
    });
  }

  it("keeps row keys short at any depth, unique, and the same across rebuilds (beads-c2o.49)", () => {
    const first = run(buildIndex(chain("child"))).rows;
    const again = run(buildIndex(chain("child"))).rows;
    const keys = first.map((r) => r.key);
    // `n19999` is the longest id; a key is the id plus a fixed-size hash, never the path.
    expect(Math.max(...keys.map((k) => k.length))).toBeLessThan(40);
    expect((first[N - 1] as TreeRow).key.length).toBeLessThan(40);
    expect(new Set(keys).size).toBe(N);
    expect(again.map((r) => r.key)).toEqual(keys);
  });

  it("keeps a placement's key when other branches collapse, expand or re-sort", () => {
    const resp = mkResponse(
      [mkItem("r"), mkItem("p"), mkItem("q"), mkItem("leaf", { parent_id: "p" })],
      ["r"],
      { r: ["p", "q"], p: ["leaf"] },
    );
    const keyOf = (rows: TreeRow[], id: string) => rows.find((r) => r.id === id)?.key;
    const all = run(buildIndex(resp)).rows;
    const qCollapsed = run(buildIndex(resp), { expanded: new Set(["r", "p"]) }).rows;
    const pCollapsed = run(buildIndex(resp), { expanded: new Set(["r"]) }).rows;
    const reversed = run(buildIndex(resp), { cmp: (a, b) => b.id.localeCompare(a.id) }).rows;
    for (const rows of [qCollapsed, pCollapsed, reversed]) {
      expect(keyOf(rows, "p")).toBe(keyOf(all, "p"));
      expect(keyOf(rows, "r")).toBe(keyOf(all, "r"));
    }
    expect(keyOf(qCollapsed, "leaf")).toBe(keyOf(all, "leaf"));
    expect(keyOf(reversed, "leaf")).toBe(keyOf(all, "leaf"));
  });

  it("still ends a deep chain that loops back on itself with a cycle row", () => {
    const resp = chain("block");
    const tree = resp.tree as NonNullable<typeof resp.tree>;
    tree.children[`n${N - 1}`] = [{ id: "n0", kind: "block" }];
    const { rows, truncated } = run(buildIndex(resp));
    expect(truncated).toBe(false);
    expect(rows).toHaveLength(N + 1);
    expect(rows[N]).toMatchObject({ kind: "cycle", id: "n0", depth: N });
  });

  it("truncates a deep chain at maxRows", () => {
    const { rows, truncated } = run(buildIndex(chain("child")), { maxRows: 5000 });
    expect(truncated).toBe(true);
    expect(rows).toHaveLength(5000);
  });
});

describe("findPath", () => {
  const setup = (resp: IssuesResponse, filters = defaultFilters()) => {
    const ix = buildIndex(resp);
    const matches = new Set(ix.items.filter((i) => passesFilters(i, filters)).map((i) => i.id));
    return { ix, order: makeTreeOrder(ix.tree, ix.byId, compare), info: subtreeInfo(ix.tree.children, ix.byId, matches) };
  };

  it("returns the ancestors of the first placement in display order", () => {
    const { order, info } = setup(fx);
    expect(findPath(order, info, "fx-epic")).toEqual([]);
    expect(findPath(order, info, "fx-a")).toEqual(["fx-epic"]);
    // fx-b sits under fx-a (inside fx-epic, which sorts first) and under fx-x
    expect(findPath(order, info, "fx-b")).toEqual(["fx-epic", "fx-a"]);
    expect(findPath(order, info, "fx-x")).toEqual(["fx-epic2"]);
    expect(findPath(order, info, "fx-cy2")).toEqual(["fx-cy1"]);
  });

  it("expanding the path makes the row render", () => {
    const { ix, order, info } = setup(fx);
    const path = new Set(findPath(order, info, "fx-b"));
    const matches = new Set(ix.items.map((i) => i.id));
    const { rows } = flattenTree({
      roots: ix.tree.roots,
      children: ix.tree.children,
      byId: ix.byId,
      matches,
      isExpanded: (id) => path.has(id),
      compare,
      order,
      info,
    });
    expect(shape(rows)).toContain("fx-b");
  });

  it("is null for an id that is not in the visible tree", () => {
    const { order, info } = setup(fx, { ...defaultFilters(), type: ["bug"] });
    expect(findPath(order, info, "fx-a")).toBeNull();
    expect(findPath(order, info, "nope")).toBeNull();
    expect(findPath(order, info, "fx-found")).toEqual([]);
  });

  it("terminates on cycles", () => {
    const resp = mkResponse([mkItem("p"), mkItem("q"), mkItem("r")], ["p"], { p: [["q", "block"]], q: [["p", "block"], ["r", "child"]] });
    const { order, info } = setup(resp);
    expect(findPath(order, info, "r")).toEqual(["p", "q"]);
  });
});
