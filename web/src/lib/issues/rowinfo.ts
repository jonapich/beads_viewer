// The info cell of an issue row: the state of the bead as small text-only tags. Pure, so it is
// unit-tested; RowInfo.svelte only renders what this returns.
import type { ListItem } from "../api/types";
import { deferDateOf } from "./deferred";
import { shortId } from "./ids";
import { isDisputed } from "./model";

export type InfoTag =
  | { kind: "blocked"; /** How many blockers; 0 when the status says blocked but no blocker is named. */ count: number; title: string }
  | { kind: "deferred"; /** "Dec 6", or "" for a bare snowflake. */ date: string; title: string }
  | { kind: "waiting"; title: string }
  | { kind: "progress" }
  | { kind: "disputed"; text: string; title: string };

export interface InfoOpts {
  /** The prefix the list's ids share, dropped from the id a handed-off dispute names. */
  prefix?: string;
  /** Show "blocked" for the item. False under its blocker in the tree, where the placement already says it. */
  showBlocked?: boolean;
}

/**
 * The tags of a row, in display order: blocked, deferred, waiting, in progress, disputed. A plain open
 * bead has none (its cell stays empty); a closed bead only has the dispute marker. "Ready" is not a tag:
 * the row underlines its title (see isReady).
 */
export function infoTags(item: ListItem, now: number, opts: InfoOpts = {}): InfoTag[] {
  const { prefix = "", showBlocked = true } = opts;
  const tags: InfoTag[] = [];
  if (item.status !== "closed") {
    const blockers = item.blocked_by.length;
    if (showBlocked && ((item.blocked && blockers > 0) || item.status === "blocked")) {
      tags.push({ kind: "blocked", count: blockers, title: blockers > 0 ? `Blocked by ${item.blocked_by.join(", ")}` : "Blocked" });
    }
    const until = deferDateOf(item, now);
    if (until !== null) tags.push({ kind: "deferred", date: until, title: until === "" ? "Deferred" : `Deferred until ${until}` });
    if (item.wait_on) tags.push({ kind: "waiting", title: `Waiting on: ${item.wait_on}` });
    if (item.status === "in_progress") tags.push({ kind: "progress" });
  }
  if (isDisputed(item)) {
    const by = item.signoff === "handed_off" ? item.signoff_resolved_by : undefined;
    tags.push({
      kind: "disputed",
      text: by ? `Disputed → ${shortId(by, prefix)}` : "Disputed",
      title: by ? `Sign-off disputed; waiting on ${by}` : "Sign-off disputed, not handled yet",
    });
  }
  return tags;
}

/** An open, unblocked, actionable bead (not an epic): its row title is underlined in green instead of carrying a tag. */
export function isReady(item: Pick<ListItem, "ready" | "status" | "issue_type">): boolean {
  return item.ready && item.status === "open" && item.issue_type !== "epic";
}
