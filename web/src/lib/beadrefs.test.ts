import { describe, expect, it } from "vitest";
import { buildRefMatcher, markRefBlocks, markRefInlines } from "./beadrefs";
import { buildMatcher, markBlocks } from "./glossary";
import type { Block, Inline } from "./markdown";

const IDS = ["beads-d3j", "beads-c2o", "beads-c2o.16", "beads-c2o.16.2", "my-proj-x1", "proj-x1", "other-9"];
const m = buildRefMatcher(IDS);

const text = (v: string): Inline => ({ t: "text", v });
const bead = (id: string, extra: Partial<{ strong: boolean; code: boolean }> = {}): Inline => ({ t: "bead", id, strong: false, code: false, ...extra });

describe("buildRefMatcher", () => {
  it("has no regex without a usable id", () => {
    expect(buildRefMatcher([]).re).toBeNull();
    expect(buildRefMatcher(["noprefix"]).re).toBeNull();
    expect(buildRefMatcher(["noprefix"]).known.size).toBe(0);
  });
});

describe("markRefInlines", () => {
  it("marks a known id in text and keeps the text around it", () => {
    expect(markRefInlines([text("see beads-d3j for more")], m)).toEqual([text("see "), bead("beads-d3j"), text(" for more")]);
  });

  it("marks a known id in a strong run and keeps it strong", () => {
    expect(markRefInlines([{ t: "strong", v: "done: beads-d3j now" }], m)).toEqual([
      { t: "strong", v: "done: " },
      bead("beads-d3j", { strong: true }),
      { t: "strong", v: " now" },
    ]);
  });

  it("leaves an unknown id as text", () => {
    const nodes = [text("see beads-zzzzz and beads-d3k")];
    expect(markRefInlines(nodes, m)).toBe(nodes);
  });

  it("matches before . , : ) and inside parentheses", () => {
    expect(markRefInlines([text("(beads-d3j)")], m)).toEqual([text("("), bead("beads-d3j"), text(")")]);
    for (const tail of [".", ",", ":", ";", "!", "?"]) {
      expect(markRefInlines([text(`x beads-d3j${tail} y`)], m)).toEqual([text("x "), bead("beads-d3j"), text(`${tail} y`)]);
    }
    expect(markRefInlines([text("beads-d3j")], m)).toEqual([bead("beads-d3j")]);
  });

  it("matches a hierarchical id whole, and never a shorter one", () => {
    expect(markRefInlines([text("beads-c2o.16.2.")], m)).toEqual([bead("beads-c2o.16.2"), text(".")]);
    expect(markRefInlines([text("see beads-c2o.16 now")], m)).toEqual([text("see "), bead("beads-c2o.16"), text(" now")]);
    // beads-c2o.16.9 is unknown: no fallback to beads-c2o.16 or beads-c2o.
    const nodes = [text("beads-c2o.16.9")];
    expect(markRefInlines(nodes, m)).toBe(nodes);
    // The same when the longer id is cut off by a "-".
    const cut = [text("beads-c2o.16-x")];
    expect(markRefInlines(cut, m)).toBe(cut);
  });

  it("does not match a file name or a path", () => {
    for (const s of ["beads-d3j.md", "docs/beads-d3j", "beads-d3j/notes", "a\\beads-d3j", "user@beads-d3j", "foo-beads-d3j", "beads-d3j-more", "xbeads-d3j", "beads-d3jx", "https://x/beads-d3j"]) {
      const nodes = [text(s)];
      expect(markRefInlines(nodes, m), s).toBe(nodes);
    }
  });

  it("handles two prefixes, including one that ends in another", () => {
    expect(markRefInlines([text("my-proj-x1 and proj-x1")], m)).toEqual([bead("my-proj-x1"), text(" and "), bead("proj-x1")]);
    // Only the shorter prefix is known here: the lookbehind refuses the "proj" inside "my-proj-x1".
    const short = buildRefMatcher(["proj-x1"]);
    const nodes = [text("my-proj-x1")];
    expect(markRefInlines(nodes, short)).toBe(nodes);
  });

  it("marks several ids in one run", () => {
    expect(markRefInlines([text("beads-d3j, beads-c2o and other-9")], m)).toEqual([
      bead("beads-d3j"),
      text(", "),
      bead("beads-c2o"),
      text(" and "),
      bead("other-9"),
    ]);
  });

  it("turns a code span that is wholly an id into a code bead, and leaves other code alone", () => {
    expect(markRefInlines([{ t: "code", v: "beads-d3j" }], m)).toEqual([bead("beads-d3j", { code: true })]);
    expect(markRefInlines([{ t: "code", v: " beads-d3j " }], m)).toEqual([bead("beads-d3j", { code: true })]);
    for (const v of ["bd show beads-d3j", "beads-zzzzz", "beads-d3j.md"]) {
      const nodes: Inline[] = [{ t: "code", v }];
      expect(markRefInlines(nodes, m), v).toBe(nodes);
    }
  });

  it("passes links, files, images and breaks through", () => {
    const nodes: Inline[] = [
      { t: "link", href: "https://example.com/", v: "beads-d3j" },
      { t: "file", path: "beads-d3j.png", v: "beads-d3j.png", explicit: false, code: false },
      { t: "img", src: "a.png", alt: "beads-d3j", remote: false },
      { t: "br" },
    ];
    expect(markRefInlines(nodes, m)).toBe(nodes);
  });

  it("returns the same array when nothing matches, and when there is no regex", () => {
    const nodes = [text("nothing to see")];
    expect(markRefInlines(nodes, m)).toBe(nodes);
    expect(markRefInlines([text("beads-d3j")], buildRefMatcher([]))).toEqual([text("beads-d3j")]);
  });

  it("keeps untouched nodes before and after a change in order", () => {
    const code: Inline = { t: "code", v: "x" };
    expect(markRefInlines([code, text("beads-d3j"), { t: "br" }], m)).toEqual([code, bead("beads-d3j"), { t: "br" }]);
  });
});

