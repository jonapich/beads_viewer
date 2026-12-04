import { ApiError, getIssuesIfChanged } from "./api/client";
import type { IssuesResponse, ListItem } from "./api/types";
import { buildRefMatcher, type RefMatcher } from "./beadrefs";
import { CLOSE_DELAY_MS, OPEN_DELAY_MS, type Anchor } from "./glossary.svelte";
import { POLL_MS } from "./issues/feed.svelte";
import { live, onLive } from "./live.svelte";

// The bead ids in the page (beads-d3j): the index of the tracker's beads (id, title, status, type),
// the matcher compiled from its ids (lib/beadrefs.ts) and the one hover card every id shares. Ids are
// marked by Markdown.svelte / InlineText.svelte; the card is mounted once, in App. The hover keeps the
// glossary's delays and placement (lib/glossary.svelte.ts) but its own state, so the two cards never fight.

// ---- the index ------------------------------------------------------------------------------

/** What the card shows of a bead. */
export type BeadSummary = Pick<ListItem, "id" | "title" | "status" | "issue_type" | "blocked" | "defer_until">;

/** What the index is built from: a conditional GET of the flat list that gives null when nothing changed. */
export type BeadIndexFetcher = (etag: string | null) => Promise<{ data: IssuesResponse; etag: string | null } | null>;

const defaultFetcher: BeadIndexFetcher = (etag) => getIssuesIfChanged("flat", etag);
let fetcher: BeadIndexFetcher = defaultFetcher;

/** Replaces the fetch (tests); no argument restores it. */
export function setBeadIndexFetcher(f: BeadIndexFetcher = defaultFetcher): void {
  fetcher = f;
}

const EMPTY: RefMatcher = buildRefMatcher([]);

let beads = $state.raw<ReadonlyMap<string, BeadSummary>>(new Map());
let matcher = $state.raw<RefMatcher>(EMPTY);
let etag: string | null = null;
let busy = false;
let again = false;
let lastGeneration: number | null = null;
let retryTimer: ReturnType<typeof setTimeout> | undefined;

/** The compiled ids. Reactive; its identity changes only when the SET of ids changes, not on a new title or status. */
export function getRefMatcher(): RefMatcher {
  return matcher;
}

/** The summary of one bead; undefined for an id the tracker does not list. Reactive. */
export function getBead(id: string): BeadSummary | undefined {
  return beads.get(id);
}

function sameIds(a: ReadonlyMap<string, BeadSummary>, b: ReadonlyMap<string, BeadSummary>): boolean {
  if (a.size !== b.size) return false;
  for (const id of b.keys()) if (!a.has(id)) return false;
  return true;
}

/**
 * Fetches the list and, when it changed (not on a 304), replaces the index. The matcher is rebuilt
 * only when the id set differs: a title or status change must not make every Markdown on screen
 * derive again. A failure keeps the last index; "not ready" (the server has no data yet) tries again
 * after POLL_MS. A call while one is running is folded into one more run after it.
 */
export async function refreshBeads(): Promise<void> {
  if (busy) {
    again = true;
    return;
  }
  busy = true;
  try {
    do {
      again = false;
      try {
        const res = await fetcher(etag);
        if (res !== null) {
          etag = res.etag;
          const next = new Map<string, BeadSummary>();
          for (const it of res.data.items) {
            next.set(it.id, { id: it.id, title: it.title, status: it.status, issue_type: it.issue_type, blocked: it.blocked, defer_until: it.defer_until });
          }
          const idsChanged = !sameIds(beads, next);
          beads = next;
          if (idsChanged) {
            matcher = buildRefMatcher(next.keys());
            closeRefCard(); // the id under the pointer may be gone
          }
        }
      } catch (err) {
        if (err instanceof ApiError && err.status === 503 && err.code === "not_ready") {
          clearTimeout(retryTimer);
          retryTimer = setTimeout(() => void refreshBeads(), POLL_MS);
        }
        // Offline, signed out: the index stays as it was.
      }
    } while (again);
  } finally {
    busy = false;
  }
}

/** Forgets everything (tests). */
export function resetBeadRefs(): void {
  beads = new Map();
  matcher = EMPTY;
  etag = null;
  busy = false;
  again = false;
  lastGeneration = null;
  clearTimeout(retryTimer);
  closeRefCard();
}

/**
 * Starts keeping the index fresh: fetched now, again when the store generation of a live snapshot
 * moves on, and when the tab becomes visible again. Returns the cleanup. Call from App's onMount.
 */
export function startBeadRefs(): () => void {
  void refreshBeads();
  const stopLive = onLive(() => {
    const generation = live.last?.generation;
    if (generation === undefined) return;
    const moved = lastGeneration !== null && generation !== lastGeneration;
    lastGeneration = generation;
    if (moved) void refreshBeads();
  });
  const onVisible = (): void => {
    if (document.visibilityState === "visible") void refreshBeads();
  };
  document.addEventListener("visibilitychange", onVisible);
  return () => {
    stopLive();
    document.removeEventListener("visibilitychange", onVisible);
    clearTimeout(retryTimer);
    closeRefCard();
  };
}

// ---- the hover card -------------------------------------------------------------------------

export interface RefHover {
  id: string;
  anchor: Anchor;
}

let hover = $state.raw<RefHover | null>(null);
let openTimer: ReturnType<typeof setTimeout> | undefined;
let closeTimer: ReturnType<typeof setTimeout> | undefined;

/** The open card's bead id and place; null while closed. Reactive. */
export function getRefHover(): RefHover | null {
  return hover;
}

/** The pointer entered a bead id. Opens the card after OPEN_DELAY_MS; with a card already open, swaps it at once. */
export function hoverRef(id: string, anchor: Anchor): void {
  clearTimeout(openTimer);
  clearTimeout(closeTimer);
  if (hover !== null) {
    hover = { id, anchor };
    return;
  }
  openTimer = setTimeout(() => {
    hover = { id, anchor };
  }, OPEN_DELAY_MS);
}

/** The pointer left a bead id: cancels a card that was about to open, and closes an open one after CLOSE_DELAY_MS. */
export function leaveRef(): void {
  clearTimeout(openTimer);
  if (hover === null) return;
  clearTimeout(closeTimer);
  closeTimer = setTimeout(() => {
    hover = null;
  }, CLOSE_DELAY_MS);
}

/** Closes the card now (click, scroll, window blur, resize, route change). */
export function closeRefCard(): void {
  clearTimeout(openTimer);
  clearTimeout(closeTimer);
  hover = null;
}
