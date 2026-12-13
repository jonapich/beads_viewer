// Pure rules of the agent desk (views/Desk.svelte): the tabs, the rows of the lists, how a
// list keeps handled rows in place across a reload, and where the selection moves after a
// write. Everything the view decides from the API data lives here so it is unit-tested.
import type {
  ApprovalResponse,
  DecisionInfo,
  DecisionOption,
  InboxResponse,
  Link,
  PipelineResponse,
  PipelineRow,
  SignoffResponse,
  SliceMetrics,
} from "../api/types";
import { relTime } from "../issues/detail";

/**
 * The desk's tabs, in order: the four question tabs, the two gates (approval of new work, sign-off
 * of finished work), then the two tables you only look at.
 */
export const DESK_TABS = ["decision", "spec", "design", "playtest", "approval", "signoff", "pipeline", "metrics"] as const;
export type DeskTab = (typeof DESK_TABS)[number];

export const TAB_LABEL: Record<DeskTab, string> = {
  decision: "Decision",
  spec: "Spec",
  design: "Design",
  playtest: "Playtest",
  approval: "Approval",
  signoff: "Sign-off",
  pipeline: "Pipeline",
  metrics: "Metrics",
};

/** The question tabs: one per category of /api/v1/inbox (needs-decision, -spec, -design, -playtest). */
export type QuestionTab = "decision" | "spec" | "design" | "playtest";
export const QUESTION_TABS: readonly QuestionTab[] = ["decision", "spec", "design", "playtest"];

/** The tabs that list rows to act on, which share one list and pane; the others are read-only tables. */
export type ListTab = QuestionTab | "approval" | "signoff";
/** Every list tab, in tab order. */
export const LIST_TABS: readonly ListTab[] = DESK_TABS.filter((t): t is ListTab => isListTab(t));

export function isQuestionTab(tab: DeskTab): tab is QuestionTab {
  return tab === "decision" || tab === "spec" || tab === "design" || tab === "playtest";
}

export function isListTab(tab: DeskTab): tab is ListTab {
  return isQuestionTab(tab) || tab === "approval" || tab === "signoff";
}

/** The tab named by ?tab=, or null when it is absent or unknown (an old ?tab=inbox link included). */
export function parseTab(raw: string | null | undefined): DeskTab | null {
  return (DESK_TABS as readonly string[]).includes(raw ?? "") ? (raw as DeskTab) : null;
}

/**
 * The tab the desk opens on when the URL names none: the first list tab, in tab order, with
 * something to do (a count above 0); the Decision tab when every count is 0 or not known yet.
 * The counts leave out waiting questions.
 */
export function defaultTab(counts: Readonly<Record<ListTab, number | null>>): DeskTab {
  return LIST_TABS.find((t) => (counts[t] ?? 0) > 0) ?? "decision";
}

export type RowKind = QuestionTab | "approval" | "signoff";

/** The chip of a row and of a pane head. */
export const KIND_LABEL: Record<RowKind, string> = {
  decision: "Decision",
  spec: "Spec",
  design: "Design",
  playtest: "Playtest",
  approval: "Approval",
  signoff: "Sign-off",
};

/** One row of a desk list, from an inbox item, a pending approval or a pending sign-off. */
export interface DeskRow {
  id: string;
  title: string;
  kind: RowKind;
  priority: number;
  /** A decision or design bead with something to judge. (A spec or playtest question is ready by default, so it says nothing.) */
  ready: boolean;
  /**
   * The agent owes the user something first, or the user answered and the agent has not acted yet.
   * Never set together with `deferred`: a deferred question sits in the Deferred section whatever it waits on.
   */
  waiting: boolean;
  /** The user set the question aside (bd defer): it sits in the Deferred section, out of the counts, and Skip passes over it. */
  deferred?: boolean;
  /** For a deferred question set aside until a date: when it comes back (an RFC 3339 instant). */
  deferUntil?: string;
  /** For a deferred question: the reason the user gave. */
  deferReason?: string;
  /** For a waiting question: what it waits for (the note). */
  waitingOn?: string;
  /** For a waiting question with a recorded wait: the link kind it waits for (wait.on: mock, capture, build, ...). */
  waitKind?: string;
  /** For a waiting question with a recorded wait: when the wait was set (an RFC 3339 instant). */
  waitAt?: string;
  /** The question waits because the user already answered it and the agent has not acted yet. */
  answered?: boolean;
  /** Links on the bead (inbox rows). */
  links: number;
  /** When it was last updated (inbox), created (approval) or closed (sign-off); an RFC 3339 instant. */
  at?: string;
  /** Approval rows: the issue type (task, bug, ...). */
  issueType?: string;
  /** Approval rows: who created the bead. */
  createdBy?: string;
  /** A sign-off row whose bead carries no `bd-kind: signoff` comment. */
  noNote: boolean;
}

