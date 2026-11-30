import { getGlossaryIfChanged } from "./api/client";
import type { GlossaryResponse } from "./api/types";
import { buildMatcher, type GlossaryEntry, type Matcher } from "./glossary";
import { live, onLive } from "./live.svelte";

// The glossary in the page (beads-xwk.4): the term list the server sends, the matcher compiled
// from it (lib/glossary.ts) and the one hover card every term shares. Terms are underlined by
// Markdown.svelte / InlineText.svelte; the card is mounted once, in App.

// ---- the terms ------------------------------------------------------------------------------

/** What the matcher is built from: a conditional GET that gives null when nothing changed. */
export type GlossaryFetcher = (etag: string | null) => Promise<{ data: GlossaryResponse; etag: string | null } | null>;

let fetcher: GlossaryFetcher = getGlossaryIfChanged;

/** Replaces the fetch (tests); no argument restores it. */
export function setGlossaryFetcher(f: GlossaryFetcher = getGlossaryIfChanged): void {
  fetcher = f;
}

const EMPTY: Matcher = buildMatcher([]);

let matcher = $state.raw<Matcher>(EMPTY);
let etag: string | null = null;
let busy = false;
let again = false;
let lastGeneration: number | null = null;

/** The compiled glossary. Reactive: a component that reads it re-renders when the term list changes. */
export function getMatcher(): Matcher {
  return matcher;
}

/**
 * Fetches the term list and, when it changed (not on a 304), rebuilds the matcher. A failure keeps
 * the last list. A call while one is running is folded into one more run after it, so the answer
 * never goes stale.
 */
export async function refreshGlossary(): Promise<void> {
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
          const terms: GlossaryEntry[] = res.data.available ? res.data.terms : [];
          matcher = buildMatcher(terms);
          closeCard(); // the term under the pointer may be gone or reworded
        }
      } catch {
        // Offline, signed out or the endpoint is missing: the terms stay as they were.
      }
    } while (again);
  } finally {
    busy = false;
  }
}

/** Forgets everything (tests). */
export function resetGlossary(): void {
  matcher = EMPTY;
  etag = null;
  busy = false;
  again = false;
  lastGeneration = null;
  closeCard();
}

/**
 * Starts keeping the terms fresh: fetched now, again when the store generation of a live snapshot
 * moves on, and when the tab becomes visible again (a `bd glossary set` in a terminal does not
 * change the issues, so coming back to the tab is the moment it is noticed). Returns the cleanup.
 * Call from App's onMount.
 */
export function startGlossary(): () => void {
  void refreshGlossary();
  const stopLive = onLive(() => {
    const generation = live.last?.generation;
    if (generation === undefined) return;
    const moved = lastGeneration !== null && generation !== lastGeneration;
    lastGeneration = generation;
    if (moved) void refreshGlossary();
  });
  const onVisible = (): void => {
    if (document.visibilityState === "visible") void refreshGlossary();
  };
  document.addEventListener("visibilitychange", onVisible);
  return () => {
    stopLive();
    document.removeEventListener("visibilitychange", onVisible);
    closeCard();
  };
}

// ---- the hover card -------------------------------------------------------------------------

/** The pointer rests on a term this long before the card opens. */
export const OPEN_DELAY_MS = 250;
/** The card stays this long after the pointer leaves the term or the card, so it can cross the gap between them. */
export const CLOSE_DELAY_MS = 150;

/** The part of a DOMRect the card is placed against. */
export interface Anchor {
  left: number;
  top: number;
  bottom: number;
}

export interface Hover {
  entry: GlossaryEntry;
  anchor: Anchor;
}

let hover = $state.raw<Hover | null>(null);
let openTimer: ReturnType<typeof setTimeout> | undefined;
let closeTimer: ReturnType<typeof setTimeout> | undefined;

/** The open card's term and place; null while closed. Reactive. */
export function getHover(): Hover | null {
  return hover;
}

/** The pointer entered a term. Opens the card after OPEN_DELAY_MS; with a card already open, swaps it at once. */
export function hoverTerm(entry: GlossaryEntry, anchor: Anchor): void {
  clearTimeout(openTimer);
  clearTimeout(closeTimer);
  if (hover !== null) {
    hover = { entry, anchor };
    return;
  }
  openTimer = setTimeout(() => {
    hover = { entry, anchor };
  }, OPEN_DELAY_MS);
}

/** The pointer left a term: cancels a card that was about to open, and closes an open one after CLOSE_DELAY_MS. */
export function leaveTerm(): void {
  clearTimeout(openTimer);
  scheduleClose();
}

/** The pointer entered the card: it stays, so a link in the definition can be clicked and the text selected. */
export function enterCard(): void {
  clearTimeout(closeTimer);
}

/** The pointer left the card. */
export function leaveCard(): void {
  scheduleClose();
}

function scheduleClose(): void {
  clearTimeout(closeTimer);
  if (hover === null) return;
  closeTimer = setTimeout(() => {
    hover = null;
  }, CLOSE_DELAY_MS);
}

/** Closes the card now (scroll, window blur, resize, route change). */
export function closeCard(): void {
  clearTimeout(openTimer);
  clearTimeout(closeTimer);
  hover = null;
}

// ---- placement ------------------------------------------------------------------------------

export const CARD_GAP = 6;
export const CARD_MARGIN = 8;

/**
 * Where the card goes, as its top-left corner in the viewport. Below the anchor with CARD_GAP
 * between them; above it when the room below is less than the card's height plus CARD_MARGIN (and
 * there is room above); clamped sideways to CARD_MARGIN from either edge.
 */
export function placeCard(
  anchor: Anchor,
  card: { width: number; height: number },
  viewport: { width: number; height: number },
): { x: number; y: number } {
  const x = Math.max(CARD_MARGIN, Math.min(anchor.left, viewport.width - card.width - CARD_MARGIN));
  const roomBelow = viewport.height - (anchor.bottom + CARD_GAP);
  let y = anchor.bottom + CARD_GAP;
  if (roomBelow < card.height + CARD_MARGIN && anchor.top - CARD_GAP - card.height >= CARD_MARGIN) {
    y = anchor.top - CARD_GAP - card.height;
  }
  return { x, y: Math.max(CARD_MARGIN, y) };
}
