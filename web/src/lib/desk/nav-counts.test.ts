import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appCaps, navCounts, refreshNavCounts, startNavCounts } from "./nav-counts.svelte";
import { session } from "../session.svelte";

/** A /meta whose `decision` question count is `decision` (the others 0, 2 more waiting), as the server sends them. */
const meta = (decision: number, signoff: number, approval = 0, questions: Record<string, number> = {}) =>
  new Response(
    JSON.stringify({
      counts: {
        open: 1,
        ready: 1,
        blocked: 0,
        closed: 0,
        awaiting: decision + 2,
        questions: { decision, spec: 0, design: 0, playtest: 0, waiting: 2, ...questions },
        approval_pending: approval,
        signoff_pending: signoff,
      },
    }),
    { headers: { "Content-Type": "application/json", ETag: `"m-${decision}-${signoff}-${approval}${Object.values(questions).map((n) => `-${n}`).join("")}"` } },
  );

const ZERO_QUESTIONS = { decision: 0, spec: 0, design: 0, playtest: 0, waiting: 0 };

let fetchMock: ReturnType<typeof vi.fn>;
let stop: () => void = () => {};

beforeEach(() => {
  session.status = "unknown";
  navCounts.questions = { ...ZERO_QUESTIONS };
  navCounts.approval_pending = 0;
  navCounts.signoff_pending = 0;
  navCounts.loaded = false;
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  stop();
  vi.unstubAllGlobals();
});

describe("nav counts", () => {
  it("reads the question counts and signoff_pending from /meta", async () => {
    fetchMock.mockResolvedValue(meta(3, 2));
    stop = startNavCounts();
    await refreshNavCounts();
    expect(navCounts).toMatchObject({ questions: { decision: 3, waiting: 2 }, signoff_pending: 2, loaded: true });
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/v1/meta");
  });

  it("reads approval_pending from /meta", async () => {
    fetchMock.mockResolvedValue(meta(1, 2, 5));
    stop = startNavCounts();
    await refreshNavCounts();
    expect(navCounts).toMatchObject({ questions: { decision: 1 }, approval_pending: 5, signoff_pending: 2, loaded: true });
  });

  it("reads every question category from /meta", async () => {
    fetchMock.mockResolvedValue(meta(1, 0, 0, { spec: 2, design: 3, playtest: 4 }));
    stop = startNavCounts();
    await refreshNavCounts();
    expect(navCounts.questions).toEqual({ decision: 1, spec: 2, design: 3, playtest: 4, waiting: 2 });
  });

  it("refresh refetches with the last etag and picks up a change", async () => {
    fetchMock.mockResolvedValueOnce(meta(3, 2));
    stop = startNavCounts();
    await refreshNavCounts();
    fetchMock.mockResolvedValueOnce(meta(2, 2));
    await refreshNavCounts();
    expect(navCounts.questions.decision).toBe(2);
    const last = fetchMock.mock.calls.at(-1) as [string, RequestInit];
    expect((last[1].headers as Record<string, string>)["If-None-Match"]).toBe('"m-3-2-0"');
  });

  it("keeps the counts on a 304", async () => {
    fetchMock.mockResolvedValueOnce(meta(1, 0));
    stop = startNavCounts();
    await refreshNavCounts();
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 304 }));
    await refreshNavCounts();
    expect(navCounts).toMatchObject({ questions: { decision: 1 }, signoff_pending: 0 });
  });

  it("treats a /meta without the desk counts (an older server) as zero", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ counts: { open: 1, ready: 1, blocked: 0, closed: 0 } }), { headers: { "Content-Type": "application/json" } }),
    );
    stop = startNavCounts();
    await refreshNavCounts();
    expect(navCounts).toMatchObject({ questions: ZERO_QUESTIONS, approval_pending: 0, signoff_pending: 0, loaded: true });
  });

  it("refresh resolves at once when it was never started or has been stopped", async () => {
    await expect(refreshNavCounts()).resolves.toBeUndefined();
    fetchMock.mockResolvedValue(meta(1, 1));
    stop = startNavCounts();
    await refreshNavCounts();
    stop();
    await expect(refreshNavCounts()).resolves.toBeUndefined();
  });
});

describe("app capabilities", () => {
  it("follows meta capabilities.files, and reads a server without it as false", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ counts: { awaiting: 0, signoff_pending: 0 }, capabilities: { writes: true, events: true, files: true, reveal: true } }), {
        headers: { "Content-Type": "application/json", ETag: '"c1"' },
      }),
    );
    stop = startNavCounts();
    await refreshNavCounts();
    expect(appCaps).toMatchObject({ files: true, reveal: true });
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ counts: { awaiting: 0, signoff_pending: 0 }, capabilities: { writes: true, events: true } }), {
        headers: { "Content-Type": "application/json", ETag: '"c2"' },
      }),
    );
    await refreshNavCounts();
    expect(appCaps).toMatchObject({ files: false, reveal: false });
  });
});
