import { describe, expect, it } from "vitest";
import {
  defaultFilters,
  hasEpicAncestor,
  isDefaultFilters,
  isTriggered,
  nextModePick,
  passesFilters,
  resolveMode,
  stateMatches,
  type ListFilters,
  type Mode,
} from "./filter";
import { mkItem } from "./test-helpers";

describe("State filter", () => {
  it("Active is not closed, plus closed awaiting sign-off", () => {
    expect(stateMatches(mkItem("a"), "active")).toBe(true);
    expect(stateMatches(mkItem("a", { status: "in_progress" }), "active")).toBe(true);
    expect(stateMatches(mkItem("a", { status: "closed" }), "active")).toBe(false);
    expect(stateMatches(mkItem("a", { status: "closed", signoff: "none" }), "active")).toBe(false);
    expect(stateMatches(mkItem("a", { status: "closed", signoff: "approved" }), "active")).toBe(false);
    expect(stateMatches(mkItem("a", { status: "closed", signoff: "waived" }), "active")).toBe(false);
    expect(stateMatches(mkItem("a", { status: "closed", signoff: "pending" }), "active")).toBe(true);
    expect(stateMatches(mkItem("a", { status: "closed", signoff: "disputed" }), "active")).toBe(true);
  });

  it("Active drops a closed issue whose dispute a follow-up has taken over (handed_off)", () => {
    expect(stateMatches(mkItem("a", { status: "closed", signoff: "handed_off", signoff_resolved_by: "b" }), "active")).toBe(false);
    expect(stateMatches(mkItem("a", { status: "closed", signoff: "handed_off", signoff_resolved_by: "b" }), "closed")).toBe(true);
  });

  it("covers open, ready, closed and all", () => {
    const closed = mkItem("c", { status: "closed", signoff: "pending" });
    const open = mkItem("o");
    const blocked = mkItem("b", { ready: false, blocked: true });
    expect(stateMatches(closed, "open")).toBe(false);
    expect(stateMatches(open, "open")).toBe(true);
    expect(stateMatches(open, "ready")).toBe(true);
    expect(stateMatches(blocked, "ready")).toBe(false);
    expect(stateMatches(closed, "closed")).toBe(true);
    expect(stateMatches(open, "closed")).toBe(false);
    expect(stateMatches(closed, "all")).toBe(true);
  });
});

describe("passesFilters", () => {
  const f = (over: Partial<ListFilters>): ListFilters => ({ ...defaultFilters(), ...over });

  it("passes everything active by default", () => {
    expect(isDefaultFilters(defaultFilters())).toBe(true);
    expect(passesFilters(mkItem("a"), defaultFilters())).toBe(true);
  });

  it("is OR within a chip and AND across chips", () => {
    const item = mkItem("a", { priority: 1, issue_type: "bug", labels: ["x", "y"] });
    expect(passesFilters(item, f({ priority: [0, 1] }))).toBe(true);
    expect(passesFilters(item, f({ priority: [0, 2] }))).toBe(false);
    expect(passesFilters(item, f({ label: ["y", "z"] }))).toBe(true);
    expect(passesFilters(item, f({ label: ["z"] }))).toBe(false);
    expect(passesFilters(item, f({ type: ["bug"], label: ["x"] }))).toBe(true);
    expect(passesFilters(item, f({ type: ["bug"], label: ["z"] }))).toBe(false);
  });
});

describe("excluded values", () => {
  const f = (over: Partial<ListFilters>): ListFilters => ({ ...defaultFilters(), ...over });
  const item = mkItem("a", { priority: 1, issue_type: "bug", labels: ["x", "y"] });

  it("hides an issue whose priority, type or any label is excluded", () => {
    expect(passesFilters(item, f({ notPriority: [1] }))).toBe(false);
    expect(passesFilters(item, f({ notPriority: [0, 2] }))).toBe(true);
    expect(passesFilters(item, f({ notType: ["bug"] }))).toBe(false);
    expect(passesFilters(item, f({ notType: ["epic"] }))).toBe(true);
    expect(passesFilters(item, f({ notLabel: ["y"] }))).toBe(false);
    expect(passesFilters(item, f({ notLabel: ["z"] }))).toBe(true);
    expect(passesFilters(mkItem("b"), f({ notLabel: ["x"] }))).toBe(true);
  });

  it("exclude wins over include for the same value", () => {
    expect(passesFilters(item, f({ type: ["bug"], notType: ["bug"] }))).toBe(false);
    expect(passesFilters(item, f({ label: ["x"], notLabel: ["x"] }))).toBe(false);
    expect(passesFilters(item, f({ priority: [1], notPriority: [1] }))).toBe(false);
  });

  it("combines with includes of other values", () => {
    expect(passesFilters(item, f({ label: ["x"], notLabel: ["z"] }))).toBe(true);
    expect(passesFilters(item, f({ label: ["x"], notLabel: ["y"] }))).toBe(false);
  });

  it("makes the set non-default and triggers the flat list; an empty list is still default", () => {
    expect(isDefaultFilters(f({ notType: ["epic"] }))).toBe(false);
    expect(isTriggered("", f({ notLabel: ["x"] }))).toBe(true);
    expect(isDefaultFilters(f({ notType: [], notLabel: [], notPriority: [] }))).toBe(true);
  });
});

