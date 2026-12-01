import { describe, expect, it } from "vitest";
import { buildIndex } from "./model";
import { idPrefix, localPrefix, shortId } from "./ids";
import { mkItem, mkResponse } from "./test-helpers";

describe("idPrefix", () => {
  it("is what comes before the last dash of the base id", () => {
    expect(idPrefix("beads-a4k")).toBe("beads");
    expect(idPrefix("beads-a4k.3")).toBe("beads");
    expect(idPrefix("beads-a4k.3.1")).toBe("beads");
    expect(idPrefix("my-proj-x1")).toBe("my-proj");
  });

  it("is empty without a dash in the base id", () => {
    expect(idPrefix("a")).toBe("");
    expect(idPrefix("a.1")).toBe("");
    expect(idPrefix("-x")).toBe("");
    expect(idPrefix("")).toBe("");
  });
});

describe("localPrefix", () => {
  it("is the most frequent prefix", () => {
    expect(localPrefix(["beads-a", "beads-b", "other-z", "beads-b.1"])).toBe("beads");
  });

  it("breaks a tie by the first seen, and is empty when no id has a prefix", () => {
    expect(localPrefix(["x-1", "y-1"])).toBe("x");
    expect(localPrefix(["a", "b"])).toBe("");
    expect(localPrefix([])).toBe("");
  });
});

describe("shortId", () => {
  it("drops the local prefix", () => {
    expect(shortId("beads-a4k.3", "beads")).toBe("a4k.3");
    expect(shortId("beads-a4k", "beads")).toBe("a4k");
  });

  it("keeps the prefix of another project", () => {
    expect(shortId("other-7fz", "beads")).toBe("other-7fz");
    expect(shortId("beadsx-7fz", "beads")).toBe("beadsx-7fz");
  });

  it("keeps the id whole when there is no local prefix or nothing would be left", () => {
    expect(shortId("a4k", "")).toBe("a4k");
    expect(shortId("beads-", "beads")).toBe("beads-");
  });
});

describe("buildIndex prefix", () => {
  it("carries the list's local prefix", () => {
    const ix = buildIndex(mkResponse([mkItem("beads-a"), mkItem("beads-b"), mkItem("other-c")], ["beads-a", "beads-b", "other-c"]));
    expect(ix.prefix).toBe("beads");
  });
});
