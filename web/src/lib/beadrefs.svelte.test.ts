import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "./api/client";
import type { IssuesResponse } from "./api/types";
import { markRefInlines } from "./beadrefs";
import {
  getBead,
  getRefHover,
  getRefMatcher,
  hoverRef,
  leaveRef,
  closeRefCard,
  refreshBeads,
  resetBeadRefs,
  setBeadIndexFetcher,
  type BeadIndexFetcher,
} from "./beadrefs.svelte";
import { CLOSE_DELAY_MS, OPEN_DELAY_MS, type Anchor } from "./glossary.svelte";
import { POLL_MS } from "./issues/feed.svelte";
import { mkItem, mkResponse } from "./issues/test-helpers";

const anchor: Anchor = { left: 100, top: 200, bottom: 216 };

function resp(...items: Array<[string, string, Partial<Parameters<typeof mkItem>[1]>?]>): IssuesResponse {
  return mkResponse(
    items.map(([id, title, over]) => mkItem(id, { title, ...over })),
    items.map(([id]) => id),
  );
}

describe("the hover controller", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetBeadRefs();
  });
  afterEach(() => {
    resetBeadRefs();
    vi.useRealTimers();
  });

  it("opens after the open delay, not before", () => {
    hoverRef("beads-a", anchor);
    expect(getRefHover()).toBeNull();
    vi.advanceTimersByTime(OPEN_DELAY_MS - 1);
    expect(getRefHover()).toBeNull();
    vi.advanceTimersByTime(1);
    expect(getRefHover()?.id).toBe("beads-a");
    expect(getRefHover()?.anchor).toBe(anchor);
  });

  it("does not open when the pointer leaves before the delay", () => {
    hoverRef("beads-a", anchor);
    vi.advanceTimersByTime(OPEN_DELAY_MS - 50);
    leaveRef();
    vi.advanceTimersByTime(1000);
    expect(getRefHover()).toBeNull();
  });

  it("closes after the close delay once the pointer leaves", () => {
    hoverRef("beads-a", anchor);
    vi.advanceTimersByTime(OPEN_DELAY_MS);
    leaveRef();
    vi.advanceTimersByTime(CLOSE_DELAY_MS - 1);
    expect(getRefHover()).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(getRefHover()).toBeNull();
  });

  it("swaps at once when the pointer moves to another id while a card is open", () => {
    hoverRef("beads-a", anchor);
    vi.advanceTimersByTime(OPEN_DELAY_MS);
    leaveRef();
    vi.advanceTimersByTime(CLOSE_DELAY_MS - 10);
    hoverRef("beads-b", anchor);
    expect(getRefHover()?.id).toBe("beads-b");
    vi.advanceTimersByTime(5000); // the close pending for the first id was cancelled
    expect(getRefHover()?.id).toBe("beads-b");
  });

  it("closes at once on closeRefCard and cancels a pending open", () => {
    hoverRef("beads-a", anchor);
    vi.advanceTimersByTime(OPEN_DELAY_MS);
    closeRefCard();
    expect(getRefHover()).toBeNull();
    hoverRef("beads-b", anchor);
    closeRefCard();
    vi.advanceTimersByTime(1000);
    expect(getRefHover()).toBeNull();
  });
});