/** The rows of one epic, in the server's order. */
export interface DeskGroup {
  /** Epic id; "" for beads with no epic. */
  epic: string;
  title?: string;
  rows: DeskRow[];
}

/**
 * The rows of one question tab: the inbox items of that category, grouped by epic in the server's
 * order (waiting ones, then deferred ones, last, as the server sorts them). A group left empty is
 * dropped. A deferred item is neither ready nor waiting: the user set it aside.
 */
export function questionGroups(resp: InboxResponse, category: QuestionTab): DeskGroup[] {
  return resp.groups
    .map((g) => ({
      epic: g.epic,
      ...(g.epic_title ? { title: g.epic_title } : {}),
      rows: g.items
        .filter((it) => it.category === category)
        .map(
          (it): DeskRow => ({
            id: it.id,
            title: it.title,
            kind: category,
            priority: it.priority,
            ready: it.ready_to_judge && !it.deferred && (category === "decision" || category === "design"),
            waiting: it.waiting && !it.deferred,
            ...(it.deferred ? { deferred: true } : {}),
            ...(it.deferred && it.defer_until ? { deferUntil: it.defer_until } : {}),
            ...(it.deferred && it.defer_reason ? { deferReason: it.defer_reason } : {}),
            ...(it.waiting_on ? { waitingOn: it.waiting_on } : {}),
            ...(it.wait?.on ? { waitKind: it.wait.on } : {}),
            ...(it.wait?.at ? { waitAt: it.wait.at } : {}),
            ...(it.answer ? { answered: true } : {}),
            links: it.links?.length ?? 0,
            at: it.updated_at,
            noNote: false,
          }),
        ),
    }))
    .filter((g) => g.rows.length > 0);
}

/** The items of each question category the user can act on now (waiting and deferred ones left out): the tab totals. */
export function questionCounts(resp: InboxResponse): Record<QuestionTab, number> {
  const out: Record<QuestionTab, number> = { decision: 0, spec: 0, design: 0, playtest: 0 };
  for (const g of resp.groups) {
    for (const it of g.items) {
      if (!it.waiting && !it.deferred && (QUESTION_TABS as readonly string[]).includes(it.category)) out[it.category as QuestionTab]++;
    }
  }
  return out;
}

export function signoffGroups(resp: SignoffResponse): DeskGroup[] {
  return resp.groups.map((g) => ({
    epic: g.epic,
    ...(g.epic_title ? { title: g.epic_title } : {}),
    rows: g.items.map((it) => ({
      id: it.id,
      title: it.title,
      kind: "signoff" as const,
      priority: it.priority,
      ready: false,
      waiting: false,
      links: it.links?.length ?? 0,
      ...(it.closed_at ? { at: it.closed_at } : {}),
      noNote: !it.has_signoff_comment,
    })),
  }));
}

