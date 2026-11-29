import { describe, expect, it } from "vitest";
import { buildMatcher, markBlocks, markInlines, pluralForms, type GlossaryEntry } from "./glossary";
import { parseInline, parseMarkdown, type Block, type Inline } from "./markdown";

const e = (term: string, definition = `def of ${term}`): GlossaryEntry => ({ term, definition });

/** The matched texts of a one-line input, in order. */
function hits(src: string, ...terms: string[]): string[] {
  const out = markInlines(parseInline(src), buildMatcher(terms.map((t) => e(t))));
  return out.flatMap((n) => (n.t === "term" ? [n.v] : []));
}

function terms(nodes: readonly Inline[]): string[] {
  return nodes.flatMap((n) => (n.t === "term" ? [n.v] : []));
}

describe("whole-word matching", () => {
  it("matches the term inside a hyphenated compound", () => {
    expect(hits("a lifeline-induced stall", "lifeline")).toEqual(["lifeline"]);
  });

  it("matches a term that itself holds a hyphen, across space or hyphen", () => {
    expect(hits("a lifeline-induced stall", "lifeline-induced")).toEqual(["lifeline-induced"]);
    expect(hits("a lifeline induced stall", "lifeline-induced")).toEqual(["lifeline induced"]);
  });

  it("never matches inside a longer word", () => {
    expect(hits("it was induced", "indu")).toEqual([]);
    expect(hits("reinduce, induction, induced", "indu")).toEqual([]);
    expect(hits("an indu is rare", "indu")).toEqual(["indu"]);
  });

  it("treats underscore, slash-free punctuation and quotes as boundaries", () => {
    expect(hits("snake_lifeline_case (lifeline) 'lifeline'", "lifeline")).toEqual(["lifeline", "lifeline", "lifeline"]);
  });

  it("is case-insensitive and keeps the text as written", () => {
    expect(hits("Lifeline LIFELINE lifeLine", "lifeline")).toEqual(["Lifeline", "LIFELINE", "lifeLine"]);
    expect(hits("lifeline", "LIFELINE")).toEqual(["lifeline"]);
  });

  it("handles Unicode word characters", () => {
    expect(hits("des journaux, un journal", "journal")).toEqual(["journaux", "journal"]);
    expect(hits("éindu", "indu")).toEqual([]);
    expect(hits("Straße et ÉCOLE", "école")).toEqual(["ÉCOLE"]);
  });

  it("matches multi-word terms across space and hyphen runs", () => {
    expect(hits("a unit of work, unit-of-work, unit_of_work, unit  of   work", "unit of work")).toEqual([
      "unit of work",
      "unit-of-work",
      "unit_of_work",
      "unit  of   work",
    ]);
  });

  it("keeps other punctuation literal and escapes metacharacters", () => {
    expect(hits("we use C++ and C and node.js", "C++")).toEqual(["C++"]);
    expect(hits("run Node.js or NodeXjs", "Node.js")).toEqual(["Node.js"]);
    expect(hits("a (b) [c] {d} ^ $ | \\ ? * +", "(b)")).toEqual(["(b)"]);
    expect(hits("x a-b y", "a-b")).toEqual(["a-b"]);
  });

  it("skips terms without a letter or digit and an empty glossary", () => {
    const m = buildMatcher([e("--"), e("  "), e("")]);
    expect(m.re).toBeNull();
    const nodes = parseInline("a -- b");
    expect(markInlines(nodes, m)).toBe(nodes);
    expect(markInlines(nodes, buildMatcher([]))).toBe(nodes);
  });

  it("gives every match in a text run, with the text between kept", () => {
    const m = buildMatcher([e("adr"), e("dolt")]);
    expect(markInlines([{ t: "text", v: "the ADR and Dolt." }], m)).toEqual([
      { t: "text", v: "the " },
      { t: "term", v: "ADR", entry: e("adr"), strong: false },
      { t: "text", v: " and " },
      { t: "term", v: "Dolt", entry: e("dolt"), strong: false },
      { t: "text", v: "." },
    ]);
  });
});

