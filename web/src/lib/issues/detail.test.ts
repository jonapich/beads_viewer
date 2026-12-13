import { describe, expect, it } from "vitest";
import type { IssueDetail, LandingCommit, Link, SignoffItem } from "../api/types";
import {
  absTime,
  actionTarget,
  blockedByMeta,
  blocksMeta,
  bundleRowCount,
  bundleSize,
  bundleTag,
  commentSummary,
  commitHref,
  commitLabel,
  defaultCommentOpen,
  sectionOpen,
  historyEvents,
  humanKey,
  isNothing,
  isLocalLink,
  isLocalPath,
  isReadOnly,
  isScalar,
  kindCounts,
  landingOf,
  landingTitle,
  linkHost,
  localCaptures,
  noteHolds,
  notOnMain,
  notOnMainTitle,
  pillStatus,
  readOnlyNotice,
  relatedTag,
  relationshipCount,
  relTime,
  rowLinks,
  shortDate,
  signoffHasParts,
  signoffPill,
  stageOf,
  typedLinks,
} from "./detail";
import { awaitsSignoff, canAnswer } from "./model";
import { READ_ONLY_TITLE } from "./writes";

describe("absTime / shortDate", () => {
  it("formats in UTC", () => {
    expect(absTime("2026-11-23T02:32:00Z")).toBe("23 Nov 2026 02:32 UTC");
    expect(absTime("2026-03-01T09:05:00+02:00")).toBe("1 Mar 2026 07:05 UTC");
    expect(shortDate("2026-11-23T02:32:00Z")).toBe("23 Nov");
  });

  it("gives an empty string for a timestamp that does not parse", () => {
    expect(absTime("")).toBe("");
    expect(absTime("yesterday")).toBe("");
    expect(shortDate("nope")).toBe("");
  });
});

describe("relTime", () => {
  const now = Date.parse("2026-11-23T12:00:00Z");
  const ago = (ms: number) => new Date(now - ms).toISOString();

  it("steps through just now, minutes, hours and days", () => {
    expect(relTime(ago(5_000), now)).toBe("just now");
    expect(relTime(ago(59_000), now)).toBe("just now");
    expect(relTime(ago(60_000), now)).toBe("1 m ago");
    expect(relTime(ago(59 * 60_000), now)).toBe("59 m ago");
    expect(relTime(ago(60 * 60_000), now)).toBe("1 h ago");
    expect(relTime(ago(23 * 3_600_000), now)).toBe("23 h ago");
    expect(relTime(ago(24 * 3_600_000), now)).toBe("1 d ago");
    expect(relTime(ago(10 * 86_400_000), now)).toBe("10 d ago");
  });

  it("reads a future timestamp as just now and a bad one as empty", () => {
    expect(relTime(new Date(now + 60_000).toISOString(), now)).toBe("just now");
    expect(relTime("garbage", now)).toBe("");
  });
});

describe("sectionOpen", () => {
  it("starts every section collapsed, whatever its name", () => {
    for (const name of ["captures", "resolution", "description", "acceptance", "relationships", "design", "notes", "activity", "history"]) {
      expect(sectionOpen({}, "bd-1", name), name).toBe(false);
    }
  });

  it("keeps what the user toggled, per issue and section", () => {
    const toggled = { "bd-1:description": true, "bd-1:history": false };
    expect(sectionOpen(toggled, "bd-1", "description")).toBe(true);
    expect(sectionOpen(toggled, "bd-1", "history")).toBe(false);
    expect(sectionOpen(toggled, "bd-1", "notes")).toBe(false);
    expect(sectionOpen(toggled, "bd-2", "description")).toBe(false);
  });
});

describe("typedLinks / linkHost", () => {
  const link = (source: string, url: string): Link => ({ kind: "mock", url, source });

  it("keeps only the links bd stored on the issue", () => {
    const links = [link("typed", "https://a.test/x"), link("comment", "https://b.test/y"), link("typed", "https://c.test/z")];
    expect(typedLinks({ links }).map((l) => l.url)).toEqual(["https://a.test/x", "https://c.test/z"]);
    expect(typedLinks({ links: [] })).toEqual([]);
  });

  it("shows the host of a link, or the text itself when it is not a URL", () => {
    expect(linkHost("https://claude.ai/code/artifact/abc")).toBe("claude.ai");
    expect(linkHost("http://localhost:7777/x")).toBe("localhost:7777");
    expect(linkHost("not a url")).toBe("not a url");
  });
});