export function approvalGroups(resp: ApprovalResponse): DeskGroup[] {
  return resp.groups.map((g) => ({
    epic: g.epic,
    ...(g.epic_title ? { title: g.epic_title } : {}),
    rows: g.items.map((it): DeskRow => {
      // Sent back to the agent: the ball is with the agent, so the row waits (unless the user set it aside).
      const back = it.state === "changes_requested" && !it.deferred;
      const waitAt = it.wait?.at ?? it.changes_at;
      return {
        id: it.id,
        title: it.title,
        kind: "approval" as const,
        priority: it.priority,
        ready: false,
        waiting: back,
        ...(it.deferred ? { deferred: true } : {}),
        ...(it.deferred && it.defer_until ? { deferUntil: it.defer_until } : {}),
        ...(it.deferred && it.defer_reason ? { deferReason: it.defer_reason } : {}),
        // The user's words stay the row text. A bead sent back to wait for an artifact (or one the agent put
        // a wait on) shows that kind in the chip; without a wait it is "changes".
        ...(back && it.changes_note ? { waitingOn: it.changes_note } : {}),
        ...(back && waitAt ? { waitAt } : {}),
        ...(back ? { waitKind: it.wait?.on || "changes" } : {}),
        links: it.links?.length ?? 0,
        at: it.created_at,
        issueType: it.issue_type,
        ...(it.created_by ? { createdBy: it.created_by } : {}),
        noNote: false,
      };
    }),
  }));
}

/** How long a handled row stays in the list, muted, before it leaves (whoever handled it). */
export const LINGER_MS = 2000;

/** What happened to a row this visit: the user did it here, or it left the list without a write from this desk. */
export type OutcomeKind = "answered" | "approved" | "disputed" | "rejected" | "deferred" | "changes" | "elsewhere";
export interface Outcome {
  kind: OutcomeKind;
  /** For an answer: what was posted, as "(b) keep the cart". */
  note?: string;
  /** For "elsewhere": the list tab the row left (see returnedIds). */
  tab?: string;
}
export type Outcomes = ReadonlyMap<string, Outcome>;

export const OUTCOME_LABEL: Record<OutcomeKind, string> = {
  answered: "Answered",
  approved: "Approved",
  disputed: "Disputed",
  rejected: "Rejected",
  deferred: "Deferred",
  changes: "Changes requested",
  elsewhere: "Handled elsewhere",
};

/** Every row in display order. */
export function flatRows(groups: readonly DeskGroup[]): DeskRow[] {
  return groups.flatMap((g) => g.rows);
}

/**
 * The keys of a list after a reload, keeping the order on show: every key of `prev` that is still
 * in `incoming` or in `keep`, in its old place, then each key that is new in `incoming` inserted
 * right after the nearest key before it in `incoming` that is already placed (else first). Nothing
 * that was on show moves, and a new key lands where the server's sort puts it.
 */
function mergeKeys(prev: readonly string[], incoming: readonly string[], keep: ReadonlySet<string>): string[] {
  const listed = new Set(incoming);
  const out = prev.filter((k) => listed.has(k) || keep.has(k));
  const placed = new Set(out);
  incoming.forEach((k, i) => {
    if (placed.has(k)) return;
    let at = 0;
    for (let j = i - 1; j >= 0; j--) {
      const idx = out.indexOf(incoming[j] as string);
      if (idx >= 0) {
        at = idx + 1;
        break;
      }
    }
    out.splice(at, 0, k);
    placed.add(k);
  });
  return out;
}

/**
 * The list to show after a reload. The order is the one already on show: rows and epic groups keep
 * their places, whatever order the server now sends (a row's priority or readiness changing, or a
 * group growing, never reshuffles the list). Only what is new is placed by the server's order,
 * after the nearest row (or group) before it that is already on show, so it lands at its sorted
 * spot without moving the rest. The first load (empty `prev`) is the server's order: that is how
 * a page reload (F5) re-sorts the list.
 *
 * Every row that was on show and is in `pinned` but has left the server's list is kept: a bead
 * that was just handled stays in its place (muted by the view) while it lingers. Pin a row when
 * the write is sent, not when it is answered: the server reloads and announces the change before
 * it answers the request, so a refetch can arrive first, and an unpinned row would be dropped for
 * good. A row that left and is not pinned drops out (see departedIds).
 */
