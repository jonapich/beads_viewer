// The glossary matcher (beads-xwk.3): finds project terms in already-parsed Markdown text and splits
// the text runs around them into "term" inline nodes. Pure: no DOM, no fetch, no state.
//
// Matching rules:
//   - A word character is a Unicode letter, mark or number. Everything else is a boundary, so the
//     term "lifeline" matches inside "lifeline-induced" and "indu" never matches inside "induced".
//   - Case-insensitive. A run of space, "-" or "_" inside a term matches any such run in the text
//     ("unit of work" matches "unit-of-work"). Other punctuation stays literal ("C++", "Node.js").
//   - Plurals of the LAST word are generated (pluralForms). Terms are entered in the singular.
//   - The whole glossary is one RegExp; alternatives are sorted longest first, so the longest term
//     wins at a position and the leftmost match wins overall.
//   - Only "text" and "strong" runs are split. Code, links, images, file refs and fenced or
//     indented code pass through. A match glued to a path or an identifier ("a/lifeline",
//     "lifeline.md", "obj.lifeline") is left alone too.

import type { Block, Inline } from "./markdown";

/** One glossary term as the server sends it (GET /api/v1/glossary): the headword as stored and its Markdown definition. */
export interface GlossaryEntry {
  term: string;
  definition: string;
}

export interface Matcher {
  /** One case-insensitive, global, unicode RegExp over every term and plural; null when no term is usable. */
  re: RegExp | null;
  /** norm(variant) to its entry: every headword and every generated plural. */
  byVariant: ReadonlyMap<string, GlossaryEntry>;
}

const WORD = String.raw`[\p{L}\p{M}\p{N}]`;
const SEP = String.raw`[\s\-_]+`;
const HAS_ALNUM = /[\p{L}\p{N}]/u;
const WORD_CHAR = /[\p{L}\p{M}\p{N}]/u;

/** The comparison key of a term or a matched text: lower case, every run of space, "-" or "_" as one space. */
function norm(s: string): string {
  return s.toLowerCase().replace(/[\s\-_]+/g, " ");
}

// Only the syntax characters: the "u" flag refuses any other identity escape (such as "\-").
function escapeRe(s: string): string {
  return s.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
}

const VOWELS = "aeiou";

/**
 * The plural forms of one lower-case word, as whole words. Empty when the word does not end in a
 * letter ("C++"). English: +s always; +es after s, x, z, ch, sh, o; consonant+y to ies; f and fe
 * to ves (not ff). French, harmless in English text: au, eu, ou +x; al to aux. Irregular plurals
 * (child, index) are not covered.
 */
export function pluralForms(lastWord: string): string[] {
  const w = lastWord.toLowerCase();
  if (!/\p{L}$/u.test(w)) return [];
  const out = new Set<string>([w + "s"]);
  if (/(?:s|x|z|ch|sh|o)$/.test(w)) out.add(w + "es");
  if (w.endsWith("y") && w.length > 1) {
    const prev = w.charAt(w.length - 2);
    if (/\p{L}/u.test(prev) && !VOWELS.includes(prev)) out.add(w.slice(0, -1) + "ies");
  }
  if (w.endsWith("f") && !w.endsWith("ff")) out.add(w.slice(0, -1) + "ves");
  if (w.endsWith("fe")) out.add(w.slice(0, -2) + "ves");
  if (/(?:au|eu|ou)$/.test(w)) out.add(w + "x");
  if (w.endsWith("al")) out.add(w.slice(0, -2) + "aux");
  return [...out];
}