describe("commit links against main", () => {
  const sha = "c930826cb0123456789abcdef0123456789abcdef";
  const commit = (url: string): Link => ({ kind: "commit", url, source: "typed" });
  const lane: LandingCommit = { sha, branch: "lane2", repo: "beads", main_ref: "main", state: "not_on_main" };

  it("shows a sha as its first 7 characters and any other commit link as its host", () => {
    expect(commitLabel(commit(sha))).toBe("c930826");
    expect(commitLabel(commit(sha.toUpperCase()))).toBe("c930826");
    expect(commitLabel(commit("abc1234"))).toBe("abc1234");
    expect(commitLabel(commit("https://github.com/o/r/commit/abc1234"))).toBe("github.com");
    expect(commitLabel(commit("owner/repo abc1234"))).toBe("owner/repo abc1234");
  });

  it("matches a link to its landing entry on the full sha", () => {
    expect(landingOf([lane], commit(sha.toUpperCase()))).toBe(lane);
    expect(landingOf([lane], commit("abc1234"))).toBeUndefined();
    expect(landingOf(undefined, commit(sha))).toBeUndefined();
  });

  it("flags a bead only when a commit is known not to be on main", () => {
    const unknown: LandingCommit = { sha: "a".repeat(40), state: "unknown", reason: "repository directory not found" };
    const merged: LandingCommit = { ...lane, state: "on_main" };
    expect(notOnMain([lane])).toBe(true);
    expect(notOnMain([merged, lane])).toBe(true);
    expect(notOnMain([merged, unknown])).toBe(false);
    expect(notOnMain([])).toBe(false);
    expect(notOnMain(undefined)).toBe(false);
  });

  it("words the tooltips", () => {
    expect(landingTitle(lane)).toBe("c930826 on lane2 (beads) is not reachable from main");
    expect(landingTitle({ sha, state: "not_on_main", main_ref: "master" })).toBe("c930826 is not reachable from master");
    expect(landingTitle({ sha, state: "unknown", reason: "no main branch" })).toBe("Not checked: no main branch");
    expect(landingTitle({ ...lane, state: "on_main" })).toBe("");
    expect(landingTitle(undefined)).toBe("");
    const other: LandingCommit = { sha: "d".repeat(40), branch: "lane3", state: "not_on_main" };
    expect(notOnMainTitle([lane, { ...lane, sha: "e".repeat(40), state: "on_main" }, other])).toBe(
      "c930826 on lane2 (beads) is not reachable from main; ddddddd on lane3 is not reachable from main",
    );
  });
});

describe("local links and captures", () => {
  const lk = (kind: string, url: string, source = "typed"): Link => ({ kind, url, source });

  it("takes a relative path, a file: URL and a drive path as local, and http(s) and a bare sha as not", () => {
    expect(isLocalPath(".beads/captures/x/a.png")).toBe(true);
    expect(isLocalPath("builds\\game.zip")).toBe(true);
    expect(isLocalPath("file:///C:/shots/a.png")).toBe(true);
    expect(isLocalPath("C:\\shots\\a.png")).toBe(true);
    expect(isLocalPath("https://example.test/a.png")).toBe(false);
    expect(isLocalPath("http://example.test/a/b.png")).toBe(false);
    expect(isLocalPath("abc1234")).toBe(false);
    expect(isLocalPath("not a url")).toBe(false);
  });

  it("never takes a commit link for a local file, though 'owner/repo sha' has a slash", () => {
    expect(isLocalLink(lk("commit", "owner/repo abc1234"))).toBe(false);
    expect(isLocalLink(lk("capture", ".beads/captures/x/a.png"))).toBe(true);
  });

  it("lists the typed capture links that name a local file, and leaves the rest as rows", () => {
    const links = [
      lk("capture", ".beads/captures/x/a.png"),
      lk("capture", "https://example.test/remote.png"),
      lk("capture", ".beads/captures/x/from-comment.png", "comment"),
      lk("mock", ".beads/mocks/m.html"),
      lk("commit", "owner/repo abc1234"),
    ];
    expect(localCaptures({ links }).map((l) => l.url)).toEqual([".beads/captures/x/a.png"]);
    expect(rowLinks({ links }).map((l) => l.url)).toEqual([
      "https://example.test/remote.png",
      ".beads/captures/x/from-comment.png",
      ".beads/mocks/m.html",
      "owner/repo abc1234",
    ]);
    expect(localCaptures({ links: [] })).toEqual([]);
    expect(rowLinks({ links: [] })).toEqual([]);
  });
});