export function reconcile(prev: readonly DeskGroup[], incoming: readonly DeskGroup[], pinned: ReadonlySet<string>): DeskGroup[] {
  const listed = new Set(incoming.flatMap((g) => g.rows.map((r) => r.id)));
  // A pinned row that the server still lists is placed by its listing, wherever that now is.
  const gone = new Set([...pinned].filter((id) => !listed.has(id)));
  const prevByEpic = new Map(prev.map((g) => [g.epic, g]));
  const incomingByEpic = new Map(incoming.map((g) => [g.epic, g]));
  // A group stays while it lists rows or still holds a handled row that has left the list.
  const holdsGone = new Set(prev.filter((g) => g.rows.some((r) => gone.has(r.id))).map((g) => g.epic));
  const epics = mergeKeys(
    prev.map((g) => g.epic),
    incoming.map((g) => g.epic),
    holdsGone,
  );
  return epics.map((epic) => {
    const inc = incomingByEpic.get(epic);
    const old = prevByEpic.get(epic);
    const fresh = new Map((inc?.rows ?? []).map((r) => [r.id, r]));
    const kept = new Map((old?.rows ?? []).map((r) => [r.id, r]));
    const title = inc?.title ?? old?.title;
    const order = mergeKeys(
      (old?.rows ?? []).map((r) => r.id),
      (inc?.rows ?? []).map((r) => r.id),
      gone,
    );
    return { epic, ...(title ? { title } : {}), rows: order.map((id) => (fresh.get(id) ?? kept.get(id)) as DeskRow) };
  });
}

/**
 * The rows that were on show and are not in the new list although this desk did not write them
 * (not pinned): answered or signed off in the drawer, on the issue page or with bd. The view marks
 * them handled elsewhere and lets them linger like any handled row. Empty on the first load.
 * `stillAwaiting` names rows the server lists in another tab of the same response (a bead whose
 * label changed from needs-spec to needs-design): they moved, they did not leave the queue.
 */
export function departedIds(
  prev: readonly DeskGroup[],
  incoming: readonly DeskGroup[],
  pinned: ReadonlySet<string>,
  stillAwaiting: ReadonlySet<string> = new Set(),
): string[] {
  if (prev.length === 0) return [];
  const listed = new Set(flatRows(incoming).map((r) => r.id));
  return flatRows(prev)
    .map((r) => r.id)
    .filter((id) => !listed.has(id) && !pinned.has(id) && !stillAwaiting.has(id));
}

/**
 * The rows of tab `tab` that were marked handled elsewhere when they left it and that the server
 * lists there again. They never left the queue for good: a bead mid-way through an agent's label
 * rewrite (needs-spec removed, then put back) is absent from one snapshot and back in the next. The
 * view drops their mark so they read as the awaiting rows they are, updated in place.
 */
export function returnedIds(tab: string, incoming: readonly DeskGroup[], outcomes: Outcomes): string[] {
  return flatRows(incoming)
    .map((r) => r.id)
    .filter((id) => {
      const o = outcomes.get(id);
      return o?.kind === "elsewhere" && o.tab === tab;
    });
}

/** The list without row `id`; a group left empty goes with it. */
export function removeRow(groups: readonly DeskGroup[], id: string): DeskGroup[] {
  return groups.map((g) => ({ ...g, rows: g.rows.filter((r) => r.id !== id) })).filter((g) => g.rows.length > 0);
}

/** Rows the user has not handled this visit. */
export function unhandledCount(groups: readonly DeskGroup[], outcomes: Outcomes): number {
  return flatRows(groups).filter((r) => !outcomes.has(r.id)).length;
}

/**
 * Unhandled rows that are neither waiting nor deferred: what a tab's count shows (a waiting question
 * is not work for the user yet, a deferred one is work the user put off).
 */
export function openCount(groups: readonly DeskGroup[], outcomes: Outcomes): number {
  return flatRows(groups).filter((r) => sectionOf(r) === "ready" && !outcomes.has(r.id)).length;
}