describe("the bead index", () => {
  beforeEach(() => resetBeadRefs());
  afterEach(() => {
    setBeadIndexFetcher();
    resetBeadRefs();
    vi.useRealTimers();
  });

  it("builds the index and the matcher from the list, and keeps both on a 304", async () => {
    const fetcher = vi.fn<BeadIndexFetcher>();
    setBeadIndexFetcher(fetcher);
    fetcher.mockResolvedValueOnce({ data: resp(["beads-a", "Alpha", { status: "closed", issue_type: "bug" }], ["beads-b", "Beta"]), etag: '"1"' });
    await refreshBeads();
    expect(fetcher).toHaveBeenLastCalledWith(null);
    expect(getBead("beads-a")).toMatchObject({ id: "beads-a", title: "Alpha", status: "closed", issue_type: "bug" });
    expect(getBead("beads-zzz")).toBeUndefined();
    expect(markRefInlines([{ t: "text", v: "see beads-b" }], getRefMatcher()).some((n) => n.t === "bead")).toBe(true);

    fetcher.mockResolvedValueOnce(null);
    const before = getRefMatcher();
    await refreshBeads();
    expect(fetcher).toHaveBeenLastCalledWith('"1"'); // conditional
    expect(getRefMatcher()).toBe(before);
  });

  it("keeps the matcher when only a title or status changes, and replaces it when the set of ids changes", async () => {
    const fetcher = vi.fn<BeadIndexFetcher>();
    setBeadIndexFetcher(fetcher);
    fetcher.mockResolvedValueOnce({ data: resp(["beads-a", "Alpha"], ["beads-b", "Beta"]), etag: '"1"' });
    await refreshBeads();
    const first = getRefMatcher();

    fetcher.mockResolvedValueOnce({ data: resp(["beads-a", "Alpha renamed", { status: "closed" }], ["beads-b", "Beta"]), etag: '"2"' });
    await refreshBeads();
    expect(getBead("beads-a")?.title).toBe("Alpha renamed");
    expect(getBead("beads-a")?.status).toBe("closed");
    expect(getRefMatcher()).toBe(first);

    fetcher.mockResolvedValueOnce({ data: resp(["beads-a", "Alpha renamed"], ["beads-b", "Beta"], ["beads-c", "Gamma"]), etag: '"3"' });
    await refreshBeads();
    expect(getRefMatcher()).not.toBe(first);
    expect(getRefMatcher().known.has("beads-c")).toBe(true);

    // The same size with another id is a different set too.
    const second = getRefMatcher();
    fetcher.mockResolvedValueOnce({ data: resp(["beads-a", "Alpha renamed"], ["beads-b", "Beta"], ["beads-d", "Delta"]), etag: '"4"' });
    await refreshBeads();
    expect(getRefMatcher()).not.toBe(second);
    expect(getRefMatcher().known.has("beads-c")).toBe(false);
  });

  it("keeps the last index when a refresh fails", async () => {
    setBeadIndexFetcher(async () => ({ data: resp(["beads-a", "Alpha"]), etag: '"a"' }));
    await refreshBeads();
    const before = getRefMatcher();
    setBeadIndexFetcher(async () => {
      throw new Error("offline");
    });
    await refreshBeads();
    expect(getRefMatcher()).toBe(before);
    expect(getBead("beads-a")?.title).toBe("Alpha");
  });

  it("tries again after POLL_MS when the server is not ready", async () => {
    vi.useFakeTimers();
    const fetcher = vi
      .fn<BeadIndexFetcher>()
      .mockRejectedValueOnce(new ApiError(503, "not_ready", "loading"))
      .mockResolvedValue({ data: resp(["beads-a", "Alpha"]), etag: '"1"' });
    setBeadIndexFetcher(fetcher);
    await refreshBeads();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(getBead("beads-a")).toBeUndefined();
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(getBead("beads-a")?.title).toBe("Alpha");
  });

  it("folds a refresh asked for during a run into one more run", async () => {
    let release: () => void = () => {};
    const fetcher = vi
      .fn<BeadIndexFetcher>()
      .mockImplementationOnce(() => new Promise((r) => (release = () => r({ data: resp(["beads-a", "Alpha"]), etag: '"1"' }))))
      .mockResolvedValue({ data: resp(["beads-a", "Alpha"], ["beads-b", "Beta"]), etag: '"2"' });
    setBeadIndexFetcher(fetcher);
    const first = refreshBeads();
    void refreshBeads();
    void refreshBeads();
    release();
    await first;
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher).toHaveBeenLastCalledWith('"1"');
    expect(getBead("beads-b")?.title).toBe("Beta");
  });
});
