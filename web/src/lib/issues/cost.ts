// Agent token cost on the bead detail (beads-zun.13): the formatting of the
// token_cost block (pkg/agentdesk/tokens.go, the shape of `bd comments --tokens --json`)
// and the one-line summary of a kind `tokens` comment.

import type { TokenCost, TokenTotals } from "../api/types";

const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumSignificantDigits: 3 });
const grouped = new Intl.NumberFormat("en-US");

/** A token count, compact: 0 -> "0", 999 -> "999", 1234 -> "1.23K", 12345 -> "12.3K", 1234567 -> "1.23M". */
export function formatTokens(n: number): string {
  return compact.format(n);
}

/** The full figure for a tooltip: "1,234,567 tokens". */
export function fullTokens(n: number): string {
  return `${grouped.format(n)} tokens`;
}

/** Agent minutes: one decimal under 10 (a trailing ".0" dropped), whole above: "4.5 agent-min", "3 agent-min", "87 agent-min". */
export function formatAgentMinutes(m: number): string {
  if (m < 10) return `${m.toFixed(1).replace(/\.0$/, "")} agent-min`;
  return `${Math.round(m)} agent-min`;
}

/** "1 agent", "2 agents" (bd's countNoun). */
export function countNoun(n: number, noun: string): string {
  return n === 1 ? `${n} ${noun}` : `${n} ${noun}s`;
}

export interface RoleRow {
  /** The by_role key: the agent_type, or "none" for a record without one. */
  role: string;
  label: string;
  tokens: number;
  agents: number;
  /** The row's tooltip: every figure of the role. */
  title: string;
}

/** The per-role rows, most tokens first, then by role name (bd's text report). */
export function roleRows(t: TokenTotals): RoleRow[] {
  return Object.entries(t.by_role)
    .map(([role, r]) => ({
      role,
      label: role === "none" ? "no role" : role,
      tokens: r.tokens,
      agents: r.agents,
      title: `${role === "none" ? "no role" : role}: ${fullTokens(r.tokens)} · ${countNoun(r.agents, "agent")} · ${countNoun(r.tool_uses, "tool")} · ${formatAgentMinutes(r.minutes)}`,
    }))
    .sort((a, b) => b.tokens - a.tokens || (a.role < b.role ? -1 : a.role > b.role ? 1 : 0));
}

/**
 * Where the cost sits when part of it is in sub-beads: "" for a leaf or when nothing is recorded
 * below, "all from 4 sub-beads", else "this bead 134K · 4 sub-beads 1.1M". The sub-bead count is
 * every descendant read, not only those with records (bd's "incl. N descendants").
 */
export function costSplit(c: TokenCost): string {
  if (c.descendants.agents === 0) return "";
  const subs = countNoun(c.descendants.issues, "sub-bead");
  if (c.self.agents === 0) return `all from ${subs}`;
  return `this bead ${formatTokens(c.self.tokens)} · ${subs} ${formatTokens(c.descendants.tokens)}`;
}

/**
 * The one line of a collapsed kind `tokens` comment: "coder · 123K tokens · 42 tools · 12.5 min",
 * or "coder · no figures" with the error when the record carries no usable token figure.
 */
export function tokensSummary(data: Record<string, unknown> | undefined): string {
  const d = data ?? {};
  const type = typeof d["agent_type"] === "string" ? d["agent_type"].trim() : "";
  const role = type || "no role";
  const tokens = d["tokens"];
  if (typeof tokens === "number" && Number.isInteger(tokens) && tokens >= 0) {
    const parts = [role, `${formatTokens(tokens)} tokens`];
    const tools = d["tool_uses"];
    if (typeof tools === "number" && tools >= 0) parts.push(countNoun(tools, "tool"));
    const minutes = d["minutes"];
    if (typeof minutes === "number" && minutes >= 0) parts.push(`${minutes} min`);
    return parts.join(" · ");
  }
  const err = d["error"];
  return typeof err === "string" && err.trim() !== "" ? `${role} · no figures · ${err.trim()}` : `${role} · no figures`;
}