/** Unhandled rows ready to judge, for a group header or the summary line. */
export function readyCount(rows: readonly DeskRow[], outcomes: Outcomes): number {
  return rows.filter((r) => r.ready && !outcomes.has(r.id)).length;
}

/** The part of a list tab a row is in: the main list, or one of the collapsed sections under it. */
export type Section = "ready" | "waiting" | "deferred";

/** The section of a row: deferred beats waiting (the user set the question aside whatever it waits on). */
export function sectionOf(row: Pick<DeskRow, "waiting" | "deferred">): Section {
  return row.deferred ? "deferred" : row.waiting ? "waiting" : "ready";
}

/**
 * The rows a list tab splits into: the ready ones, then the waiting ones (a question the agent still
 * owes something for, or one the user answered), then the deferred ones (set aside by the user). All
 * keep the epic grouping and the order of `groups`; a group with no row in a section is left out of it.
 */
export function splitSections(groups: readonly DeskGroup[]): Record<Section, DeskGroup[]> {
  const side = (section: Section): DeskGroup[] =>
    groups.map((g) => ({ ...g, rows: g.rows.filter((r) => sectionOf(r) === section) })).filter((g) => g.rows.length > 0);
  return { ready: side("ready"), waiting: side("waiting"), deferred: side("deferred") };
}

/** The ready and the waiting rows of splitSections (a deferred row is in neither). */
export function splitWaiting(groups: readonly DeskGroup[]): { ready: DeskGroup[]; waiting: DeskGroup[] } {
  const { ready, waiting } = splitSections(groups);
  return { ready, waiting };
}

/**
 * The rows a move walks: the rows of the section the move starts from (the ready ones when it starts
 * from no row or from one that is not listed), so Skip and the move after an answer stay on their side
 * of the Waiting and Deferred headers.
 */
function walkRows(groups: readonly DeskGroup[], current: string | null): DeskRow[] {
  const rows = flatRows(groups);
  const from = current === null ? undefined : rows.find((r) => r.id === current);
  const section: Section = from ? sectionOf(from) : "ready";
  return rows.filter((r) => sectionOf(r) === section);
}

/** The first ready row not handled yet, or null. */
export function firstUnhandled(groups: readonly DeskGroup[], outcomes: Outcomes): string | null {
  return walkRows(groups, null).find((r) => !outcomes.has(r.id))?.id ?? null;
}

/**
 * Where the selection goes after `current` was handled: the next row below it that is not
 * handled, else the nearest one above it, else null (nothing is left to do). It walks the ready
 * rows, or the waiting rows when `current` is one.
 */
export function nextUnhandled(groups: readonly DeskGroup[], current: string, outcomes: Outcomes): string | null {
  const rows = walkRows(groups, current);
  const at = rows.findIndex((r) => r.id === current);
  const after = rows.slice(at + 1).find((r) => !outcomes.has(r.id));
  if (after) return after.id;
  const before = rows
    .slice(0, Math.max(at, 0))
    .reverse()
    .find((r) => !outcomes.has(r.id));
  return before?.id ?? null;
}

export interface Selection {
  /** The id the pane shows; null when the list is empty. */
  id: string | null;
  /** The URL names an id that is not in the list (it was answered elsewhere, or never was). */
  vanished: boolean;
}

/**
 * The selected row for ?id=: the one named when listed; one that is not listed stays named and
 * is flagged as vanished (the pane says so and offers the next item); with none named, the
 * first ready row not handled, else the first ready row (a tab with nothing but waiting or deferred
 * rows selects none: they sit under a collapsed header).
 */
export function selectionFor(groups: readonly DeskGroup[], outcomes: Outcomes, wanted: string | null): Selection {
  const rows = flatRows(groups);
  if (wanted) return { id: wanted, vanished: !rows.some((r) => r.id === wanted) };
  return { id: firstUnhandled(groups, outcomes) ?? walkRows(groups, null)[0]?.id ?? null, vanished: false };
}

/** The link kinds a ready question is judged against, most wanted first. */
const JUDGE_KINDS = ["mock", "capture", "artifact", "build"] as const;

