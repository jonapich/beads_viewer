import { describe, expect, it } from "vitest";
import { defaultFilters, isDefaultFilters, isTriggered, passesFilters, stateMatches, type ListFilters } from "./filter";
import { mkItem } from "./test-helpers";

describe("State filter", () => {
  it("Active is not closed, plus a closed issue whose dispute is unresolved", () => {
    expect(stateMatches(mkItem("a"), "active")).toBe(true);
    expect(stateMatches(mkItem("a", { status: "in_progress" }), "active")).toBe(true);
    expect(stateMatches(mkItem("a", { status: "closed" }), "active")).toBe(false);
    expect(stateMatches(mkItem("a", { status: "closed", signoff: "none" }), "active")).toBe(false);
    expect(stateMatches(mkItem("a", { status: "closed", signoff: "approved" }), "active")).toBe(false);
    expect(stateMatches(mkItem("a", { status: "closed", signoff: "waived" }), "active")).toBe(false);
    expect(stateMatches(mkItem("a", { status: "closed", signoff: "pending" }), "active")).toBe(false);
    expect(stateMatches(mkItem("a", { status: "closed", signoff: "disputed" }), "active")).toBe(true);
    expect(stateMatches(mkItem("a", { status: "closed", signoff: "pending" }), "open")).toBe(false);
    expect(stateMatches(mkItem("a", { status: "closed", signoff: "disputed" }), "open")).toBe(false);
    expect(stateMatches(mkItem("a", { status: "closed", signoff: "pending" }), "closed")).toBe(true);
    expect(stateMatches(mkItem("a", { status: "closed", signoff: "disputed" }), "all")).toBe(true);
  });

  it("Active keeps a closed issue whose dispute a follow-up has taken over (handed_off), until it is approved", () => {
    expect(stateMatches(mkItem("a", { status: "closed", signoff: "handed_off", signoff_resolved_by: "b" }), "active")).toBe(true);
    expect(stateMatches(mkItem("a", { status: "closed", signoff: "approved", signoff_resolved_by: "b" }), "active")).toBe(false);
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

  it("makes the set non-default and triggers the filters; an empty list is still default", () => {
    expect(isDefaultFilters(f({ notType: ["epic"] }))).toBe(false);
    expect(isTriggered("", f({ notLabel: ["x"] }))).toBe(true);
    expect(isDefaultFilters(f({ notType: [], notLabel: [], notPriority: [] }))).toBe(true);
  });
});

describe("triggered", () => {
  const filtered = { ...defaultFilters(), state: "closed" as const };

  it("is true for a query or any non-default filter", () => {
    expect(isTriggered("", defaultFilters())).toBe(false);
    expect(isTriggered("  ", defaultFilters())).toBe(false);
    expect(isTriggered("x", defaultFilters())).toBe(true);
    expect(isTriggered("", filtered)).toBe(true);
    expect(isTriggered("", { ...defaultFilters(), label: ["x"] })).toBe(true);
  });
});

describe("sticky rows", () => {
  const approved = mkItem("a", { status: "closed", signoff: "approved" });
  it("keeps a just-written issue in Active and Open, and in no other state", () => {
    const sticky = new Set(["a"]);
    expect(stateMatches(approved, "active")).toBe(false);
    expect(stateMatches(approved, "active", sticky)).toBe(true);
    expect(stateMatches(approved, "active", new Set(["other"]))).toBe(false);
    expect(stateMatches(approved, "open")).toBe(false);
    expect(stateMatches(approved, "open", sticky)).toBe(true);
    expect(stateMatches(approved, "open", new Set(["other"]))).toBe(false);
    expect(stateMatches(approved, "closed", sticky)).toBe(true);
  });

  it("passesFilters honours it for the state only; the other facets still apply", () => {
    const sticky = new Set(["a"]);
    expect(passesFilters(approved, defaultFilters(), sticky)).toBe(true);
    expect(passesFilters(approved, { ...defaultFilters(), priority: [0] }, sticky)).toBe(false);
  });
});
