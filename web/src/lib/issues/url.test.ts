import { describe, expect, it } from "vitest";
import { defaultFilters, type ListFilters } from "./filter";
import { fromQuery, onlyQueryDiffers, toQuery, type UrlState } from "./url";

const base = (): UrlState => ({ query: "", filters: defaultFilters(), sortPick: null, peek: null });

describe("toQuery", () => {
  it("omits defaults", () => {
    expect(toQuery(base()).toString()).toBe("");
    expect(toQuery({ ...base(), query: "   " }).toString()).toBe("");
  });

  it("writes repeated params", () => {
    const p = toQuery({
      query: "sign off",
      filters: { state: "ready", priority: [1, 0], type: ["bug"], label: ["a,b", "c"] },
      sortPick: "triage",
      peek: "bv-1",
    });
    expect(p.getAll("p")).toEqual(["0", "1"]);
    expect(p.getAll("label")).toEqual(["a,b", "c"]);
    expect(p.toString()).toBe(
      "q=sign+off&state=ready&p=0&p=1&type=bug&label=a%2Cb&label=c&sort=triage&peek=bv-1",
    );
  });
});

describe("params of earlier versions", () => {
  it("ignores mode=flat|tree and epic=none: an old link opens the default tree", () => {
    for (const old of ["mode=flat", "mode=tree", "epic=none", "mode=flat&epic=none&state=all"]) {
      const s = fromQuery(new URLSearchParams(old));
      expect(s).toEqual({ ...base(), filters: { ...defaultFilters(), state: old.includes("state=all") ? "all" : "active" } });
    }
  });

  it("never writes them", () => {
    const qs = toQuery(fromQuery(new URLSearchParams("mode=flat&epic=none&type=bug")));
    expect(qs.toString()).toBe("type=bug");
  });
});

describe("excluded values", () => {
  const withFilters = (filters: ListFilters): UrlState => ({ ...base(), filters });

  it("writes an exclude as a leading minus, after the includes", () => {
    const p = toQuery(
      withFilters({ ...defaultFilters(), priority: [2], notPriority: [4, 0], type: ["bug"], notType: ["epic"], label: ["a"], notLabel: ["b"] }),
    );
    expect(p.toString()).toBe("p=2&p=-0&p=-4&type=bug&type=-epic&label=a&label=-b");
  });

  it("reads them back (type=-epic, p=-1, label=-x)", () => {
    const s = fromQuery(new URLSearchParams("type=-epic&p=-1&p=3&label=-x&label=y"));
    expect(s.filters).toEqual({ ...defaultFilters(), type: [], notType: ["epic"], priority: [3], notPriority: [1], label: ["y"], notLabel: ["x"] });
  });

  it("round-trips each facet, a label with a leading dash or backslash, and an exclude-only set", () => {
    const cases: ListFilters[] = [
      { ...defaultFilters(), notType: ["epic", "chore"] },
      { ...defaultFilters(), notPriority: [0, 4] },
      { ...defaultFilters(), label: ["-dash", "\\slash", "plain"], notLabel: ["-other", "a,b"] },
      { ...defaultFilters(), state: "all", priority: [1], notPriority: [2], type: ["bug"], notType: ["task"] },
    ];
    for (const filters of cases) {
      const s = withFilters(filters);
      expect(fromQuery(new URLSearchParams(toQuery(s).toString()))).toEqual(s);
    }
  });

  it("keeps both when a URL lists a value as include and exclude, and drops a bare minus", () => {
    const s = fromQuery(new URLSearchParams("type=bug&type=-bug&label=-&p=-&p=-9"));
    expect(s.filters.type).toEqual(["bug"]);
    expect(s.filters.notType).toEqual(["bug"]);
    expect(s.filters.label).toEqual([]);
    expect(s.filters.notLabel).toBeUndefined();
    expect(s.filters.priority).toEqual([]);
    expect(s.filters.notPriority).toBeUndefined();
  });

  it("omits the exclude params when there are none", () => {
    expect(toQuery(withFilters({ ...defaultFilters(), notType: [] })).toString()).toBe("");
  });
});

describe("fromQuery", () => {
  it("round-trips", () => {
    const cases: UrlState[] = [
      base(),
      { ...base(), query: "hello world", peek: "x-1" },
      { ...base(), filters: { state: "closed", priority: [0, 4], type: ["bug", "feature"], label: ["a&b", "x=y"] } },
      { ...base(), sortPick: "relevance" },
      { ...base(), filters: { ...defaultFilters(), label: ["x"] } },
    ];
    for (const c of cases) expect(fromQuery(new URLSearchParams(toQuery(c).toString()))).toEqual(c);
  });

  it("drops unknown or invalid values silently", () => {
    const s = fromQuery(
      new URLSearchParams("state=nope&p=9&p=x&p=2&p=2&type=&label=&sort=zzz&peek=&unknown=1&assignee=ada"),
    );
    expect(s).toEqual({
      query: "",
      filters: { state: "active", priority: [2], type: [], label: [] },
      sortPick: null,
      peek: null,
    });
  });

  it("reads state=active as the default", () => {
    expect(fromQuery(new URLSearchParams("state=active")).filters.state).toBe("active");
  });
});

describe("onlyQueryDiffers", () => {
  const p = (s: string) => new URLSearchParams(s);
  it("is true when only q differs", () => {
    expect(onlyQueryDiffers(p("q=a&state=all"), p("q=ab&state=all"))).toBe(true);
    expect(onlyQueryDiffers(p("state=all"), p("q=x&state=all"))).toBe(true);
  });
  it("is false when anything else differs", () => {
    expect(onlyQueryDiffers(p("q=a"), p("q=a&peek=x"))).toBe(false);
    expect(onlyQueryDiffers(p("state=all"), p("state=closed"))).toBe(false);
    expect(onlyQueryDiffers(p("sort=triage&q=a"), p("q=b"))).toBe(false);
  });
});