/**
 * The link a ready question is judged against: a mock, else a capture, else an artifact, else a
 * build. On the Playtest tab the build comes first (the user plays it).
 */
export function judgeLink(links: readonly Link[], tab?: DeskTab): Link | undefined {
  const kinds = tab === "playtest" ? ["build", ...JUDGE_KINDS.filter((k) => k !== "build")] : JUDGE_KINDS;
  for (const kind of kinds) {
    const hit = links.find((l) => l.kind === kind);
    if (hit) return hit;
  }
  return undefined;
}

/** A link target a browser can open (a build can also be a file path or a commit hash). */
export function isWebUrl(url: string): boolean {
  return /^https?:\/\//i.test(url);
}

/** The wait-kind chip of a waiting row: "answered" once the user spoke, else the awaited link kind (guessed from the note when none is recorded). */
export function waitChip(row: Pick<DeskRow, "answered" | "waitKind" | "waitingOn">): string {
  if (row.answered) return "answered";
  if (row.waitKind) return row.waitKind;
  return /\b(mock|capture|build|artifact)/i.exec(row.waitingOn ?? "")?.[1]?.toLowerCase() ?? "waiting";
}

export const withArticle = (word: string): string => `${/^[aeiou]/i.test(word) ? "an" : "a"} ${word}`;

/**
 * The info notice of a waiting question's pane: "Waiting on a mock: <note>. Set by <by> <age>. You
 * can still answer." Parts that are missing are left out; an answered question says so instead.
 */
export function waitNotice(d: Pick<DecisionInfo, "waiting_on" | "wait" | "answer">, now: number): string {
  if (d.answer) {
    const when = relTime(d.answer.at, now);
    return `You answered${when ? ` ${when}` : ""} and the agent has not acted on it yet. You can still answer.`;
  }
  const w = d.wait;
  if (!w) return `Waiting on: ${d.waiting_on ?? "the agent"}. You can still answer.`;
  const note = (w.note ?? "").trim().replace(/[.\s]+$/, "");
  const age = w.at ? relTime(w.at, now) : "";
  const set = [w.by, age].filter((p) => !!p).join(" ");
  return `Waiting on ${withArticle(w.on)}${note ? `: ${note}` : ""}.${set ? ` Set${w.by ? " by" : ""} ${set}.` : ""} You can still answer.`;
}

/** "(b) keep the cart", "(b) keep the cart — note" or the free text: what an answer posted. */
export function answerSummary(options: readonly DecisionOption[], picked: string, text: string): string {
  // Only an option the user picked: the recommended one is not pre-selected.
  const opt = options.find((o) => o.key === picked);
  const note = text.trim();
  if (opt && note !== "") return `(${opt.key}) ${opt.text} — ${note}`;
  if (opt) return `(${opt.key}) ${opt.text}`;
  return note;
}

/** A description of more lines or characters than this starts collapsed in the pane. */
const CLAMP_LINES = 6;
const CLAMP_CHARS = 600;

export function isLongText(text: string): boolean {
  return text.split("\n").length > CLAMP_LINES || text.length > CLAMP_CHARS;
}

/** The summary line's wording for a list tab: "2 decisions await you", "1 design to review", "3 playtests". */
export function listPartText(tab: ListTab, n: number): string {
  const one = n === 1;
  switch (tab) {
    case "decision":
      return one ? "decision awaits you" : "decisions await you";
    case "spec":
      return one ? "spec to define" : "specs to define";
    case "design":
      return one ? "design to review" : "designs to review";
    case "playtest":
      return one ? "playtest" : "playtests";
    case "approval":
      return one ? "bead awaits approval" : "beads await approval";
    case "signoff":
      return one ? "sign-off pending" : "sign-offs pending";
  }
}

