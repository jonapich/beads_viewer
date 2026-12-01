import { describe, expect, it } from "vitest";
import {
  chipParts,
  chipText,
  facetMode,
  facetOptions,
  FILTER_KEYS,
  setFacetMode,
  showClearFilters,
  toggleExclude,
  toggleInclude,
  toggleNoEpic,
  toggleValue,
} from "./chips";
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

  it("has no Epic chip: Without epic is a checkbox, flipped with toggleNoEpic", () => {
    expect(FILTER_KEYS).toEqual(["state", "priority", "type", "label"]);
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

describe("include / exclude", () => {
  it("shows excluded values after the included ones, with a minus sign", () => {
    expect(chipText("type", f({ type: ["bug"], notType: ["epic", "task"] }))).toEqual({ name: "Type", value: "bug, −epic, −task", on: true });
    expect(chipText("priority", f({ priority: [2], notPriority: [0] })).value).toBe("P2, −P0");
    expect(chipText("label", f({ notLabel: ["x"] })).value).toBe("−x");
    expect(chipText("label", f({ label: ["a"], notLabel: ["b", "c"] })).value).toBe("a +2");
    expect(chipText("type", f({ notType: ["epic"] })).on).toBe(true);
  });

  it("marks the excluded pieces for the chip to strike through", () => {
    expect(chipParts("type", f({ type: ["bug"], notType: ["epic"] }))).toEqual([
      { sep: "", text: "bug", excluded: false },
      { sep: ", ", text: "epic", excluded: true },
    ]);
  });

  it("reads the mode of a value", () => {
    const x = f({ type: ["bug"], notType: ["epic"], notPriority: [1] });
    expect(facetMode(x, "type", "bug")).toBe("include");
    expect(facetMode(x, "type", "epic")).toBe("exclude");
    expect(facetMode(x, "type", "task")).toBe("off");
    expect(facetMode(x, "priority", 1)).toBe("exclude");
    expect(facetMode(f({ type: ["a"], notType: ["a"] }), "type", "a")).toBe("exclude");
  });

  it("moves a value between include, exclude and off for each facet, without touching the input", () => {
    for (const [facet, v] of [["type", "bug"], ["label", "x"], ["priority", 2]] as const) {
      const key = ({ type: "notType", label: "notLabel", priority: "notPriority" } as const)[facet];
      const start = defaultFilters();
      const inc = toggleInclude(start, facet, v);
      expect(inc[facet]).toEqual([v]);
      expect(inc[key]).toBeUndefined();
      const exc = toggleExclude(inc, facet, v);
      expect(exc[facet]).toEqual([]);
      expect(exc[key]).toEqual([v]);
      expect(toggleInclude(exc, facet, v)[facet]).toEqual([v]);
      expect(toggleInclude(exc, facet, v)[key]).toBeUndefined();
      const off = toggleExclude(exc, facet, v);
      expect(off).toEqual(defaultFilters());
      expect(Object.keys(off)).not.toContain(key);
      expect(start).toEqual(defaultFilters());
    }
  });

  it("keeps priorities sorted and leaves other values alone", () => {
    let x = defaultFilters();
    x = setFacetMode(x, "priority", 3, "include");
    x = setFacetMode(x, "priority", 1, "include");
    x = setFacetMode(x, "priority", 4, "exclude");
    x = setFacetMode(x, "priority", 0, "exclude");
    expect(x.priority).toEqual([1, 3]);
    expect(x.notPriority).toEqual([0, 4]);
    expect(setFacetMode(x, "priority", 3, "off").priority).toEqual([1]);
  });

  it("shows Clear filters for an exclude alone", () => {
    expect(showClearFilters(f({ notLabel: ["x"] }))).toBe(true);
  });

  it("marks excluded options, including a value the data no longer has", () => {
    const counts = new Map([["bug", 2], ["task", 9]]);
    const o = facetOptions(counts, ["bug"], "", ["task", "gone"]);
    expect(o.find((x) => x.value === "task")).toMatchObject({ selected: false, excluded: true });
    expect(o.find((x) => x.value === "bug")).toMatchObject({ selected: true, excluded: false });
    expect(o.find((x) => x.value === "gone")).toMatchObject({ count: 0, excluded: true });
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