/** Compiles the glossary. Unusable terms (no letter or digit) are skipped; an empty glossary gives re: null. */
export function buildMatcher(entries: readonly GlossaryEntry[]): Matcher {
  const sorted = [...entries].sort((a, b) => {
    const la = a.term.toLowerCase();
    const lb = b.term.toLowerCase();
    return la < lb ? -1 : la > lb ? 1 : a.term < b.term ? -1 : a.term > b.term ? 1 : 0;
  });

  const byVariant = new Map<string, GlossaryEntry>();
  const generated: [string, GlossaryEntry][] = [];
  for (const entry of sorted) {
    const term = norm(entry.term).trim();
    if (!HAS_ALNUM.test(term)) continue;
    // An explicit headword beats a generated plural, whatever the entry order.
    if (!byVariant.has(term)) byVariant.set(term, entry);
    const words = term.split(" ");
    const head = words.slice(0, -1);
    for (const form of pluralForms(words[words.length - 1] ?? "")) generated.push([[...head, form].join(" "), entry]);
  }
  for (const [key, entry] of generated) if (!byVariant.has(key)) byVariant.set(key, entry);

  if (byVariant.size === 0) return { re: null, byVariant };
  const keys = [...byVariant.keys()].sort((a, b) => b.length - a.length || (a < b ? -1 : a > b ? 1 : 0));
  const alternatives = keys.map((k) => k.split(" ").map(escapeRe).join(SEP));
  const re = new RegExp(`(?<!${WORD})(?:${alternatives.join("|")})(?!${WORD})`, "giu");
  return { re, byVariant };
}

/** True when the match is glued to a path or an identifier: "a/b", "a\b", "name.md", "obj.name". */
function inPathContext(text: string, start: number, end: number): boolean {
  const before = text.charAt(start - 1);
  const after = text.charAt(end);
  if (before === "/" || before === "\\" || after === "/" || after === "\\") return true;
  if (after === "." && WORD_CHAR.test(text.charAt(end + 1))) return true;
  if (before === "." && start >= 2 && WORD_CHAR.test(text.charAt(start - 2))) return true;
  return false;
}

/** Splits one text run into plain and term pieces. Returns null when nothing in it matches. */
function split(text: string, m: Matcher, strong: boolean): Inline[] | null {
  if (m.re === null) return null;
  const out: Inline[] = [];
  const plain = (v: string): void => {
    if (v === "") return;
    out.push(strong ? { t: "strong", v } : { t: "text", v });
  };
  let last = 0;
  let found = false;
  for (const hit of text.matchAll(m.re)) {
    const at = hit.index ?? 0;
    const end = at + hit[0].length;
    const entry = m.byVariant.get(norm(hit[0]));
    if (entry === undefined || inPathContext(text, at, end)) continue;
    plain(text.slice(last, at));
    out.push({ t: "term", v: hit[0], entry, strong });
    last = end;
    found = true;
  }
  if (!found) return null;
  plain(text.slice(last));
  return out;
}

/** Marks glossary terms in a run of inline nodes. Returns the input array itself when nothing changes. */
export function markInlines(nodes: readonly Inline[], m: Matcher): Inline[] {
  if (m.re === null) return nodes as Inline[];
  let out: Inline[] | null = null;
  nodes.forEach((n, i) => {
    const pieces = n.t === "text" || n.t === "strong" ? split(n.v, m, n.t === "strong") : null;
    if (pieces === null) {
      out?.push(n);
      return;
    }
    out ??= nodes.slice(0, i);
    out.push(...pieces);
  });
  return out ?? (nodes as Inline[]);
}

/** Marks glossary terms in every block's inline runs. "pre" blocks (fenced and indented code) are never touched. */
export function markBlocks(blocks: readonly Block[], m: Matcher): Block[] {
  if (m.re === null) return blocks as Block[];
  return blocks.map((b): Block => {
    switch (b.t) {
      case "p":
      case "h":
        return { t: b.t, c: markInlines(b.c, m) };
      case "ul":
      case "ol":
        return { t: b.t, items: b.items.map((it) => markInlines(it, m)) };
      case "table":
        return { t: "table", head: b.head.map((c) => markInlines(c, m)), rows: b.rows.map((r) => r.map((c) => markInlines(c, m))) };
      case "pre":
        return b;
    }
  });
}