/** The empty state of each list tab: heading and body. */
export const EMPTY_STATE: Record<ListTab, { heading: string; body: string }> = {
  decision: { heading: "No decision awaits you", body: "No open bead carries needs-decision." },
  spec: { heading: "No spec to define", body: "No open bead carries needs-spec." },
  design: { heading: "No design to review", body: "No open bead carries needs-design." },
  playtest: { heading: "Nothing to playtest", body: "No open bead carries needs-playtest." },
  approval: { heading: "Nothing awaits approval", body: "No open bead carries needs-approval." },
  signoff: { heading: "No sign-offs pending", body: "No closed bead is waiting for your sign-off." },
};

/** The accessible name of each tab's list. */
export const LIST_LABEL: Record<ListTab, string> = {
  decision: "Decisions",
  spec: "Specs",
  design: "Designs",
  playtest: "Playtests",
  approval: "Pending approvals",
  signoff: "Pending sign-offs",
};

export interface SummaryPart {
  /** The count in bold; null for a part that is only words. */
  n: number | null;
  text: string;
  /** The tab it links to; null for a part that is not a link. */
  tab: DeskTab | null;
}

/**
 * The parts of the page's summary line; each links to its tab. One part for each list tab with
 * something in it, in tab order (the counts leave out waiting questions); "Nothing awaits you" when
 * every list tab is empty. The pipeline's part comes last, once it has loaded.
 */
export function summaryParts(c: {
  counts: Readonly<Record<ListTab, number>>;
  /** The claimed work, once the pipeline has loaded. */
  pipeline?: { total: number; stale: number } | null;
}): SummaryPart[] {
  const parts: SummaryPart[] = [];
  for (const t of LIST_TABS) {
    const n = c.counts[t];
    if (n > 0) parts.push({ n, text: listPartText(t, n), tab: t });
  }
  if (parts.length === 0) parts.push({ n: null, text: "Nothing awaits you", tab: null });
  if (c.pipeline) {
    parts.push({ n: c.pipeline.total, text: c.pipeline.stale > 0 ? `in progress (${c.pipeline.stale} stale)` : "in progress", tab: "pipeline" });
  }
  return parts;
}

/** The counts the nav badge adds up (all optional: an older server sends no `questions`). */
interface BadgeCounts {
  questions?: Partial<Record<QuestionTab | "waiting", number>>;
  approval_pending?: number;
  signoff_pending?: number;
}

/** Each thing the badge counts, in tab order, with its singular and plural noun. */
function badgeParts(c: BadgeCounts | null | undefined): Array<{ n: number; one: string; many: string }> {
  const q = c?.questions;
  return [
    { n: q?.decision ?? 0, one: "decision", many: "decisions" },
    { n: q?.spec ?? 0, one: "spec", many: "specs" },
    { n: q?.design ?? 0, one: "design", many: "designs" },
    { n: q?.playtest ?? 0, one: "playtest", many: "playtests" },
    { n: c?.approval_pending ?? 0, one: "approval", many: "approvals" },
    { n: c?.signoff_pending ?? 0, one: "sign-off", many: "sign-offs" },
  ];
}

/**
 * What the nav badge counts: the questions the user can act on now (waiting ones left out), the
 * approvals and the sign-offs; 0 until /meta has arrived.
 */
export function badgeCount(c: BadgeCounts | null | undefined): number {
  return badgeParts(c).reduce((sum, p) => sum + p.n, 0);
}

/** The badge's tooltip, the parts above 0: "2 decisions · 1 design · 3 sign-offs"; "Nothing awaits you" when there are none. */
export function badgeTitle(c: BadgeCounts | null | undefined): string {
  const parts = badgeParts(c)
    .filter((p) => p.n > 0)
    .map((p) => `${p.n} ${p.n === 1 ? p.one : p.many}`);
  return parts.length > 0 ? parts.join(" · ") : "Nothing awaits you";
}
// ---- Pipeline

/** Server stage order (agentdesk.Stages); a stage outside it sorts after these, "unstaged" last. */
const STAGE_ORDER = ["scout", "plan", "fx", "code", "test", "review", "verify", "done"];

