import { describe, expect, it } from "vitest";
import type { IssueDetail } from "../api/types";
import fixture from "../api/__fixtures__/issue-detail-review.json";
import { commentSummary } from "./detail";
import { countsText, decisionLine, historyLine, locationOf, reviewCommentSummary, roundBlocks, unstructuredNote } from "./review";

// The golden of GET /api/v1/issues/tk-rev (pkg/api/review_test.go).
const review = (fixture as unknown as IssueDetail).review!;

describe("roundBlocks", () => {
  it("lists the newest round first, each with its own counts and findings", () => {
    const blocks = roundBlocks(review);
    expect(blocks.map((b) => b.round)).toEqual([2, 1]);
    expect(blocks[0]!.findings.map((f) => f.id)).toEqual(["R2-1"]);
    expect(blocks[1]!.findings.map((f) => f.id)).toEqual(["R1-1", "R1-2", "R1-3", "C1"]);
    expect(blocks[1]!.counts).toEqual({ open: 2, fixed: 1, dropped: 1 });
  });
});

describe("countsText", () => {
  it("always says open, and the others only when there are some", () => {
    expect(countsText({ open: 2, fixed: 4, dropped: 1 })).toBe("2 open · 4 fixed · 1 dropped");
    expect(countsText({ open: 0, fixed: 3, dropped: 0 })).toBe("0 open · 3 fixed");
    expect(countsText({ open: 1, fixed: 0, dropped: 0 })).toBe("1 open");
  });
});

describe("locationOf", () => {
  it("is file:line, the file alone, or nothing", () => {
    expect(locationOf({ file: "pkg/a.go", line: 42 })).toBe("pkg/a.go:42");
    expect(locationOf({ file: "README.md" })).toBe("README.md");
    expect(locationOf({ line: 3 })).toBe("");
    expect(locationOf({})).toBe("");
  });
});

describe("unstructuredNote", () => {
  it("counts the prose reviews", () => {
    expect(unstructuredNote({ unstructured_reviews: 0 })).toBe("");
    expect(unstructuredNote({ unstructured_reviews: 1 })).toBe("+1 review without structured findings (see Activity)");
    expect(unstructuredNote({ unstructured_reviews: 3 })).toBe("+3 reviews without structured findings (see Activity)");
  });
});

describe("finding details", () => {
  it("writes a history line and a decision line", () => {
    expect(historyLine({ at: "t", author: "advisor", kind: "review", event: "still_open", note: "still leaks" }, "10 Dec 2026 10:00 UTC")).toBe(
      "10 Dec 2026 10:00 UTC · advisor · still open · still leaks",
    );
    expect(historyLine({ at: "t", author: "a", kind: "review", event: "raised" }, "")).toBe("a · raised");
    expect(decisionLine({ decision: "drop", reason: "style only", decided_by: "lead" })).toBe("drop · style only (lead)");
    expect(decisionLine({ decision: "fixed" })).toBe("fixed");
    expect(decisionLine({})).toBe("");
  });
});

describe("reviewCommentSummary", () => {
  const f = (id: string) => ({ id, severity: "nit", summary: "s" });

  it("reads a review as its round, verdict and counts", () => {
    expect(reviewCommentSummary("review", { round: 2, verdict: "CHANGES", findings: [f("R2-1"), f("R2-2"), f("R2-3")] })).toBe("R2 · CHANGES · 3 findings");
    expect(
      reviewCommentSummary("review", { verdict: "APPROVE", findings: [f("R3-1")], confirmed: ["R2-1", { id: "R2-2" }], still_open: ["R2-3"] }),
    ).toBe("R3 · APPROVE · 1 finding · 2 confirmed · 1 still open");
    expect(reviewCommentSummary("code-review", { findings: [f("C1")] })).toBe("1 finding");
  });

  it("reads a triage as its decisions", () => {
    const d = (id: string, decision: string) => ({ id, decision });
    expect(
      reviewCommentSummary("triage", { round: 1, decisions: [d("R1-1", "fix"), d("R1-2", "fix"), d("R1-3", "fix"), d("R1-4", "fix"), d("R1-5", "drop")] }),
    ).toBe("R1 · 4 fix · 1 drop");
    expect(reviewCommentSummary("triage", { decisions: [d("R2-1", "fixed"), d("R2-2", "later")] })).toBe("R2 · 1 fixed");
  });

  it("counts the entries the Go fold counts: objects with an id in findings and decisions, trimmed decisions", () => {
    // A bare string is a valid entry of confirmed and still_open only.
    expect(reviewCommentSummary("review", { findings: ["R1-1", f("R1-2")] })).toBe("R1 · 1 finding");
    expect(reviewCommentSummary("review", { findings: ["R1-1"] })).toBe("");
    expect(reviewCommentSummary("review", { findings: [{ id: " ", severity: "nit" }, f(" R2-1 ")], confirmed: [" R1-1 "] })).toBe("R2 · 1 finding · 1 confirmed");
    expect(reviewCommentSummary("triage", { decisions: ["R1-1", { id: "R1-2", decision: " fix " }, { id: "R1-3", decision: " drop" }] })).toBe(
      "R1 · 1 fix · 1 drop",
    );
  });

  it("is empty for anything that is not a register record", () => {
    expect(reviewCommentSummary("review", { verdict: "APPROVE" })).toBe("");
    expect(reviewCommentSummary("handoff", { findings: [f("R1-1")] })).toBe("");
    expect(reviewCommentSummary("triage", { findings: [f("R1-1")] })).toBe("");
    expect(reviewCommentSummary("review", undefined)).toBe("");
    expect(reviewCommentSummary(undefined, { findings: [] })).toBe("");
  });

  it("is what commentSummary shows for those comments, and leaves a prose review alone", () => {
    expect(commentSummary({ kind: "review", text: "", data: { round: 1, findings: [f("R1-1")] } })).toBe("R1 · 1 finding");
    expect(commentSummary({ kind: "review", text: "\nLooks fine overall." })).toBe("Looks fine overall.");
    expect(commentSummary({ kind: "review", text: "", data: { verdict: "APPROVE" } })).toBe("APPROVE");
  });
});