describe("stageOf", () => {
  it("reads metadata.stage when it is a string", () => {
    expect(stageOf({ metadata: { stage: "code" } })).toBe("code");
    expect(stageOf({ metadata: { stage: 3 } })).toBe("");
    expect(stageOf({ metadata: {} })).toBe("");
    expect(stageOf({})).toBe("");
  });
});

describe("pillStatus", () => {
  const now = Date.parse("2026-11-23T12:00:00Z");
  const d = (over: Partial<Pick<IssueDetail, "status" | "blocked" | "defer_until">>) => ({ status: "open", blocked: false, ...over });

  it("follows the list's display status", () => {
    expect(pillStatus(d({}), now)).toBe("open");
    expect(pillStatus(d({ status: "in_progress" }), now)).toBe("in_progress");
    expect(pillStatus(d({ blocked: true }), now)).toBe("blocked");
    expect(pillStatus(d({ status: "closed", blocked: true }), now)).toBe("closed");
    expect(pillStatus(d({ defer_until: "2027-01-01T00:00:00Z" }), now)).toBe("deferred");
  });

  it("names review and pinned, which the list glyphs do not", () => {
    expect(pillStatus(d({ status: "review" }), now)).toBe("review");
    expect(pillStatus(d({ status: "pinned" }), now)).toBe("pinned");
  });
});

describe("signoffPill", () => {
  it("labels the four states and passes an unknown one through", () => {
    expect(signoffPill("pending").label).toBe("Pending");
    expect(signoffPill("approved").label).toBe("Approved");
    expect(signoffPill("disputed").label).toBe("Disputed");
    expect(signoffPill("handed_off")).toEqual(signoffPill("disputed"));
    expect(signoffPill("waived").label).toBe("Waived");
    expect(signoffPill("odd")).toEqual({ label: "odd", glyph: "" });
  });
});

describe("readOnlyNotice", () => {
  const meta = (writes: boolean) => ({ capabilities: { writes, events: true } });

  it("stays quiet until /meta is loaded, so it does not flash", () => {
    expect(readOnlyNotice(null, null)).toBeNull();
    expect(readOnlyNotice(null, {})).toBeNull();
  });

  it("is quiet when the tracker takes writes", () => {
    expect(readOnlyNotice(meta(true), {})).toBeNull();
  });

  it("gives the generic notice when the tracker takes no writes", () => {
    expect(readOnlyNotice(meta(false), null)).toBe(READ_ONLY_TITLE);
    expect(readOnlyNotice(meta(false), {})).toBe(READ_ONLY_TITLE);
  });

  it("prefers the issue's own reason, even before /meta arrives", () => {
    expect(readOnlyNotice(meta(false), { read_only_reason: "no route" })).toBe("no route");
    expect(readOnlyNotice(meta(true), { read_only_reason: "no route" })).toBe("no route");
    expect(readOnlyNotice(null, { read_only_reason: "no route" })).toBe("no route");
  });
});

describe("defaultCommentOpen", () => {
  it("expands sign-off, user, answer and plain comments, and collapses the other kinds", () => {
    for (const k of ["signoff", "user", "answer", undefined, ""]) expect(defaultCommentOpen(k), String(k)).toBe(true);
    for (const k of ["brief", "advice", "coder", "review", "verify", "whatever"]) expect(defaultCommentOpen(k), k).toBe(false);
  });
});

describe("commentSummary", () => {
  it("takes what_changed, then summary, then disputed from a JSON body", () => {
    expect(commentSummary({ text: "", data: { what_changed: "Added X", summary: "S" } })).toBe("Added X");
    expect(commentSummary({ text: "", data: { summary: "S", disputed: "D" } })).toBe("S");
    expect(commentSummary({ text: "", data: { disputed: "D" } })).toBe("D");
  });

  it("takes the first line of a list value", () => {
    expect(commentSummary({ text: "", data: { what_changed: ["First change", "Second"] } })).toBe("First change");
  });

  it("falls back to the first string value of the object", () => {
    expect(commentSummary({ text: "", data: { n: 3, calls_made: [{ call: "x" }], note: "A note" } })).toBe("A note");
  });

  it("cuts at the first sentence", () => {
    expect(commentSummary({ text: "", data: { summary: "Did it. Then more." } })).toBe("Did it.");
    expect(commentSummary({ text: "", data: { summary: "v1.2 shipped" } })).toBe("v1.2 shipped");
  });

  it("is empty for a JSON body with no string at all", () => {
    expect(commentSummary({ text: "{...}", data: {} })).toBe("");
    expect(commentSummary({ text: "", data: { n: 1, list: [1, 2] } })).toBe("");
  });

  it("takes the first non-blank line of a text body, without cutting the sentence", () => {
    expect(commentSummary({ text: "\n  \n  Goal: do it. Then more.\nsecond" })).toBe("Goal: do it. Then more.");
    expect(commentSummary({ text: "" })).toBe("");
  });
});