describe("plurals", () => {
  it("lists the forms per rule", () => {
    expect(pluralForms("lifeline")).toEqual(["lifelines"]);
    expect(pluralForms("ADR")).toEqual(["adrs"]);
    for (const [w, plural] of [
      ["batch", "batches"],
      ["bus", "buses"],
      ["box", "boxes"],
      ["quiz", "quizes"],
      ["wish", "wishes"],
      ["hero", "heroes"],
      ["dependency", "dependencies"],
      ["leaf", "leaves"],
      ["knife", "knives"],
      ["bateau", "bateaux"],
      ["jeu", "jeux"],
      ["genou", "genoux"],
      ["journal", "journaux"],
    ] as const) {
      expect(pluralForms(w), w).toContain(plural);
    }
  });

  it("does not turn a vowel+y into ies, nor ff into ves", () => {
    expect(pluralForms("key")).toEqual(["keys"]);
    expect(pluralForms("staff")).not.toContain("staves");
  });

  it("gives nothing for a word that does not end in a letter", () => {
    expect(pluralForms("C++")).toEqual([]);
    expect(pluralForms("")).toEqual([]);
    expect(pluralForms("v2")).toEqual([]);
  });

  it("matches plurals in text, for the last word only", () => {
    expect(hits("lifelines and ADRs", "lifeline", "ADR")).toEqual(["lifelines", "ADRs"]);
    expect(hits("batches, dependencies, leaves", "batch", "dependency", "leaf")).toEqual(["batches", "dependencies", "leaves"]);
    expect(hits("two unit of works, units of work", "unit of work")).toEqual(["unit of works"]);
    expect(hits("the Dolt servers", "dolt server")).toEqual(["Dolt servers"]);
  });

  it("does not match a plural of a term that does not end in a letter", () => {
    expect(hits("C++s", "C++")).toEqual([]);
  });

  it("resolves a plural to its entry", () => {
    const m = buildMatcher([e("dependency", "a needs b")]);
    const [n] = markInlines([{ t: "text", v: "dependencies" }], m);
    expect(n).toMatchObject({ t: "term", v: "dependencies", entry: { term: "dependency" } });
  });
});

describe("longest term wins", () => {
  it("prefers the longer term at one position, in either entry order", () => {
    for (const list of [["dolt", "dolt server"], ["dolt server", "dolt"]]) {
      const m = buildMatcher(list.map((t) => e(t)));
      const out = markInlines([{ t: "text", v: "a dolt server and a dolt" }], m);
      expect(terms(out)).toEqual(["dolt server", "dolt"]);
      expect(out[1]).toMatchObject({ entry: { term: "dolt server" } });
    }
  });

  it("falls back to the shorter term when the longer one is cut by a word character", () => {
    expect(hits("a dolt servery", "dolt", "dolt server")).toEqual(["dolt"]);
  });

  it("prefers an explicit headword over a generated plural", () => {
    const m = buildMatcher([e("boss", "the boss"), e("bos", "the bos")]);
    // "bos" + s generates "boss", which is also the headword of the other entry.
    const [n] = markInlines([{ t: "text", v: "boss" }], m);
    expect(n).toMatchObject({ entry: { term: "boss" } });
    expect(m.byVariant.get("bosses")).toMatchObject({ term: "boss" });
  });

  it("lets the first entry in sorted order win between generated forms", () => {
    // "wolf" and "wolve" both give "wolves"; sorted order puts "wolf" first, whatever the input order.
    const a = buildMatcher([e("wolve", "w2"), e("wolf", "w1")]);
    const b = buildMatcher([e("wolf", "w1"), e("wolve", "w2")]);
    expect(a.byVariant.get("wolves")).toMatchObject({ term: "wolf" });
    expect(b.byVariant.get("wolves")).toMatchObject({ term: "wolf" });
  });
});