describe("markRefBlocks", () => {
  it("marks every kind of block but leaves fenced code alone", () => {
    const blocks: Block[] = [
      { t: "p", c: [text("beads-d3j")] },
      { t: "h", c: [text("beads-c2o")] },
      { t: "ul", items: [[text("beads-d3j")]] },
      { t: "ol", items: [[text("beads-d3j")]] },
      { t: "pre", v: "beads-d3j" },
      { t: "table", head: [[text("beads-d3j")]], rows: [[[text("beads-c2o")]]] },
    ];
    expect(markRefBlocks(blocks, m)).toEqual([
      { t: "p", c: [bead("beads-d3j")] },
      { t: "h", c: [bead("beads-c2o")] },
      { t: "ul", items: [[bead("beads-d3j")]] },
      { t: "ol", items: [[bead("beads-d3j")]] },
      { t: "pre", v: "beads-d3j" },
      { t: "table", head: [[bead("beads-d3j")]], rows: [[[bead("beads-c2o")]]] },
    ]);
  });

  it("returns the blocks themselves with no regex", () => {
    const blocks: Block[] = [{ t: "p", c: [text("beads-d3j")] }];
    expect(markRefBlocks(blocks, buildRefMatcher([]))).toBe(blocks);
  });

  it("runs before the glossary: a term 'bead' does not underline the one inside beads-d3j", () => {
    const glossary = buildMatcher([{ term: "bead", definition: "A unit of work." }]);
    const blocks: Block[] = [{ t: "p", c: [text("a bead, see beads-d3j")] }];
    const out = markBlocks(markRefBlocks(blocks, m), glossary);
    expect(out).toEqual([{ t: "p", c: [text("a "), { t: "term", v: "bead", entry: { term: "bead", definition: "A unit of work." }, strong: false }, text(", see "), bead("beads-d3j")] }]);
    // The other way round, the glossary would have split the id first.
    const wrong = markRefBlocks(markBlocks(blocks, glossary), m);
    expect(JSON.stringify(wrong)).not.toContain('"t":"bead"');
  });
});
