import { describe, expect, it } from "vitest";
import { chipText, facetOptions, showClearFilters, toggleNoEpic, toggleValue } from "./chips";
import { defaultFilters, type ListFilters } from "./filter";

const f = (over: Partial<ListFilters>): ListFilters => ({ ...defaultFilters(), ...over });

describe("chipText", () => {
  it("always shows State, non-default when not Active", () => {
    expect(chipText("state", defaultFilters())).toEqual({ name: "State", value: "Active", on: false });
    expect(chipText("state", f({ state: "closed" }))).toEqual({ name: "State", value: "Closed", on: true });
  });

  it("shows empty chips as off", () => {
    for (const k of ["priority", "type", "label"] as const) {
      expect(chipText(k, defaultFilters())).toEqual({ name: expect.any(String), value: "", on: false });
    }
  });

  it("lists priorities sorted, types joined, labels as first +n", () => {
    expect(chipText("priority", f({ priority: [1, 0] })).value).toBe("P0, P1");
    expect(chipText("type", f({ type: ["bug", "epic"] })).value).toBe("bug, epic");
    expect(chipText("label", f({ label: ["a"] })).value).toBe("a");
    expect(chipText("label", f({ label: ["a", "b", "c"] })).value).toBe("a +2");
  });
});

describe("filters helpers", () => {
  it("shows Clear filters for any non-default filter", () => {
    expect(showClearFilters(defaultFilters())).toBe(false);
    expect(showClearFilters(f({ state: "all" }))).toBe(true);
    expect(showClearFilters(f({ label: ["x"] }))).toBe(true);
  });

  it("shows the Epic chip as none when on, and flips it with toggleNoEpic", () => {
    expect(chipText("epic", defaultFilters())).toEqual({ name: "Epic", value: "", on: false });
    expect(chipText("epic", f({ noEpic: true }))).toEqual({ name: "Epic", value: "none", on: true });
    const on = toggleNoEpic(defaultFilters());
    expect(on.noEpic).toBe(true);
    expect(showClearFilters(on)).toBe(true);
    expect(toggleNoEpic(on)).toEqual(defaultFilters());
  });

  it("toggles a value immutably", () => {
    const a = [1, 2];
    expect(toggleValue(a, 3)).toEqual([1, 2, 3]);
    expect(toggleValue(a, 1)).toEqual([2]);
    expect(a).toEqual([1, 2]);
  });
});

describe("facetOptions", () => {
  const counts = new Map([
    ["bug", 2],
    ["task", 9],
    ["feature", 2],
  ]);

  it("sorts by count then name", () => {
    expect(facetOptions(counts, [], "").map((o) => o.value)).toEqual(["task", "bug", "feature"]);
  });

  it("marks selected values and keeps ones the data no longer has", () => {
    const o = facetOptions(counts, ["bug", "gone"], "");
    expect(o.find((x) => x.value === "bug")?.selected).toBe(true);
    expect(o.find((x) => x.value === "gone")).toMatchObject({ count: 0, selected: true });
  });

  it("filters by the search text, case-insensitively", () => {
    expect(facetOptions(counts, [], "  TA").map((o) => o.value)).toEqual(["task"]);
    expect(facetOptions(counts, [], "zzz")).toEqual([]);
  });
});