describe("kindCounts", () => {
  it("counts each kind in order of first appearance and skips plain comments", () => {
    expect(kindCounts([{ kind: "brief" }, {}, { kind: "coder" }, { kind: "brief" }, { kind: undefined }])).toEqual([
      { kind: "brief", n: 2 },
      { kind: "coder", n: 1 },
    ]);
    expect(kindCounts([])).toEqual([]);
  });
});

describe("historyEvents", () => {
  const base = { created_at: "2026-03-01T10:00:00Z" };

  it("lists created, started, stages, sign-off and closed, oldest first", () => {
    const ev = historyEvents({
      ...base,
      started_at: "2026-03-02T10:00:00Z",
      closed_at: "2026-03-06T10:00:00Z",
      metadata: {
        stage: "code",
        "stage_at.code": "2026-03-04T10:00:00Z",
        "stage_at.advise": "2026-03-03T10:00:00Z",
        signoff_at: "2026-03-05T10:00:00Z",
        signoff: "pending",
        link_unrelated: "x",
      },
    });
    expect(ev.map((e) => [e.kind, e.label])).toEqual([
      ["created", "Created"],
      ["started", "Started"],
      ["stage", "Stage → advise"],
      ["stage", "Stage → code"],
      ["signoff", "Sign-off requested"],
      ["closed", "Closed"],
    ]);
  });

  it("says waived when the sign-off was waived", () => {
    const ev = historyEvents({ ...base, metadata: { signoff_at: "2026-03-05T10:00:00Z", signoff: "waived" } });
    expect(ev.at(-1)?.label).toBe("Sign-off waived");
  });

  it("is just created for a bare issue and ignores timestamps that do not parse", () => {
    expect(historyEvents(base).map((e) => e.kind)).toEqual(["created"]);
    expect(historyEvents({ ...base, metadata: { "stage_at.x": "soon", "stage_at.y": 7 } }).map((e) => e.kind)).toEqual(["created"]);
  });
});

describe("JSON view helpers", () => {
  it("humanKey spaces and capitalises", () => {
    expect(humanKey("calls_made")).toBe("Calls made");
    expect(humanKey("a")).toBe("A");
    expect(humanKey("")).toBe("");
  });

  it("commitHref links only an 'owner/repo sha' string", () => {
    expect(commitHref("jonapich/beads_viewer 933665b")).toBe("https://github.com/jonapich/beads_viewer/commit/933665b");
    expect(commitHref("o/r abcdef0123456789abcdef0123456789abcdef01")).not.toBeNull();
    for (const s of ["933665b", "o/r xyz1234", "o/r abc12", "https://evil.test/x abcdef1", "o/r abcdef1 extra", "a/b/c abcdef1", ""]) {
      expect(commitHref(s), s).toBeNull();
    }
  });

  it("isScalar is false only for objects and arrays", () => {
    expect([null, 1, "s", true, undefined].every(isScalar)).toBe(true);
    expect([{}, [], [1]].some(isScalar)).toBe(false);
  });
});