describe("Without epic", () => {
  const byIdOf = (...items: ReturnType<typeof mkItem>[]) => new Map(items.map((i) => [i.id, i]));
  const none: ListFilters = { ...defaultFilters(), noEpic: true };

  const epic = mkItem("e", { issue_type: "epic" });
  const child = mkItem("c", { parent_id: "e" });
  const grandchild = mkItem("g", { parent_id: "c" });
  const orphan = mkItem("o");
  const taskParent = mkItem("tp");
  const taskUnderTask = mkItem("tt", { parent_id: "tp" });
  const byId = byIdOf(epic, child, grandchild, orphan, taskParent, taskUnderTask);
  const shown = (i: ReturnType<typeof mkItem>) => passesFilters(i, none, undefined, byId);

  it("is off by default and does not make the default set non-default", () => {
    expect(isDefaultFilters(defaultFilters())).toBe(true);
    expect(isDefaultFilters(none)).toBe(false);
    expect(passesFilters(child, defaultFilters(), undefined, byId)).toBe(true);
  });

  it("hides a task directly under an epic", () => {
    expect(hasEpicAncestor(child, byId)).toBe(true);
    expect(shown(child)).toBe(false);
  });

  it("walks ancestors: a task under a task under an epic is in the epic", () => {
    expect(hasEpicAncestor(grandchild, byId)).toBe(true);
    expect(shown(grandchild)).toBe(false);
  });

  it("shows an orphan task, and a task whose ancestors are all non-epics", () => {
    expect(shown(orphan)).toBe(true);
    expect(shown(taskParent)).toBe(true);
    expect(shown(taskUnderTask)).toBe(true);
  });

  it("hides epics themselves, even a top-level one or one nested in another epic", () => {
    expect(shown(epic)).toBe(false);
    const outer = mkItem("outer", { issue_type: "epic" });
    const inner = mkItem("inner", { issue_type: "epic", parent_id: "outer" });
    expect(passesFilters(outer, none, undefined, byIdOf(outer, inner))).toBe(false);
    expect(passesFilters(inner, none, undefined, byIdOf(outer, inner))).toBe(false);
  });

  it("survives a parent cycle and an unresolved parent", () => {
    const a = mkItem("a", { parent_id: "b" });
    const b = mkItem("b", { parent_id: "a" });
    expect(hasEpicAncestor(a, byIdOf(a, b))).toBe(false);
    expect(hasEpicAncestor(mkItem("x", { parent_id: "missing" }), byId)).toBe(false);
  });

  it("combines with the State filter: Active still hides a closed issue", () => {
    const closedOrphan = mkItem("co", { status: "closed" });
    expect(passesFilters(closedOrphan, none, undefined, byId)).toBe(false);
    expect(passesFilters(closedOrphan, { ...none, state: "closed" }, undefined, byId)).toBe(true);
  });

  it("triggers the flat list like any other filter", () => {
    expect(isTriggered("", none)).toBe(true);
  });
});

describe("mode", () => {
  const filtered = { ...defaultFilters(), state: "closed" as const };

  it("is triggered by a query or any non-default filter", () => {
    expect(isTriggered("", defaultFilters())).toBe(false);
    expect(isTriggered("  ", defaultFilters())).toBe(false);
    expect(isTriggered("x", defaultFilters())).toBe(true);
    expect(isTriggered("", filtered)).toBe(true);
    expect(isTriggered("", { ...defaultFilters(), label: ["x"] })).toBe(true);
  });

  it("resolves to flat while triggered unless the user picked", () => {
    expect(resolveMode(null, false)).toBe("tree");
    expect(resolveMode(null, true)).toBe("flat");
    expect(resolveMode("tree", true)).toBe("tree");
    expect(resolveMode("flat", false)).toBe("flat");
  });

  it("nextModePick: auto flat, forced tree resets on clear, explicit flat survives", () => {
    let pick: Mode | null = null;
    // typing a query: automatic, nothing to remember
    expect(resolveMode(pick, true)).toBe("flat");
    // the user forces Tree while flat results show
    pick = nextModePick("tree", true);
    expect(pick).toBe("tree");
    expect(resolveMode(pick, true)).toBe("tree");
    // clearing the query drops the forced pick, so the next query goes flat again
    pick = nextModePick(pick, false);
    expect(pick).toBeNull();
    expect(resolveMode(pick, true)).toBe("flat");
    // an explicit Flat survives clearing
    pick = nextModePick("flat", true);
    pick = nextModePick(pick, false);
    expect(pick).toBe("flat");
    expect(resolveMode(pick, false)).toBe("flat");
    // picking Tree with nothing triggered is just the automatic mode
    expect(nextModePick("tree", false)).toBeNull();
  });
});

describe("sticky rows", () => {
  const approved = mkItem("a", { status: "closed", signoff: "approved" });
  it("keeps a just-written issue in Active, and only there", () => {
    const sticky = new Set(["a"]);
    expect(stateMatches(approved, "active")).toBe(false);
    expect(stateMatches(approved, "active", sticky)).toBe(true);
    expect(stateMatches(approved, "active", new Set(["other"]))).toBe(false);
    expect(stateMatches(approved, "open", sticky)).toBe(false);
    expect(stateMatches(approved, "closed", sticky)).toBe(true);
  });

  it("passesFilters honours it for the state only; the other facets still apply", () => {
    const sticky = new Set(["a"]);
    expect(passesFilters(approved, defaultFilters(), sticky)).toBe(true);
    expect(passesFilters(approved, { ...defaultFilters(), priority: [0] }, sticky)).toBe(false);
  });
});
