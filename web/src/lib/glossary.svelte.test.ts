import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GlossaryResponse } from "./api/types";
import { markInlines } from "./glossary";
import {
  CLOSE_DELAY_MS,
  OPEN_DELAY_MS,
  closeCard,
  enterCard,
  getHover,
  getMatcher,
  hoverTerm,
  leaveCard,
  leaveTerm,
  placeCard,
  refreshGlossary,
  resetGlossary,
  setGlossaryFetcher,
  type Anchor,
} from "./glossary.svelte";

const lifeline = { term: "Lifeline", definition: "A **lifeline** keeps a lease alive." };
const adr = { term: "ADR", definition: "Architecture decision record." };
const anchor: Anchor = { left: 100, top: 200, bottom: 216 };

describe("the hover controller", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetGlossary();
  });
  afterEach(() => {
    resetGlossary();
    vi.useRealTimers();
  });

  it("opens after the open delay, not before", () => {
    hoverTerm(lifeline, anchor);
    expect(getHover()).toBeNull();
    vi.advanceTimersByTime(OPEN_DELAY_MS - 1);
    expect(getHover()).toBeNull();
    vi.advanceTimersByTime(1);
    expect(getHover()?.entry).toBe(lifeline);
    expect(getHover()?.anchor).toBe(anchor);
  });

  it("does not open when the pointer leaves the term before the delay", () => {
    hoverTerm(lifeline, anchor);
    vi.advanceTimersByTime(OPEN_DELAY_MS - 50);
    leaveTerm();
    vi.advanceTimersByTime(1000);
    expect(getHover()).toBeNull();
  });

  it("closes after the close delay once the pointer leaves the term", () => {
    hoverTerm(lifeline, anchor);
    vi.advanceTimersByTime(OPEN_DELAY_MS);
    leaveTerm();
    vi.advanceTimersByTime(CLOSE_DELAY_MS - 1);
    expect(getHover()).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(getHover()).toBeNull();
  });

  it("stays while the pointer is on the card, and closes the close delay after leaving it", () => {
    hoverTerm(lifeline, anchor);
    vi.advanceTimersByTime(OPEN_DELAY_MS);
    leaveTerm();
    vi.advanceTimersByTime(CLOSE_DELAY_MS - 10);
    enterCard(); // crossed the gap in time
    vi.advanceTimersByTime(5000);
    expect(getHover()).not.toBeNull();
    leaveCard();
    vi.advanceTimersByTime(CLOSE_DELAY_MS);
    expect(getHover()).toBeNull();
  });

  it("swaps at once when the pointer moves onto another term while a card is open", () => {
    hoverTerm(lifeline, anchor);
    vi.advanceTimersByTime(OPEN_DELAY_MS);
    leaveTerm();
    vi.advanceTimersByTime(CLOSE_DELAY_MS - 10);
    const next: Anchor = { left: 300, top: 200, bottom: 216 };
    hoverTerm(adr, next);
    expect(getHover()?.entry).toBe(adr);
    expect(getHover()?.anchor).toBe(next);
    // The close that was pending for the first term is cancelled.
    vi.advanceTimersByTime(5000);
    expect(getHover()?.entry).toBe(adr);
  });

  it("closes at once on closeCard (scroll, blur, route change) and cancels a pending open", () => {
    hoverTerm(lifeline, anchor);
    vi.advanceTimersByTime(OPEN_DELAY_MS);
    closeCard();
    expect(getHover()).toBeNull();

    hoverTerm(adr, anchor);
    closeCard();
    vi.advanceTimersByTime(1000);
    expect(getHover()).toBeNull();
  });
});

describe("placing the card", () => {
  const vp = { width: 1000, height: 800 };
  const card = { width: 300, height: 100 };

  it("goes below the anchor, left-aligned to it", () => {
    expect(placeCard({ left: 100, top: 200, bottom: 216 }, card, vp)).toEqual({ x: 100, y: 222 });
  });

  it("is clamped inside the viewport sideways", () => {
    expect(placeCard({ left: 900, top: 200, bottom: 216 }, card, vp).x).toBe(1000 - 300 - 8);
    expect(placeCard({ left: -50, top: 200, bottom: 216 }, card, vp).x).toBe(8);
  });

  it("flips above when the room below is less than the card height plus the margin", () => {
    // Room below = 800 - (680 + 6) = 114 >= 100 + 8: stays below.
    expect(placeCard({ left: 100, top: 664, bottom: 680 }, card, vp).y).toBe(686);
    // Room below = 800 - (690 + 6) = 104 < 108: flips; its bottom edge is 6 above the anchor.
    expect(placeCard({ left: 100, top: 674, bottom: 690 }, card, vp).y).toBe(674 - 6 - 100);
  });

  it("stays below when there is no room above either", () => {
    const small = { width: 300, height: 300 };
    expect(placeCard({ left: 100, top: 100, bottom: 116 }, small, { width: 1000, height: 400 }).y).toBe(122);
  });
});

describe("the term list", () => {
  beforeEach(() => resetGlossary());
  afterEach(() => {
    setGlossaryFetcher();
    resetGlossary();
  });

  const resp = (terms: GlossaryResponse["terms"], available = true): GlossaryResponse => ({ available, terms });

  it("builds the matcher from the response, and keeps it on a 304", async () => {
    const fetcher = vi.fn<(etag: string | null) => Promise<{ data: GlossaryResponse; etag: string | null } | null>>();
    setGlossaryFetcher(fetcher);
    fetcher.mockResolvedValueOnce({ data: resp([lifeline]), etag: '"gl-1"' });
    await refreshGlossary();
    expect(fetcher).toHaveBeenLastCalledWith(null);
    expect(markInlines([{ t: "text", v: "a lifeline" }], getMatcher()).some((n) => n.t === "term")).toBe(true);

    fetcher.mockResolvedValueOnce(null);
    const before = getMatcher();
    await refreshGlossary();
    expect(fetcher).toHaveBeenLastCalledWith('"gl-1"'); // conditional
    expect(getMatcher()).toBe(before); // not rebuilt
  });

  it("uses no terms when the tracker has no glossary", async () => {
    setGlossaryFetcher(async () => ({ data: resp([lifeline], false), etag: null }));
    await refreshGlossary();
    expect(getMatcher().re).toBeNull();
  });

  it("keeps the last list when a refresh fails", async () => {
    setGlossaryFetcher(async () => ({ data: resp([lifeline]), etag: '"a"' }));
    await refreshGlossary();
    const before = getMatcher();
    setGlossaryFetcher(async () => {
      throw new Error("offline");
    });
    await refreshGlossary();
    expect(getMatcher()).toBe(before);
  });

  it("folds a refresh asked for during a run into one more run", async () => {
    let release: () => void = () => {};
    const fetcher = vi
      .fn<(etag: string | null) => Promise<{ data: GlossaryResponse; etag: string | null } | null>>()
      .mockImplementationOnce(() => new Promise((r) => (release = () => r({ data: resp([lifeline]), etag: '"1"' }))))
      .mockResolvedValue({ data: resp([lifeline, adr]), etag: '"2"' });
    setGlossaryFetcher(fetcher);
    const first = refreshGlossary();
    void refreshGlossary();
    void refreshGlossary();
    release();
    await first;
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher).toHaveBeenLastCalledWith('"1"');
    expect(markInlines([{ t: "text", v: "an ADR" }], getMatcher()).some((n) => n.t === "term")).toBe(true);
  });
});