describe("write gates for the page", () => {
  const detail = (over: Partial<IssueDetail> = {}) =>
    ({ id: "a", priority: 0, status: "closed", labels: ["x"], signoff: { state: "pending" }, ...over }) as IssueDetail;

  it("actionTarget has the shape of a list row, with the sign-off state flattened", () => {
    expect(actionTarget(detail())).toEqual({ id: "a", priority: 0, status: "closed", labels: ["x"], signoff: "pending" });
    expect(actionTarget(detail({ signoff: undefined })).signoff).toBeUndefined();
  });

  it("actionTarget carries the date a bead is deferred until, for the popover's Defer entry", () => {
    expect(actionTarget(detail({ defer_until: "2026-12-06T12:00:00Z" })).defer_until).toBe("2026-12-06T12:00:00Z");
    expect("defer_until" in actionTarget(detail())).toBe(false);
  });

  it("feeds the same gates as a list row", () => {
    const t = actionTarget(detail());
    expect(awaitsSignoff(t)).toBe(true);
    expect(canAnswer(t)).toBe(false);
    expect(canAnswer(actionTarget(detail({ status: "open", signoff: undefined, labels: ["needs-decision"] })))).toBe(true);
    expect(canAnswer(actionTarget(detail({ status: "closed", labels: ["needs-decision"] })))).toBe(false);
  });

  it("is read-only without write access or when the issue's own route is not writable", () => {
    expect(isReadOnly(true, {})).toBe(false);
    expect(isReadOnly(true, null)).toBe(false);
    expect(isReadOnly(false, {})).toBe(true);
    expect(isReadOnly(true, { read_only_reason: "no route" })).toBe(true);
  });

  it("noteHolds keeps the note while the detail still has the updated_at the write started with", () => {
    expect(noteHolds("2026-03-02T10:00:00Z", "2026-03-02T10:00:00Z")).toBe(true);
    expect(noteHolds("2026-03-02T10:00:00Z", "2026-03-02T10:05:00Z")).toBe(false);
    expect(noteHolds(undefined, "2026-03-02T10:00:00Z")).toBe(false);
  });

  it("isNothing is for exactly one line saying nothing", () => {
    expect(isNothing(["Nothing."])).toBe(true);
    expect(isNothing([" nothing "])).toBe(true);
    expect(isNothing(["Nothing", "else"])).toBe(false);
    expect(isNothing(["Nothing was removed"])).toBe(false);
    expect(isNothing([])).toBe(false);
    expect(isNothing(undefined)).toBe(false);
  });

  it("signoffHasParts is false only for a sign-off with every part empty", () => {
    const so = (over: object) => ({ id: "a", calls: [], ...over }) as unknown as SignoffItem;
    expect(signoffHasParts(so({}))).toBe(false);
    expect(signoffHasParts(so({ what_changed: [] }))).toBe(false);
    expect(signoffHasParts(so({ calls: [{ call: "x" }] }))).toBe(true);
    expect(signoffHasParts(so({ commits: ["o/r abcdef1"] }))).toBe(true);
    expect(signoffHasParts(so({ raw: "free text" }))).toBe(false);
  });
});

describe("relationship group text", () => {
  it("states the blocker counts the API computed", () => {
    expect(blockedByMeta({ active: 2, resolved: 1 })).toBe("2 open · 1 resolved");
    expect(blockedByMeta({ active: 0, resolved: 3 })).toBe("3 resolved");
    expect(blockedByMeta({ active: 1, resolved: 0 })).toBe("1 open");
    expect(blockedByMeta({ active: 0, resolved: 0 })).toBe("");
    expect(blocksMeta(2)).toBe("2 still blocked");
    expect(blocksMeta(0)).toBe("");
  });

  it("counts every row of the Relationships section", () => {
    const ref = { id: "x" };
    expect(relationshipCount({ children: [], blocked_by: [], blocks: [], related: [] })).toBe(0);
    expect(
      relationshipCount({
        parent: ref,
        children: [ref, ref],
        blocked_by: [{ id: "b", active: true }],
        blocks: [{ id: "c", active: false }],
        related: [{ id: "r", type: "related", direction: "out" }],
      }),
    ).toBe(6);
  });

  it("counts the bundle rows: every member but this issue", () => {
    const base = { children: [], blocked_by: [], blocks: [], related: [] };
    const bundle = { primary_id: "a", members: [{ id: "a", primary: true }, { id: "b" }, { id: "c" }] };
    expect(relationshipCount({ ...base, bundle })).toBe(2);
    expect(relationshipCount({ ...base, parent: { id: "p" }, bundle })).toBe(3);
    expect(relationshipCount(base)).toBe(0);
    expect(bundleRowCount(undefined)).toBe(0);
    expect(bundleRowCount(bundle)).toBe(2);
    expect(bundleRowCount({ members: [] })).toBe(0);
  });

  it("describes a bundle row and its size", () => {
    expect(bundleTag({ primary: true, stage: "code" })).toBe("primary · code");
    expect(bundleTag({ primary: true })).toBe("primary");
    expect(bundleTag({ stage: "verify" })).toBe("verify");
    expect(bundleTag({})).toBe("");
    expect(bundleSize({ members: [{ id: "a" }, { id: "b" }, { id: "c" }] })).toBe("3 beads");
  });

  it("tags a related row by its type and direction", () => {
    expect(relatedTag({ type: "discovered-from", direction: "out" })).toBe("discovered from");
    expect(relatedTag({ type: "discovered-from", direction: "in" })).toBe("discovered from this");
    expect(relatedTag({ type: "related", direction: "out" })).toBe("related");
    expect(relatedTag({ type: "relates-to", direction: "in" })).toBe("relates to");
  });
});
