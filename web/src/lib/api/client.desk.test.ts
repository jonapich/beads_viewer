import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getApprovalIfChanged,
  getInbox,
  getInboxIfChanged,
  getPipeline,
  getPipelineIfChanged,
  getSignoffIfChanged,
  getSliceMetrics,
  getSliceMetricsIfChanged,
  postApproval,
  postApproveAll,
} from "./client";
import { session } from "../session.svelte";

const json = (body: unknown, init: ResponseInit = {}) =>
  new Response(JSON.stringify(body), {
    ...init,
    headers: { "Content-Type": "application/json", ...init.headers },
  });

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  session.status = "unknown";
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("agent desk client", () => {
  it.each([
    ["inbox", getInbox, "/api/v1/inbox"],
    ["pipeline", getPipeline, "/api/v1/pipeline"],
    ["slice metrics", getSliceMetrics, "/api/v1/slice-metrics"],
  ] as const)("%s reads its endpoint", async (_name, get, path) => {
    fetchMock.mockResolvedValue(json({ ok: true }));
    await expect(get()).resolves.toEqual({ ok: true });
    expect(fetchMock.mock.calls[0]?.[0]).toBe(path);
  });

  it.each([
    ["inbox", getInboxIfChanged, "/api/v1/inbox"],
    ["signoff", getSignoffIfChanged, "/api/v1/signoff"],
    ["approval", getApprovalIfChanged, "/api/v1/approval"],
    ["pipeline", getPipelineIfChanged, "/api/v1/pipeline"],
    ["slice metrics", getSliceMetricsIfChanged, "/api/v1/slice-metrics"],
  ] as const)("%s conditional GET sends the etag and resolves null on 304", async (_name, get, path) => {
    fetchMock.mockResolvedValue(new Response(null, { status: 304 }));
    await expect(get('"e"')).resolves.toBeNull();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(path);
    expect((init.headers as Record<string, string>)["If-None-Match"]).toBe('"e"');
  });

  it("a conditional GET returns the body with its etag", async () => {
    fetchMock.mockResolvedValue(json({ total: 0, ready_to_judge: 0, groups: [] }, { headers: { ETag: '"x~m1"' } }));
    await expect(getInboxIfChanged(null)).resolves.toEqual({ data: { total: 0, ready_to_judge: 0, groups: [] }, etag: '"x~m1"' });
  });

  it("approves or rejects one bead with POST /issues/{id}/approval", async () => {
    fetchMock.mockResolvedValue(json({ id: "x-1", generation: 2, data_hash: "h" }));
    await postApproval("x-1", { approve: false, note: "not now" });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/v1/issues/x-1/approval");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({ approve: false, note: "not now" });
  });

  it("approves many beads with POST /approval/approve and returns the per-id result", async () => {
    const body = { approved: ["a"], failed: [{ id: "b", message: "locked" }], generation: 3, data_hash: "h" };
    fetchMock.mockResolvedValue(json(body));
    await expect(postApproveAll(["a", "b"])).resolves.toEqual(body);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/v1/approval/approve");
    expect(JSON.parse(init.body as string)).toEqual({ ids: ["a", "b"] });
  });
});
