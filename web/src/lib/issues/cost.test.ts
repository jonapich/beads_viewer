import { describe, expect, it } from "vitest";
import type { TokenCost, TokenRoleTotals, TokenTotals } from "../api/types";
import { costSplit, countNoun, formatAgentMinutes, formatTokens, fullTokens, roleRows, tokensSummary } from "./cost";
import { commentSummary } from "./detail";

const role = (tokens: number, agents = 1, extra: Partial<TokenRoleTotals> = {}): TokenRoleTotals => ({
  tokens,
  agents,
  unknown_agents: 0,
  tool_uses: 0,
  minutes: 0,
  ...extra,
});

const totals = (tokens: number, agents: number, by_role: Record<string, TokenRoleTotals> = {}): TokenTotals => ({
  ...role(tokens, agents),
  by_role,
});

const cost = (self: TokenTotals, descendants: TokenTotals, issues: number): TokenCost => ({
  self,
  descendants: { ...descendants, issues },
  total: totals(self.tokens + descendants.tokens, self.agents + descendants.agents),
});

describe("formatTokens", () => {
  it("writes a compact figure with three significant digits", () => {
    expect(formatTokens(0)).toBe("0");
    expect(formatTokens(999)).toBe("999");
    expect(formatTokens(1234)).toBe("1.23K");
    expect(formatTokens(12345)).toBe("12.3K");
    expect(formatTokens(999950)).toBe("1M");
    expect(formatTokens(1234567)).toBe("1.23M");
  });

  it("gives the full figure for a tooltip", () => {
    expect(fullTokens(1234567)).toBe("1,234,567 tokens");
  });
});

describe("formatAgentMinutes", () => {
  it("keeps one decimal under 10 and drops a trailing .0", () => {
    expect(formatAgentMinutes(0)).toBe("0 agent-min");
    expect(formatAgentMinutes(0.4)).toBe("0.4 agent-min");
    expect(formatAgentMinutes(3)).toBe("3 agent-min");
    expect(formatAgentMinutes(4.5)).toBe("4.5 agent-min");
  });

  it("rounds to whole minutes from 10", () => {
    expect(formatAgentMinutes(87.2)).toBe("87 agent-min");
    expect(formatAgentMinutes(9.96)).toBe("10 agent-min");
  });
});

describe("countNoun", () => {
  it("pluralises like bd", () => {
    expect(countNoun(1, "agent")).toBe("1 agent");
    expect(countNoun(0, "agent")).toBe("0 agents");
    expect(countNoun(4, "sub-bead")).toBe("4 sub-beads");
  });
});

describe("roleRows", () => {
  it("sorts by tokens then role name, and labels a missing role", () => {
    const t = totals(0, 0, {
      none: role(5),
      coder: role(812000, 2, { tool_uses: 150, minutes: 50 }),
      advisor: role(70),
      alpha: role(70),
    });
    const rows = roleRows(t);
    expect(rows.map((r) => r.role)).toEqual(["coder", "advisor", "alpha", "none"]);
    expect(rows.map((r) => r.label)).toEqual(["coder", "advisor", "alpha", "no role"]);
    expect(rows[0]).toMatchObject({ tokens: 812000, agents: 2, title: "coder: 812,000 tokens · 2 agents · 150 tools · 50 agent-min" });
  });

  it("is empty when no role was recorded", () => {
    expect(roleRows(totals(0, 0))).toEqual([]);
  });
});

describe("costSplit", () => {
  it("is empty for a leaf or when nothing is recorded below", () => {
    expect(costSplit(cost(totals(134000, 2), totals(0, 0), 0))).toBe("");
    expect(costSplit(cost(totals(134000, 2), totals(0, 0), 3))).toBe("");
  });

  it("says all of it is below when this bead has no agent", () => {
    expect(costSplit(cost(totals(0, 0), totals(1100000, 5), 4))).toBe("all from 4 sub-beads");
    expect(costSplit(cost(totals(0, 0), totals(10, 1), 1))).toBe("all from 1 sub-bead");
  });

  it("splits between this bead and the sub-beads", () => {
    expect(costSplit(cost(totals(134000, 2), totals(1100000, 5), 4))).toBe("this bead 134K · 4 sub-beads 1.1M");
  });
});

describe("tokensSummary", () => {
  it("summarises a full record", () => {
    expect(tokensSummary({ agent_type: "coder", agent_id: "a1b2", tokens: 123456, tool_uses: 42, minutes: 12.5 })).toBe(
      "coder · 123K tokens · 42 tools · 12.5 min",
    );
  });

  it("drops the tools and minutes parts when they are missing", () => {
    expect(tokensSummary({ agent_type: "coder", tokens: 900 })).toBe("coder · 900 tokens");
    expect(tokensSummary({ agent_type: "coder", tokens: 900, tool_uses: -1, minutes: "x" })).toBe("coder · 900 tokens");
  });

  it("says there are no figures, with the error when there is one", () => {
    expect(tokensSummary({ agent_type: "coder", tokens: null, error: "no assistant usage in the transcript" })).toBe(
      "coder · no figures · no assistant usage in the transcript",
    );
    expect(tokensSummary({ agent_type: "coder", tokens: null })).toBe("coder · no figures");
    expect(tokensSummary({ agent_type: "coder", tokens: 12.5, error: "  " })).toBe("coder · no figures");
    expect(tokensSummary({ agent_type: "coder", tokens: -3 })).toBe("coder · no figures");
  });

  it("names a record without an agent_type", () => {
    expect(tokensSummary({ tokens: 10 })).toBe("no role · 10 tokens");
    expect(tokensSummary({ agent_type: "  ", tokens: null })).toBe("no role · no figures");
    expect(tokensSummary(undefined)).toBe("no role · no figures");
  });
});

describe("commentSummary with a tokens comment", () => {
  it("uses the tokens summary, not the first string value (the agent_id hash)", () => {
    const data = { agent_id: "9f8e7d6c", agent_type: "coder", tokens: 1234 };
    expect(commentSummary({ kind: "tokens", text: "", data })).toBe("coder · 1.23K tokens");
    // Any other kind keeps the generic path.
    expect(commentSummary({ kind: "handoff", text: "", data })).toBe("9f8e7d6c");
    expect(commentSummary({ text: "", data })).toBe("9f8e7d6c");
  });

  it("keeps the generic path for a tokens comment with no JSON body", () => {
    expect(commentSummary({ kind: "tokens", text: "\nnot json" })).toBe("not json");
  });
});