/** The pipeline's per-stage counts in stage order: known stages first, then others by name, "unstaged" last. */
export function stageCounts(byStage: Readonly<Record<string, number>>): Array<{ stage: string; n: number }> {
  const rank = (s: string): number => (s === "unstaged" ? STAGE_ORDER.length + 1 : STAGE_ORDER.includes(s) ? STAGE_ORDER.indexOf(s) : STAGE_ORDER.length);
  return Object.entries(byStage)
    .filter(([, n]) => n > 0)
    .map(([stage, n]) => ({ stage, n }))
    .sort((a, b) => rank(a.stage) - rank(b.stage) || a.stage.localeCompare(b.stage));
}

/** "2h", "12m", "1h05m", "3d" until `iso` from `now`; "" when it is not in the future or does not parse. */
export function timeLeft(iso: string, now: number): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t) || t <= now) return "";
  const m = Math.max(1, Math.floor((t - now) / 60000));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return m % 60 === 0 ? `${h}h` : `${h}h${String(m % 60).padStart(2, "0")}m`;
  return `${Math.floor(h / 24)}d`;
}

export interface PipelineFlag {
  /** "stale": drawn as a warning tag; "lease": faint text; "": nothing to say. */
  tone: "stale" | "lease" | "";
  text: string;
}

/** The Flag column of a pipeline row: the stale reason, else the time left on a live lease. */
export function pipelineFlag(row: Pick<PipelineRow, "stale" | "stale_reason" | "lease_expires_at">, now: number): PipelineFlag {
  if (row.stale) return { tone: "stale", text: `⚠ ${row.stale_reason ?? "stale"}` };
  const left = row.lease_expires_at ? timeLeft(row.lease_expires_at, now) : "";
  return left ? { tone: "lease", text: `lease ${left} left` } : { tone: "", text: "" };
}

/** The pipeline's summary line parts: "4 in progress", "1 stale", then "code 2" per stage. */
export function pipelineSummary(p: Pick<PipelineResponse, "total" | "stale" | "by_stage" | "stale_after">): { counts: string[]; hint: string } {
  const counts = [`${p.total} in progress`];
  if (p.stale > 0) counts.push(`${p.stale} stale`);
  for (const s of stageCounts(p.by_stage)) counts.push(`${s.stage} ${s.n}`);
  return { counts, hint: `Stale: no activity for ${p.stale_after}, or the lease expired.` };
}

// ---- Metrics

export interface MetricsCells {
  epic: string;
  title: string;
  slices: string;
  /** committed/stopped */
  outcome: string;
  /** Review rounds per slice. */
  revPerSlice: string;
  /** Slices approved on the first review round, whole percent. */
  firstPass: string;
  tests: string;
  red: string;
  /** Wall minutes per slice. */
  minPerSlice: string;
  /** Thousands of tokens "coder/reviewer/other", with how many slices logged none. */
  tokens: string;
  esc: string;
}

/** Thousands of tokens, rounded as the TUI does. */
function kTokens(v: number): string {
  return String(Math.floor((v + 500) / 1000));
}

/** One row of the Metrics table, in the TUI's columns (pkg/ui/agent_desk.go). */
export function metricsCells(m: SliceMetrics): MetricsCells {
  const per = (n: number): number => (m.slices > 0 ? n / m.slices : 0);
  const unknown = m.slices_with_unknown_tokens > 0 ? ` (${m.slices_with_unknown_tokens}?)` : "";
  return {
    epic: m.epic === "" ? "(no epic)" : m.epic,
    title: m.epic_title ?? "",
    slices: String(m.slices),
    outcome: `${m.committed}/${m.stopped}`,
    revPerSlice: per(m.review_rounds).toFixed(1),
    firstPass: `${Math.floor(100 * per(m.first_pass_approvals) + 0.5)}%`,
    tests: String(m.test_runs),
    red: String(m.test_red_runs),
    minPerSlice: per(m.slice_wall_minutes).toFixed(0),
    tokens: `${kTokens(m.coder_tokens)}/${kTokens(m.reviewer_tokens)}/${kTokens(m.other_agent_tokens)}${unknown}`,
    esc: String(m.escaped_bugs),
  };
}