describe("nodes that are never marked", () => {
  const m = buildMatcher([e("lifeline"), e("dolt")]);

  it("leaves a code span untouched", () => {
    const nodes = parseInline("use `lifeline` here");
    expect(terms(markInlines(nodes, m))).toEqual([]);
    expect(markInlines(nodes, m)).toEqual(nodes);
  });

  it("leaves link text, a bare URL and an image alone", () => {
    for (const src of ["[the lifeline docs](https://example.com/x)", "https://example.com/lifeline", "![lifeline](https://example.com/a.png)", "![lifeline](docs/lifeline.png)"]) {
      expect(terms(markInlines(parseInline(src), m)), src).toEqual([]);
    }
  });

  it("leaves file paths alone", () => {
    for (const src of [
      "[lifeline](docs/lifeline.pdf)",
      "see docs/lifeline.md",
      "see ./lifeline/notes.txt",
      "see C:\\work\\lifeline\\a.png",
      "see file:///tmp/lifeline/a.png",
      "`docs/lifeline.md`",
    ]) {
      expect(terms(markInlines(parseInline(src), m)), src).toEqual([]);
    }
  });

  it("leaves identifiers and unrecognised paths glued to the term alone", () => {
    for (const src of ["src/lifeline/run", "src\\lifeline", "lifeline.md", "obj.lifeline", "docs/dolt"]) {
      expect(terms(markInlines(parseInline(src), m)), src).toEqual([]);
    }
  });

  it("still marks a term at the end of a sentence", () => {
    expect(hits("This is a lifeline.", "lifeline")).toEqual(["lifeline"]);
    expect(hits("lifeline. Then more", "lifeline")).toEqual(["lifeline"]);
    expect(hits("a.lifeline", "lifeline")).toEqual([]);
    expect(hits("or ... lifeline", "lifeline")).toEqual(["lifeline"]);
  });

  it("marks text around a code span and keeps the span", () => {
    const out = markInlines(parseInline("lifeline `lifeline` dolt"), m);
    expect(out.map((n) => n.t)).toEqual(["term", "text", "code", "text", "term"]);
  });

  it("never touches fenced or indented code blocks", () => {
    const blocks = parseMarkdown("lifeline\n\n```\nlifeline dolt\n```\n\n  lifeline indented\n");
    const out = markBlocks(blocks, m);
    expect(out[0]).toMatchObject({ t: "p" });
    expect(terms((out[0] as Extract<Block, { t: "p" }>).c)).toEqual(["lifeline"]);
    expect(out[1]).toBe(blocks[1]);
    expect(out[2]).toBe(blocks[2]);
    expect(out[1]).toEqual({ t: "pre", v: "lifeline dolt" });
    expect(out[2]).toEqual({ t: "pre", v: "lifeline indented" });
  });
});

describe("strong runs", () => {
  const m = buildMatcher([e("lifeline")]);

  it("splits a strong run, keeping the rest strong", () => {
    const out = markInlines(parseInline("**the lifeline stalled**"), m);
    expect(out).toEqual([
      { t: "strong", v: "the " },
      { t: "term", v: "lifeline", entry: e("lifeline"), strong: true },
      { t: "strong", v: " stalled" },
    ]);
  });

  it("leaves a strong run without a match as the same node", () => {
    const nodes = parseInline("**plain**");
    expect(markInlines(nodes, m)[0]).toBe(nodes[0]);
  });
});

describe("blocks", () => {
  const m = buildMatcher([e("lifeline")]);
  const src = ["# lifeline heading", "", "a lifeline paragraph", "", "- one lifeline", "- two", "", "| a | b |", "| - | - |", "| lifeline | x |"].join("\n");

  it("marks paragraphs, headings, list items and table cells", () => {
    const out = markBlocks(parseMarkdown(src), m);
    const found = (inl: readonly Inline[]): number => terms(inl).length;
    const [h, p, ul, table] = out;
    expect(found((h as Extract<Block, { t: "h" }>).c)).toBe(1);
    expect(found((p as Extract<Block, { t: "p" }>).c)).toBe(1);
    expect((ul as Extract<Block, { t: "ul" | "ol" }>).items.map(found)).toEqual([1, 0]);
    const t = table as Extract<Block, { t: "table" }>;
    expect(t.head.map(found)).toEqual([0, 0]);
    expect(t.rows[0]?.map(found)).toEqual([1, 0]);
  });

  it("does not mutate its input", () => {
    const blocks = parseMarkdown(src);
    const before = JSON.stringify(blocks);
    markBlocks(blocks, m);
    expect(JSON.stringify(blocks)).toBe(before);
  });

  it("returns the input array itself for an empty glossary", () => {
    const blocks = parseMarkdown(src);
    expect(markBlocks(blocks, buildMatcher([]))).toBe(blocks);
  });

  it("is repeatable: a matcher keeps no match state between calls", () => {
    const nodes = parseInline("lifeline lifeline");
    expect(terms(markInlines(nodes, m))).toEqual(["lifeline", "lifeline"]);
    expect(terms(markInlines(nodes, m))).toEqual(["lifeline", "lifeline"]);
  });
});
