// The review register on the bead detail (beads-zun.5): the display rules of the `review` block
// (pkg/agentdesk/review.go, the shape of `bd comments --findings --json`) and the one-line summary
// of a review, code-review or triage comment. The server folds the comments; nothing here re-derives
// a status.

import type { Finding, FindingCounts, FindingEvent, ReviewRegister } from "../api/types";
import { countNoun } from "./cost";

export interface RoundBlock {
  round: number;
  counts: FindingCounts;
  findings: Finding[];
}

/** The rounds, newest first, each with its own counts and its findings in the register's order. */
export function roundBlocks(r: ReviewRegister): RoundBlock[] {
  return r.rounds
    .map((rc) => ({
      round: rc.round,
      counts: { open: rc.open, fixed: rc.fixed, dropped: rc.dropped },
      findings: r.findings.filter((f) => f.round === rc.round),
    }))
    .reverse();
}

/** "2 open · 4 fixed · 1 dropped": open always, fixed and dropped when there are any. */
export function countsText(c: FindingCounts): string {
  const parts = [`${c.open} open`];
  if (c.fixed > 0) parts.push(`${c.fixed} fixed`);
  if (c.dropped > 0) parts.push(`${c.dropped} dropped`);
  return parts.join(" · ");
}

/** "pkg/a.go:42", "pkg/a.go" without a line, "" without a file. */
export function locationOf(f: Pick<Finding, "file" | "line">): string {
  if (!f.file) return "";
  return f.line ? `${f.file}:${f.line}` : f.file;
}

/** The note under the register when some review comments carry no structured findings; "" for none. */
export function unstructuredNote(r: Pick<ReviewRegister, "unstructured_reviews">): string {
  const n = r.unstructured_reviews;
  if (n <= 0) return "";
  return `+${n} ${n === 1 ? "review" : "reviews"} without structured findings (see Activity)`;
}

/** A finding's history entry, `when` being its formatted time: "10 Dec 2026 10:00 UTC · advisor · raised". */
export function historyLine(e: FindingEvent, when: string): string {
  return [when, e.author, e.event.replace("_", " "), e.note ?? ""].filter((s) => s !== "").join(" · ");
}

/** The decision line of an expanded finding: "fix · real bug (lead)"; "" when none was made. */
export function decisionLine(f: Pick<Finding, "decision" | "reason" | "decided_by">): string {
  if (!f.decision) return "";
  const by = f.decided_by ? ` (${f.decided_by})` : "";
  return f.reason ? `${f.decision} · ${f.reason}${by}` : `${f.decision}${by}`;
}

// ---- the one-line summary of a register comment (the Go side is ParsedComment.registerSummary).

const DECISIONS = ["fix", "drop", "fixed"];

/** The id of an entry that must be an object (a findings or decisions entry: Go's revEntryObject); "" for anything else. */
function objectIdOf(v: unknown): string {
  if (v && typeof v === "object" && !Array.isArray(v)) {
    const id = (v as Record<string, unknown>)["id"];
    return typeof id === "string" ? id.trim() : "";
  }
  return "";
}

/** The id of a confirmed or still_open entry: a string, or an object with an id (Go's revRefID). */
function idOf(v: unknown): string {
  return typeof v === "string" ? v.trim() : objectIdOf(v);
}

const decisionOf = (e: unknown): string => {
  const d = (e as Record<string, unknown>)["decision"];
  return typeof d === "string" ? d.trim() : "";
};

function idRound(id: string): number {
  const m = /^[A-Za-z]+-?([0-9]+)-[0-9]+$/.exec(id);
  const n = m ? Number(m[1]) : 0;
  return Number.isSafeInteger(n) && n >= 1 ? n : 0;
}

/**
 * "R2 · CHANGES · 3 findings" for a review or code-review record, "R1 · 4 fix · 1 drop" for a triage
 * one; "" when the comment is not a register record (the generic summary applies). The kind is not
 * repeated: the badge beside it shows it.
 */
export function reviewCommentSummary(kind: string | undefined, data: Record<string, unknown> | undefined): string {
  const isTriage = kind === "triage";
  if (!data || (kind !== "review" && kind !== "code-review" && !isTriage)) return "";
  const arr = (key: string): unknown[] | undefined => (Array.isArray(data[key]) ? (data[key] as unknown[]) : undefined);
  const findings = arr("findings");
  const confirmed = arr("confirmed");
  const stillOpen = arr("still_open");
  const decisions = arr("decisions");
  if (isTriage ? !decisions : !findings && !confirmed && !stillOpen) return "";

  const withId = (list: unknown[] | undefined, idFn: (e: unknown) => string): unknown[] => (list ?? []).filter((e) => idFn(e) !== "");
  const f = withId(findings, objectIdOf);
  const c = withId(confirmed, idOf);
  const s = withId(stillOpen, idOf);
  const d = withId(decisions, objectIdOf).filter((e) => DECISIONS.includes(decisionOf(e)));

  let round = typeof data["round"] === "number" && Number.isInteger(data["round"]) && data["round"] >= 1 ? data["round"] : 0;
  if (!round) {
    const first = [f, c, s, d].find((l) => l.length > 0)?.[0];
    round = first !== undefined ? idRound(idOf(first)) : 0;
  }
  const parts: string[] = [];
  if (round > 0) parts.push(`R${round}`);
  if (isTriage) {
    for (const word of DECISIONS) {
      const n = d.filter((e) => decisionOf(e) === word).length;
      if (n > 0) parts.push(`${n} ${word}`);
    }
    return parts.join(" · ");
  }
  const verdict = data["verdict"];
  if (typeof verdict === "string" && verdict.trim()) parts.push(verdict.trim());
  if (f.length > 0) parts.push(countNoun(f.length, "finding"));
  if (c.length > 0) parts.push(`${c.length} confirmed`);
  if (s.length > 0) parts.push(`${s.length} still open`);
  return parts.join(" · ");
}
