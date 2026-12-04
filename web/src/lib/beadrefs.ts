// The bead-id matcher (beads-d3j): finds the ids of the tracker's beads in already-parsed Markdown
// text and splits the text runs around them into "bead" inline nodes. Pure: no DOM, no fetch, no state.
//
// Matching rules:
//   - The regex is built from the id prefixes of the known ids ("beads", "my-proj"), longest first.
//     It finds "<prefix>-<alnum>(.<alnum>)*" whose neighbours are not part of a word, a path or a
//     longer id. A hit is a bead only when the WHOLE hit is a known id: an unknown one stays text, and
//     it never falls back to a shorter id ("beads-d3j.md", "beads-c2o.16.9" when only .16 exists).
//   - Only "text" and "strong" runs are split. A "code" node whose trimmed text is exactly a known id
//     becomes a bead too (agents write ids in backticks), keeping the code look. Links, files,
//     images and fenced or indented code pass through.
//   - Case-sensitive: ids are lower case.

import { idPrefix } from "./issues/ids";
import type { Block, Inline } from "./markdown";

export interface RefMatcher {
  /** Global, unicode RegExp over every prefix; null when no known id has one. */
  re: RegExp | null;
  /** The ids that can be a bead node. */
  known: ReadonlySet<string>;
}

const WORD = String.raw`[\p{L}\p{N}]`;
// Before an id: no word character, no "-" (a longer prefix: "foo-beads-x"), no path or address character.
const BEFORE = String.raw`(?<![\p{L}\p{N}_\-./\\@])`;
// After it: no word character, "-", "/" or "\", and no ".word" either (the rest of a longer id or a file name).
const AFTER = String.raw`(?![\p{L}\p{N}_\-/\\]|\.[\p{L}\p{N}])`;

// Only the syntax characters: the "u" flag refuses any other identity escape (such as "\-").
function escapeRe(s: string): string {
  return s.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
}

/** Compiles the known ids. An id without a prefix is never matched; no usable id gives re: null. */
export function buildRefMatcher(ids: Iterable<string>): RefMatcher {
  const known = new Set<string>();
  const prefixes = new Set<string>();
  for (const id of ids) {
    const p = idPrefix(id);
    if (p === "") continue;
    known.add(id);
    prefixes.add(p);
  }
  if (known.size === 0) return { re: null, known };
  const alternatives = [...prefixes].sort((a, b) => b.length - a.length || (a < b ? -1 : a > b ? 1 : 0)).map(escapeRe);
  const re = new RegExp(`${BEFORE}(?:${alternatives.join("|")})-${WORD}+(?:\\.${WORD}+)*${AFTER}`, "gu");
  return { re, known };
}

/** Splits one text run into plain and bead pieces. Returns null when nothing in it is a known id. */
function split(text: string, m: RefMatcher, strong: boolean): Inline[] | null {
  if (m.re === null) return null;
  const out: Inline[] = [];
  const plain = (v: string): void => {
    if (v === "") return;
    out.push(strong ? { t: "strong", v } : { t: "text", v });
  };
  let last = 0;
  let found = false;
  for (const hit of text.matchAll(m.re)) {
    if (!m.known.has(hit[0])) continue;
    const at = hit.index ?? 0;
    plain(text.slice(last, at));
    out.push({ t: "bead", id: hit[0], strong, code: false });
    last = at + hit[0].length;
    found = true;
  }
  if (!found) return null;
  plain(text.slice(last));
  return out;
}

/** Marks bead ids in a run of inline nodes. Returns the input array itself when nothing changes. */
export function markRefInlines(nodes: readonly Inline[], m: RefMatcher): Inline[] {
  if (m.re === null) return nodes as Inline[];
  let out: Inline[] | null = null;
  nodes.forEach((n, i) => {
    let pieces: Inline[] | null = null;
    if (n.t === "text" || n.t === "strong") pieces = split(n.v, m, n.t === "strong");
    else if (n.t === "code" && m.known.has(n.v.trim())) pieces = [{ t: "bead", id: n.v.trim(), strong: false, code: true }];
    if (pieces === null) {
      out?.push(n);
      return;
    }
    out ??= nodes.slice(0, i);
    out.push(...pieces);
  });
  return out ?? (nodes as Inline[]);
}

/** Marks bead ids in every block's inline runs. "pre" blocks (fenced and indented code) are never touched. */
export function markRefBlocks(blocks: readonly Block[], m: RefMatcher): Block[] {
  if (m.re === null) return blocks as Block[];
  return blocks.map((b): Block => {
    switch (b.t) {
      case "p":
      case "h":
        return { t: b.t, c: markRefInlines(b.c, m) };
      case "ul":
      case "ol":
        return { t: b.t, items: b.items.map((it) => markRefInlines(it, m)) };
      case "table":
        return { t: "table", head: b.head.map((c) => markRefInlines(c, m)), rows: b.rows.map((r) => r.map((c) => markRefInlines(c, m))) };
      case "pre":
        return b;
    }
  });
}
