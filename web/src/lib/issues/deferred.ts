// Deferred beads in the UI: the "deferred" pill every list shows, and the choice the Defer button of the
// agent desk offers. Pure, so it is unit-tested; the components only render what these return.
import type { DeferRequest, IssueDetail, ListItem } from "../api/types";
import { deferredNow } from "./model";
import { utf8Length } from "./writes";

/** The longest reason the server takes, in UTF-8 bytes (pkg/api maxDeferReason). */
export const MAX_DEFER_REASON = 500;

/** "Dec 6", or "Dec 6, 2027" when the date is not in the year of `now`. "" when `iso` does not parse. */
export function deferDate(iso: string, now: number): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const sameYear = new Date(t).getFullYear() === new Date(now).getFullYear();
  return new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
}

/**
 * The text of the "deferred" pill: "deferred", with the date when the bead is set aside until one
 * that is still ahead ("deferred · Dec 6"). A date that has passed is left out: the tracker reopens
 * the bead on its next read.
 */
export function deferPillText(until: string | undefined, now: number): string {
  if (until && deferredNow({ defer_until: until }, now)) return `deferred · ${deferDate(until, now)}`;
  return "deferred";
}

/** The pill text of a list item, or null when it is not deferred (a closed bead never is). */
export function deferPillOf(item: Pick<ListItem, "status" | "defer_until">, now: number): string | null {
  if (item.status === "closed") return null;
  return item.status === "deferred" || deferredNow(item, now) ? deferPillText(item.defer_until, now) : null;
}

/**
 * What the snowflake entry of the priority popover offers: "defer" (open the Defer choice), "undefer"
 * (the bead is deferred: bring it back), or null (a closed bead, or a tracker that takes no writes).
 */
export function deferEntry(item: Pick<ListItem, "status" | "defer_until">, now: number, writes: boolean): "defer" | "undefer" | null {
  if (!writes || item.status === "closed") return null;
  return deferPillOf(item, now) === null ? "defer" : "undefer";
}

/**
 * What the info tag of a row shows for a deferred bead: the date it comes back ("Dec 6"), "" when it has
 * none ahead (deferred until undeferred), null when the bead is not deferred.
 */
export function deferDateOf(item: Pick<ListItem, "status" | "defer_until">, now: number): string | null {
  if (deferPillOf(item, now) === null) return null;
  return item.defer_until && deferredNow(item, now) ? deferDate(item.defer_until, now) : "";
}

/** The reason recorded with a bead's deferral (its defer_reason metadata), or "". */
export function deferReasonOf(d: Pick<IssueDetail, "metadata">): string {
  const r = d.metadata?.["defer_reason"];
  return typeof r === "string" ? r.trim() : "";
}

/**
 * The notice of a deferred bead's page and pane: "Deferred until Dec 6: after the demo.", with the
 * parts that are missing left out. "" when the bead is not deferred.
 */
export function deferNotice(d: Pick<IssueDetail, "status" | "defer_until" | "metadata">, now: number): string {
  const pill = deferPillOf(d, now);
  if (pill === null) return "";
  const until = d.defer_until && pill.includes("·") ? ` until ${deferDate(d.defer_until, now)}` : "";
  const reason = deferReasonOf(d).replace(/[.\s]+$/, "");
  return `Deferred${until}${reason ? `: ${reason}` : ""}.`;
}

/** What the Defer form offers: no date, a week, or a day picked. */
export type DeferChoice = "icebox" | "week" | "date";

export const DEFER_CHOICES: ReadonlyArray<{ value: DeferChoice; label: string; hint: string }> = [
  { value: "icebox", label: "Until I undefer", hint: "No date: it stays set aside until you undefer it." },
  { value: "week", label: "One week", hint: "It comes back by itself in a week." },
  { value: "date", label: "A date", hint: "It comes back by itself on that day." },
];

const pad = (n: number): string => String(n).padStart(2, "0");

/** The local calendar day `days` after `now`, as the YYYY-MM-DD an <input type="date"> takes. */
export function localDay(now: number, days = 0): string {
  const d = new Date(now);
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export type DeferInput = { ok: true; request: DeferRequest } | { ok: false; error: string };

/**
 * The request the Defer form sends. A picked day must be later than today (the server refuses the
 * rest, and bd would reopen the bead at once); the reason is trimmed and left out when blank.
 */
export function deferRequest(choice: DeferChoice, date: string, reason: string, now: number): DeferInput {
  const why = reason.trim();
  if (utf8Length(why) > MAX_DEFER_REASON) return { ok: false, error: `The reason is longer than ${MAX_DEFER_REASON} bytes.` };
  const withReason = (r: DeferRequest): DeferInput => ({ ok: true, request: why === "" ? r : { ...r, reason: why } });
  if (choice === "icebox") return withReason({});
  if (choice === "week") return withReason({ until: "+7d" });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, error: "Pick the day it comes back." };
  // Both are YYYY-MM-DD: they compare as text.
  if (date <= localDay(now)) return { ok: false, error: "Pick a day after today." };
  return withReason({ until: date });
}
