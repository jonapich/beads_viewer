import { describe, expect, it } from "vitest";
import type { ApprovalResponse, InboxResponse, PipelineResponse, SignoffResponse, SliceMetricsResponse } from "../api/types";
import {
  DESK_TABS,
  EMPTY_STATE,
  KIND_LABEL,
  LIST_LABEL,
  LIST_TABS,
  TAB_LABEL,
  answerSummary,
  approvalGroups,
  badgeCount,
  badgeTitle,
  defaultTab,
  departedIds,
  firstUnhandled,
  flatRows,
  isListTab,
  isLongText,
  isQuestionTab,
  isWebUrl,
  judgeLink,
  listPartText,
  metricsCells,
  nextUnhandled,
  openCount,
  parseTab,
  pipelineFlag,
  pipelineSummary,
  questionCounts,
  questionGroups,
  readyCount,
  reconcile,
  removeRow,
  returnedIds,
  sectionOf,
  selectionFor,
  signoffGroups,
  splitSections,
  splitWaiting,
  OUTCOME_LABEL,
  LINGER_MS,
  stageCounts,
  summaryParts,
  timeLeft,
  unhandledCount,
  waitChip,
  waitNotice,
  type DeskGroup,
  type DeskRow,
  type ListTab,
  type Outcomes,
} from "./desk";
import inbox from "../api/__fixtures__/inbox.json";
import inboxDeferred from "../api/__fixtures__/inbox-deferred.json";
import signoff from "../api/__fixtures__/signoff.json";
import approval from "../api/__fixtures__/approval.json";
import pipeline from "../api/__fixtures__/pipeline.json";
import sliceMetrics from "../api/__fixtures__/slice-metrics.json";

const row = (id: string, extra: Partial<DeskRow> = {}): DeskRow => ({
  id,
  title: id,
  kind: "decision",
  priority: 2,
  ready: false,
  waiting: false,
  links: 0,
  noNote: false,
  ...extra,
});
const group = (epic: string, ...ids: string[]): DeskGroup => ({ epic, rows: ids.map((i) => row(i)) });
const ids = (gs: readonly DeskGroup[]) => gs.map((g) => `${g.epic}:${g.rows.map((r) => r.id).join(",")}`);
const done = (...list: string[]): Outcomes => new Map(list.map((i) => [i, { kind: "answered" as const }]));

describe("tabs", () => {
  it("parses only known tabs", () => {
    expect(parseTab("decision")).toBe("decision");
    expect(parseTab("spec")).toBe("spec");
    expect(parseTab("design")).toBe("design");
    expect(parseTab("playtest")).toBe("playtest");
    expect(parseTab("signoff")).toBe("signoff");
    expect(parseTab("pipeline")).toBe("pipeline");
    expect(parseTab("metrics")).toBe("metrics");
    expect(parseTab("labels")).toBeNull();
    expect(parseTab("")).toBeNull();
    expect(parseTab(null)).toBeNull();
  });

  it("has no Inbox: an old ?tab=inbox link opens the default tab", () => {
    expect(parseTab("inbox")).toBeNull();
    expect(DESK_TABS as readonly string[]).not.toContain("inbox");
  });

  it("lists the tabs in order: Decision, Spec, Design, Playtest, Approval, Sign-off, Pipeline, Metrics", () => {
    expect(DESK_TABS).toEqual(["decision", "spec", "design", "playtest", "approval", "signoff", "pipeline", "metrics"]);
    expect(DESK_TABS.map((t) => TAB_LABEL[t])).toEqual(["Decision", "Spec", "Design", "Playtest", "Approval", "Sign-off", "Pipeline", "Metrics"]);
    expect(parseTab("approval")).toBe("approval");
  });

  it("opens on the first list tab, in tab order, with something to do", () => {
    const counts = (o: Partial<Record<ListTab, number | null>>): Record<ListTab, number | null> => ({
      decision: 0,
      spec: 0,
      design: 0,
      playtest: 0,
      approval: 0,
      signoff: 0,
      ...o,
    });
    expect(defaultTab(counts({ decision: 3, design: 1, approval: 4, signoff: 2 }))).toBe("decision");
    expect(defaultTab(counts({ spec: 2, design: 1 }))).toBe("spec");
    expect(defaultTab(counts({ design: 1, playtest: 5 }))).toBe("design");
    expect(defaultTab(counts({ playtest: 5, approval: 4, signoff: 2 }))).toBe("playtest");
    expect(defaultTab(counts({ approval: 4, signoff: 2 }))).toBe("approval");
    expect(defaultTab(counts({ signoff: 2 }))).toBe("signoff");
  });

  it("opens on Decision when every count is 0 or unknown", () => {
    expect(defaultTab({ decision: 0, spec: 0, design: 0, playtest: 0, approval: 0, signoff: 0 })).toBe("decision");
    expect(defaultTab({ decision: null, spec: null, design: null, playtest: null, approval: null, signoff: null })).toBe("decision");
    expect(defaultTab({ decision: 0, spec: 0, design: null, playtest: 0, approval: null, signoff: 0 })).toBe("decision");
    // An unknown count is skipped, not taken for a count above 0.
    expect(defaultTab({ decision: null, spec: 0, design: 0, playtest: 0, approval: 0, signoff: 3 })).toBe("signoff");
  });
});
describe("rows from the API", () => {
  it("maps the design tab of the inbox fixture: the ready row, then the waiting ones last, with their wait-on text", () => {
    const groups = questionGroups(inbox as InboxResponse, "design");
    expect(groups.map((g) => g.epic)).toEqual(["fx-epic", ""]);
    expect(groups[0]?.title).toBe("Checkout epic");
    expect(groups[1]?.title).toBeUndefined();
    const [style] = groups[0]?.rows ?? [];
    expect(style).toMatchObject({ id: "fx-style", kind: "design", ready: true, waiting: false, links: 1, priority: 1 });
    const rest = groups[1]?.rows ?? [];
    expect(rest.map((r) => r.id)).toEqual(["fx-badge", "fx-logo"]); // the server's order
    expect(rest[0]).toMatchObject({ kind: "design", ready: false, waiting: true, waitingOn: "an HTML mock of the badges" });
    expect(rest[1]).toMatchObject({ ready: false, waiting: true, waitingOn: "a poet direction, then an HTML mock" });
  });

  it("keeps only the items of one category and drops the groups left empty", () => {
    const resp = inbox as InboxResponse;
    const ids = (c: "decision" | "spec" | "design" | "playtest") => flatRows(questionGroups(resp, c)).map((r) => r.id);
    expect(ids("decision")).toEqual(["fx-decide"]);
    expect(ids("spec")).toEqual(["fx-scope"]);
    expect(ids("playtest")).toEqual(["fx-feel"]);
    expect(ids("design")).toEqual(["fx-style", "fx-badge", "fx-logo"]);
    // The playtest item sits in the no-epic group only: the epic group is gone.
    expect(questionGroups(resp, "playtest").map((g) => g.epic)).toEqual([""]);
    expect(questionGroups(resp, "decision").map((g) => g.epic)).toEqual([""]);
    // Every item lands in exactly one tab.
    expect((["decision", "spec", "design", "playtest"] as const).flatMap(ids)).toHaveLength(resp.total);
    expect(questionGroups({ total: 0, ready_to_judge: 0, waiting: 0, groups: [] }, "decision")).toEqual([]);
  });

  it("marks a playtest and a spec row ready by default without a 'ready to judge' flag", () => {
    const resp = inbox as InboxResponse;
    expect(flatRows(questionGroups(resp, "playtest"))[0]).toMatchObject({ id: "fx-feel", kind: "playtest", ready: false, waiting: false });
    expect(flatRows(questionGroups(resp, "spec"))[0]).toMatchObject({ id: "fx-scope", kind: "spec", ready: false, waiting: false });
    expect(flatRows(questionGroups(resp, "decision"))[0]).toMatchObject({ id: "fx-decide", kind: "decision", links: 0 });
  });

  it("counts the questions the user can act on per category, waiting ones left out", () => {
    expect(questionCounts(inbox as InboxResponse)).toEqual({ decision: 1, spec: 1, design: 1, playtest: 1 });
  });
  it("maps the sign-off fixture", () => {
    const groups = signoffGroups(signoff as SignoffResponse);
    const rows = flatRows(groups);
    expect(rows).toHaveLength((signoff as SignoffResponse).total);
    expect(rows[0]).toMatchObject({ id: "fx-done", kind: "signoff", noNote: false });
    expect(rows[0]?.at).toBeTruthy();
  });

  it("maps the approval fixture: type, creator, creation time and the server's order", () => {
    const groups = approvalGroups(approval as ApprovalResponse);
    expect(groups.map((g) => g.epic)).toEqual(["ap-epic", ""]);
    expect(groups[0]?.title).toBe("Checkout rework");
    expect(groups[1]?.title).toBeUndefined();
    const rows = flatRows(groups);
    expect(rows.map((r) => r.id)).toEqual(["ap-2", "ap-1", "ap-solo"]);
    expect(rows).toHaveLength((approval as ApprovalResponse).total);
    expect(rows[0]).toMatchObject({ id: "ap-2", kind: "approval", issueType: "task", createdBy: "agent", priority: 1, ready: false, noNote: false });
    expect(rows[0]?.at).toBe("2026-03-03T09:00:00Z");
  });

  it("leaves createdBy off a bead with no creator", () => {
    const resp: ApprovalResponse = {
      total: 1,
      groups: [{ epic: "", items: [{ id: "x", title: "X", issue_type: "bug", priority: 2, created_at: "2026-03-01T00:00:00Z", state: "pending" }] }],
    };
    expect(flatRows(approvalGroups(resp))[0]).not.toHaveProperty("createdBy");
  });

  it("flags a sign-off with no sign-off comment", () => {
    const resp: SignoffResponse = {
      total: 1,
      groups: [{ epic: "", items: [{ id: "x", title: "X", priority: 2, state: "pending", has_signoff_comment: false, calls: [] }] }],
    };
    expect(flatRows(signoffGroups(resp))[0]?.noNote).toBe(true);
  });
});

describe("reconcile", () => {
  const prev = [group("e1", "a", "b", "c"), group("", "d", "e")];

  it("is the incoming list when nothing is kept", () => {
    const incoming = [group("e1", "a", "c")];
    expect(ids(reconcile(prev, incoming, new Set()))).toEqual(["e1:a,c"]);
  });

  it("keeps a handled row in its place", () => {
    const incoming = [group("e1", "a", "c"), group("", "d", "e")];
    expect(ids(reconcile(prev, incoming, new Set(["b"])))).toEqual(["e1:a,b,c", ":d,e"]);
  });

  it("keeps a handled first row first and a handled last row last", () => {
    const incoming = [group("e1", "b", "c"), group("", "d")];
    expect(ids(reconcile(prev, incoming, new Set(["a", "e"])))).toEqual(["e1:a,b,c", ":d,e"]);
  });

  it("keeps consecutive handled rows in order", () => {
    const incoming = [group("e1", "a"), group("", "d", "e")];
    expect(ids(reconcile(prev, incoming, new Set(["b", "c"])))).toEqual(["e1:a,b,c", ":d,e"]);
  });

  it("brings back a group that emptied, before the first later group that is listed", () => {
    const three = [group("e1", "a"), group("e2", "b"), group("", "c")];
    const incoming = [group("", "c")];
    expect(ids(reconcile(three, incoming, new Set(["a"])))).toEqual(["e1:a", ":c"]);
    expect(ids(reconcile(three, [group("e1", "a")], new Set(["b"])))).toEqual(["e1:a", "e2:b"]);
  });

  it("drops a row that left without the user's write", () => {
    const incoming = [group("e1", "a", "c"), group("", "d", "e")];
    expect(ids(reconcile(prev, incoming, new Set(["x"])))).toEqual(["e1:a,c", ":d,e"]);
  });

  it("does not duplicate a kept row that is still listed", () => {
    const incoming = [group("e1", "a", "b", "c"), group("", "d", "e")];
    expect(ids(reconcile(prev, incoming, new Set(["b"])))).toEqual(["e1:a,b,c", ":d,e"]);
  });

  it("is stable when applied again to its own result", () => {
    const incoming = [group("e1", "a", "c"), group("", "d", "e")];
    const once = reconcile(prev, incoming, new Set(["b"]));
    expect(ids(reconcile(once, incoming, new Set(["b"])))).toEqual(ids(once));
  });

  it("does not change its inputs", () => {
    const incoming = [group("e1", "a", "c")];
    reconcile(prev, incoming, new Set(["b"]));
    expect(ids(incoming)).toEqual(["e1:a,c"]);
    expect(ids(prev)).toEqual(["e1:a,b,c", ":d,e"]);
  });

  describe("keeps the order on show", () => {
    it("does not follow the server when it reorders rows", () => {
      expect(ids(reconcile(prev, [group("e1", "c", "a", "b"), group("", "e", "d")], new Set()))).toEqual(["e1:a,b,c", ":d,e"]);
    });

    it("does not follow the server when it reorders epic groups", () => {
      expect(ids(reconcile(prev, [group("", "d", "e"), group("e1", "c", "b", "a")], new Set()))).toEqual(["e1:a,b,c", ":d,e"]);
    });

    it("inserts a new row after the nearest row before it in the server's order", () => {
      expect(ids(reconcile(prev, [group("e1", "a", "x", "b", "c"), group("", "d", "e")], new Set()))).toEqual(["e1:a,x,b,c", ":d,e"]);
      expect(ids(reconcile(prev, [group("e1", "a", "b", "c", "y"), group("", "d", "e")], new Set()))).toEqual(["e1:a,b,c,y", ":d,e"]);
    });

    it("inserts a new row ahead of the rows on show when the server sorts it first", () => {
      expect(ids(reconcile(prev, [group("e1", "x", "a", "b", "c"), group("", "d", "e")], new Set()))).toEqual(["e1:x,a,b,c", ":d,e"]);
    });

    it("inserts a new epic group at its sorted spot without moving the others", () => {
      const three = [group("e1", "a"), group("e3", "c")];
      expect(ids(reconcile(three, [group("e1", "a"), group("e2", "b"), group("e3", "c")], new Set()))).toEqual(["e1:a", "e2:b", "e3:c"]);
      expect(ids(reconcile(three, [group("e0", "z"), group("e1", "a"), group("e3", "c")], new Set()))).toEqual(["e0:z", "e1:a", "e3:c"]);
      expect(ids(reconcile(three, [group("e1", "a"), group("e3", "c"), group("e4", "d")], new Set()))).toEqual(["e1:a", "e3:c", "e4:d"]);
    });

    it("puts a new row in the group on show, and keeps a handled row in place around it", () => {
      expect(ids(reconcile(prev, [group("e1", "a", "n", "c"), group("", "d", "e")], new Set(["b"])))).toEqual(["e1:a,n,b,c", ":d,e"]);
    });

    it("takes the new data of a row that stays", () => {
      const out = reconcile(prev, [group("e1", "c", "a", "b"), group("", "d", "e")].map((g) => ({ ...g, rows: g.rows.map((r) => ({ ...r, priority: 0 })) })), new Set());
      expect(flatRows(out).map((r) => r.priority)).toEqual([0, 0, 0, 0, 0]);
    });

    it("is the server's order on a first load", () => {
      expect(ids(reconcile([], [group("", "d"), group("e1", "c", "a")], new Set()))).toEqual([":d", "e1:c,a"]);
    });

    it("leaves the order alone when a handled row is removed, whatever the server sends", () => {
      const shown = reconcile(prev, [group("e1", "a", "c"), group("", "d", "e")], new Set(["b"]));
      const after = removeRow(shown, "b");
      expect(ids(reconcile(after, [group("", "d", "e"), group("e1", "c", "a")], new Set()))).toEqual(["e1:a,c", ":d,e"]);
    });
  });
});

describe("selection and auto-advance", () => {
  const groups = [group("e1", "a", "b", "c"), group("", "d", "e")];

  it("counts and finds unhandled rows", () => {
    expect(unhandledCount(groups, done("b", "d"))).toBe(3);
    expect(firstUnhandled(groups, done("a", "b"))).toBe("c");
    expect(firstUnhandled(groups, done("a", "b", "c", "d", "e"))).toBeNull();
  });

  it("moves to the next row below that is not handled", () => {
    expect(nextUnhandled(groups, "a", done("a"))).toBe("b");
    expect(nextUnhandled(groups, "a", done("a", "b"))).toBe("c");
    expect(nextUnhandled(groups, "c", done("c"))).toBe("d"); // across groups
  });

  it("falls back to the nearest row above when none is left below", () => {
    expect(nextUnhandled(groups, "e", done("e"))).toBe("d");
    expect(nextUnhandled(groups, "e", done("e", "d"))).toBe("c");
  });

  it("returns null when everything is handled", () => {
    expect(nextUnhandled(groups, "b", done("a", "b", "c", "d", "e"))).toBeNull();
    expect(nextUnhandled([group("e1", "a")], "a", done("a"))).toBeNull();
  });

  it("selects the named row, the first unhandled, or flags a vanished one", () => {
    expect(selectionFor(groups, done(), "c")).toEqual({ id: "c", vanished: false });
    expect(selectionFor(groups, done("a"), null)).toEqual({ id: "b", vanished: false });
    expect(selectionFor(groups, done("a", "b", "c", "d", "e"), null)).toEqual({ id: "a", vanished: false });
    expect(selectionFor(groups, done(), "gone")).toEqual({ id: "gone", vanished: true });
    expect(selectionFor([], done(), null)).toEqual({ id: null, vanished: false });
  });

  it("counts ready rows that are not handled", () => {
    const rows = [row("a", { ready: true }), row("b", { ready: true }), row("c")];
    expect(readyCount(rows, done("b"))).toBe(1);
  });

  it("counts what is left in a tab: not handled and not waiting", () => {
    const gs: DeskGroup[] = [{ epic: "e1", rows: [row("a"), row("b", { waiting: true }), row("c")] }, { epic: "", rows: [row("d", { waiting: true })] }];
    expect(openCount(gs, done())).toBe(2);
    expect(openCount(gs, done("a"))).toBe(1);
    expect(openCount(gs, done("a", "c"))).toBe(0);
    expect(openCount([], done())).toBe(0);
  });

  it("Skip is nextUnhandled: it moves on without marking anything, and finds nothing on the last row", () => {
    const gs = [group("e1", "a", "b"), group("", "c")];
    expect(nextUnhandled(gs, "a", done())).toBe("b");
    expect(nextUnhandled(gs, "b", done())).toBe("c"); // across groups
    expect(nextUnhandled(gs, "c", done())).toBe("b"); // the last row: the nearest one above
    expect(nextUnhandled([group("e1", "a")], "a", done())).toBeNull(); // nothing else: the view says so
    expect(nextUnhandled(gs, "c", done("a", "b"))).toBeNull();
  });
});

describe("ready versus waiting", () => {
  const w = (id: string, extra: Partial<DeskRow> = {}) => row(id, { waiting: true, ...extra });
  // e1: ready a, waiting x, ready b; no epic: waiting y, ready c.
  const gs: DeskGroup[] = [
    { epic: "e1", title: "Epic one", rows: [row("a"), w("x"), row("b")] },
    { epic: "", rows: [w("y"), row("c")] },
  ];

  it("splits each epic group into its ready and its waiting rows, keeping the order", () => {
    const { ready, waiting } = splitWaiting(gs);
    expect(ids(ready)).toEqual(["e1:a,b", ":c"]);
    expect(ids(waiting)).toEqual(["e1:x", ":y"]);
    expect(ready[0]?.title).toBe("Epic one");
    expect(waiting[0]?.title).toBe("Epic one");
  });

  it("leaves a group out of the side where it has no rows", () => {
    expect(ids(splitWaiting([group("e1", "a"), { epic: "e2", rows: [w("x")] }]).ready)).toEqual(["e1:a"]);
    expect(ids(splitWaiting([group("e1", "a"), { epic: "e2", rows: [w("x")] }]).waiting)).toEqual(["e2:x"]);
    expect(splitWaiting([])).toEqual({ ready: [], waiting: [] });
    expect(splitWaiting([group("e1", "a")]).waiting).toEqual([]);
  });

  it("moves a row from the waiting side to the ready side when its wait clears", () => {
    const before = [{ epic: "e1", rows: [row("a"), w("x")] }];
    expect(ids(splitWaiting(before).waiting)).toEqual(["e1:x"]);
    // The next snapshot, reconciled with what is on show: x keeps its place, but is ready now.
    const after = reconcile(before, [{ epic: "e1", rows: [row("x"), row("a")] }], new Set());
    expect(ids(after)).toEqual(["e1:a,x"]);
    expect(splitWaiting(after).waiting).toEqual([]);
    expect(ids(splitWaiting(after).ready)).toEqual(["e1:a,x"]);
  });

  it("starts on the first ready row and never on a waiting one", () => {
    expect(firstUnhandled(gs, done())).toBe("a");
    expect(firstUnhandled(gs, done("a"))).toBe("b");
    expect(firstUnhandled(gs, done("a", "b", "c"))).toBeNull(); // only waiting rows are left
    expect(selectionFor(gs, done(), null)).toEqual({ id: "a", vanished: false });
    expect(selectionFor(gs, done("a", "b", "c"), null)).toEqual({ id: "a", vanished: false }); // all handled: the first ready row
    expect(selectionFor([{ epic: "", rows: [w("x")] }], done(), null)).toEqual({ id: null, vanished: false });
  });

  it("keeps a selection that names a waiting row", () => {
    expect(selectionFor(gs, done(), "x")).toEqual({ id: "x", vanished: false });
  });

  it("Skip and the move after an answer pass over the waiting rows", () => {
    expect(nextUnhandled(gs, "a", done())).toBe("b"); // x is skipped
    expect(nextUnhandled(gs, "b", done())).toBe("c"); // y is skipped
    expect(nextUnhandled(gs, "c", done())).toBe("b"); // the nearest ready one above, not y
    expect(nextUnhandled(gs, "c", done("a", "b"))).toBeNull(); // only waiting rows are left: nothing to move to
  });

  it("walks the waiting rows when the current row is waiting", () => {
    expect(nextUnhandled(gs, "x", done())).toBe("y");
    expect(nextUnhandled(gs, "y", done())).toBe("x"); // the last waiting row: the nearest one above
    expect(nextUnhandled(gs, "x", done("y"))).toBeNull(); // the only other waiting row is handled
    expect(nextUnhandled([{ epic: "", rows: [w("x")] }], "x", done())).toBeNull(); // the only waiting row
  });

  it("a row that is not listed any more walks the ready rows", () => {
    expect(nextUnhandled(gs, "gone", done())).toBe("a");
  });

  it("names the kind a waiting row waits for", () => {
    expect(waitChip({ waitKind: "capture" })).toBe("capture");
    expect(waitChip({ waitKind: "build", waitingOn: "a mock of it" })).toBe("build"); // the recorded kind wins
    expect(waitChip({ answered: true, waitKind: "mock" })).toBe("answered");
    // No recorded wait: guessed from the note, else "waiting".
    expect(waitChip({ waitingOn: "an HTML mock of both layouts" })).toBe("mock");
    expect(waitChip({ waitingOn: "a poet direction, then an HTML Mock" })).toBe("mock");
    expect(waitChip({ waitingOn: "a new artifact" })).toBe("artifact");
    expect(waitChip({ waitingOn: "something" })).toBe("waiting");
    expect(waitChip({})).toBe("waiting");
  });

  it("carries the wait kind, time and answer of an inbox item onto its row", () => {
    const resp: InboxResponse = {
      total: 3,
      ready_to_judge: 0,
      waiting: 3,
      groups: [
        {
          epic: "",
          ready_to_judge: 0,
          items: [
            {
              id: "d1",
              title: "D1",
              label: "needs-design",
              category: "design",
              awaiting_labels: ["needs-design"],
              priority: 2,
              status: "open",
              ready_to_judge: false,
              waiting: true,
              waiting_on: "a clearer mock",
              wait: { on: "mock", note: "a clearer mock", at: "2026-03-01T10:00:00Z", by: "poet" },
              updated_at: "2026-03-01T10:00:00Z",
            },
            {
              id: "d2",
              title: "D2",
              label: "needs-design",
              category: "design",
              awaiting_labels: ["needs-design"],
              priority: 2,
              status: "open",
              ready_to_judge: false,
              waiting: true,
              waiting_on: "the agent to act on your answer",
              answer: { text: "compact", at: "2026-03-02T10:00:00Z" },
              updated_at: "2026-03-02T10:00:00Z",
            },
            {
              id: "d3",
              title: "D3",
              label: "needs-design",
              category: "design",
              awaiting_labels: ["needs-design"],
              priority: 2,
              status: "open",
              ready_to_judge: false,
              waiting: true,
              waiting_on: "an HTML mock",
              updated_at: "2026-03-03T10:00:00Z",
            },
          ],
        },
      ],
    };
    const [d1, d2, d3] = flatRows(questionGroups(resp, "design"));
    expect(d1).toMatchObject({ waiting: true, waitingOn: "a clearer mock", waitKind: "mock", waitAt: "2026-03-01T10:00:00Z" });
    expect(d1).not.toHaveProperty("answered");
    expect(d2).toMatchObject({ waiting: true, answered: true });
    expect(d2).not.toHaveProperty("waitKind");
    expect(d3).not.toHaveProperty("waitKind");
    expect(d3).not.toHaveProperty("waitAt");
  });

  const now = Date.parse("2026-03-01T13:00:00Z");
  it("words the waiting notice of a pane, leaving out what is missing", () => {
    const wait = { on: "mock", note: "an HTML mock of both layouts", by: "poet", at: "2026-03-01T10:00:00Z" };
    expect(waitNotice({ waiting_on: "an HTML mock of both layouts", wait }, now)).toBe(
      "Waiting on a mock: an HTML mock of both layouts. Set by poet 3 h ago. You can still answer.",
    );
    expect(waitNotice({ wait: { on: "capture", at: "2026-03-01T10:00:00Z" } }, now)).toBe("Waiting on a capture. Set 3 h ago. You can still answer.");
    expect(waitNotice({ wait: { on: "artifact", by: "agent" } }, now)).toBe("Waiting on an artifact. Set by agent. You can still answer.");
    expect(waitNotice({ wait: { on: "build" } }, now)).toBe("Waiting on a build. You can still answer.");
    expect(waitNotice({ wait: { on: "build", note: "the 0.3 build." } }, now)).toBe("Waiting on a build: the 0.3 build. You can still answer.");
    // No recorded wait (an older bead): the server's guess.
    expect(waitNotice({ waiting_on: "an HTML mock" }, now)).toBe("Waiting on: an HTML mock. You can still answer.");
  });

  it("words the notice of an answered question", () => {
    expect(waitNotice({ waiting_on: "the agent to act on your answer", answer: { text: "compact", at: "2026-03-01T12:00:00Z" } }, now)).toBe(
      "You answered 1 h ago and the agent has not acted on it yet. You can still answer.",
    );
  });
});

describe("pane helpers", () => {
  it("picks the link to judge: mock, then capture, then artifact, then build", () => {
    const l = (kind: string, url: string) => ({ kind, url, source: "typed" });
    // The preference is by kind, not by position in the list.
    expect(judgeLink([l("doc", "u1"), l("artifact", "u2"), l("mock", "u3")])?.url).toBe("u3");
    expect(judgeLink([l("build", "u1"), l("artifact", "u2"), l("capture", "u3")])?.url).toBe("u3");
    expect(judgeLink([l("build", "u1"), l("artifact", "u2")])?.url).toBe("u2");
    expect(judgeLink([l("doc", "u1"), l("build", "u2")])?.url).toBe("u2");
    expect(judgeLink([l("mock", "u1"), l("mock", "u2")])?.url).toBe("u1");
    expect(judgeLink([l("commit", "u1")])).toBeUndefined();
    expect(judgeLink([])).toBeUndefined();
  });

  it("puts the build first on the Playtest tab only", () => {
    const l = (kind: string, url: string) => ({ kind, url, source: "typed" });
    const links = [l("mock", "m"), l("build", "b"), l("capture", "c")];
    expect(judgeLink(links, "playtest")?.url).toBe("b");
    expect(judgeLink(links, "design")?.url).toBe("m");
    expect(judgeLink(links, "decision")?.url).toBe("m");
    expect(judgeLink(links)?.url).toBe("m");
    // No build: the usual order.
    expect(judgeLink([l("capture", "c"), l("mock", "m")], "playtest")?.url).toBe("m");
  });

  it("tells a build a browser can open from a path or a commit", () => {
    expect(isWebUrl("https://example.com/build/7")).toBe(true);
    expect(isWebUrl("http://localhost:8080/")).toBe(true);
    expect(isWebUrl("C:\\builds\\game.exe")).toBe(false);
    expect(isWebUrl("builds/game.zip")).toBe(false);
    expect(isWebUrl("abc1234")).toBe(false);
  });

  it("summarises an answer", () => {
    const opts = [
      { key: "a", text: "Stripe" },
      { key: "b", text: "Adyen", recommended: true },
    ];
    expect(answerSummary(opts, "a", "")).toBe("(a) Stripe");
    expect(answerSummary(opts, "", "")).toBe(""); // nothing picked, nothing posted: the recommended one is not pre-selected
    expect(answerSummary(opts, "", "just a note")).toBe("just a note");
    expect(answerSummary(opts, "a", " cheaper ")).toBe("(a) Stripe — cheaper");
    expect(answerSummary([], "", " free text ")).toBe("free text");
  });

  it("collapses a long description", () => {
    expect(isLongText("one\ntwo")).toBe(false);
    expect(isLongText("1\n2\n3\n4\n5\n6")).toBe(false);
    expect(isLongText("1\n2\n3\n4\n5\n6\n7")).toBe(true);
    expect(isLongText("x".repeat(601))).toBe(true);
  });

  const counts = (o: Partial<Record<ListTab, number>> = {}): Record<ListTab, number> => ({ decision: 0, spec: 0, design: 0, playtest: 0, approval: 0, signoff: 0, ...o });
  const line = (c: Parameters<typeof summaryParts>[0]) => summaryParts(c).map((p) => `${p.n} ${p.text} ${p.tab}`);

  it("builds the summary line: one part for each list tab with something in it, in tab order", () => {
    expect(line({ counts: counts({ decision: 2, design: 1, playtest: 3, approval: 4, signoff: 2 }) })).toEqual([
      "2 decisions await you decision",
      "1 design to review design",
      "3 playtests playtest",
      "4 beads await approval approval",
      "2 sign-offs pending signoff",
    ]);
    expect(line({ counts: counts({ decision: 1, spec: 1, playtest: 1, approval: 1, signoff: 1 }) })).toEqual([
      "1 decision awaits you decision",
      "1 spec to define spec",
      "1 playtest playtest",
      "1 bead awaits approval approval",
      "1 sign-off pending signoff",
    ]);
  });

  it("says 'Nothing awaits you', not a link, when every list tab is empty", () => {
    expect(summaryParts({ counts: counts() })).toEqual([{ n: null, text: "Nothing awaits you", tab: null }]);
    const withPipe = summaryParts({ counts: counts(), pipeline: { total: 4, stale: 1 } });
    expect(withPipe.map((p) => p.text)).toEqual(["Nothing awaits you", "in progress (1 stale)"]);
  });

  it("ends with the pipeline's part once it has loaded", () => {
    const withPipe = summaryParts({ counts: counts({ design: 1 }), pipeline: { total: 4, stale: 1 } });
    expect(withPipe.at(-1)).toEqual({ n: 4, text: "in progress (1 stale)", tab: "pipeline" });
    expect(summaryParts({ counts: counts(), pipeline: { total: 2, stale: 0 } }).at(-1)?.text).toBe("in progress");
    expect(summaryParts({ counts: counts({ design: 1 }), pipeline: null }).some((p) => p.tab === "pipeline")).toBe(false);
  });

  it("leaves out the parts with nothing to say", () => {
    expect(summaryParts({ counts: counts({ decision: 2, signoff: 1 }) }).map((p) => p.tab)).toEqual(["decision", "signoff"]);
  });

  it("words each list tab's part and its empty state", () => {
    expect(LIST_TABS.map((t) => listPartText(t, 2))).toEqual([
      "decisions await you",
      "specs to define",
      "designs to review",
      "playtests",
      "beads await approval",
      "sign-offs pending",
    ]);
    expect(EMPTY_STATE.decision).toEqual({ heading: "No decision awaits you", body: "No open bead carries needs-decision." });
    expect(EMPTY_STATE.design).toEqual({ heading: "No design to review", body: "No open bead carries needs-design." });
    expect(EMPTY_STATE.playtest).toEqual({ heading: "Nothing to playtest", body: "No open bead carries needs-playtest." });
    expect(EMPTY_STATE.spec.body).toBe("No open bead carries needs-spec.");
    expect(LIST_TABS.map((t) => LIST_LABEL[t])).toEqual(["Decisions", "Specs", "Designs", "Playtests", "Pending approvals", "Pending sign-offs"]);
    expect(KIND_LABEL.playtest).toBe("Playtest");
  });
});

describe("nav badge", () => {
  const q = (o: Partial<Record<"decision" | "spec" | "design" | "playtest", number>>) => ({ decision: 0, spec: 0, design: 0, playtest: 0, ...o });

  it("adds the ready questions, the approvals and the sign-offs, 0 until meta arrived", () => {
    expect(badgeCount({ questions: q({ decision: 2, design: 1, playtest: 3 }), approval_pending: 4, signoff_pending: 2 })).toBe(12);
    expect(badgeCount({ questions: q({}), approval_pending: 0, signoff_pending: 0 })).toBe(0);
    expect(badgeCount({ questions: q({ spec: 1 }), approval_pending: 2, signoff_pending: 0 })).toBe(3);
    expect(badgeCount(null)).toBe(0);
    expect(badgeCount(undefined)).toBe(0);
  });

  it("leaves waiting questions out", () => {
    expect(badgeCount({ questions: { ...q({ decision: 1 }), waiting: 7 }, approval_pending: 0, signoff_pending: 0 })).toBe(1);
  });

  it("reads a server without the question counts as zero", () => {
    expect(badgeCount({ approval_pending: 1, signoff_pending: 1 })).toBe(2);
  });

  it("titles it with the parts above 0", () => {
    expect(badgeTitle({ questions: q({ decision: 2, design: 1 }), approval_pending: 0, signoff_pending: 3 })).toBe("2 decisions · 1 design · 3 sign-offs");
    expect(badgeTitle({ questions: q({ playtest: 1, spec: 2 }), approval_pending: 1, signoff_pending: 1 })).toBe("2 specs · 1 playtest · 1 approval · 1 sign-off");
    expect(badgeTitle({ questions: q({}), approval_pending: 0, signoff_pending: 0 })).toBe("Nothing awaits you");
    expect(badgeTitle(null)).toBe("Nothing awaits you");
  });
});

describe("tab kinds", () => {
  it("separates the tabs you act on from the tables you look at", () => {
    for (const t of ["decision", "spec", "design", "playtest", "approval", "signoff"] as const) expect(isListTab(t)).toBe(true);
    expect(isListTab("pipeline")).toBe(false);
    expect(isListTab("metrics")).toBe(false);
    expect(LIST_TABS).toEqual(["decision", "spec", "design", "playtest", "approval", "signoff"]);
  });

  it("tells the question tabs from the gates", () => {
    expect(isQuestionTab("playtest")).toBe(true);
    expect(isQuestionTab("approval")).toBe(false);
    expect(isQuestionTab("signoff")).toBe(false);
    expect(isQuestionTab("pipeline")).toBe(false);
  });
});
describe("pipeline", () => {
  const NOW = Date.parse("2026-03-10T12:00:00Z");

  it("orders the stage counts: known stages in pipeline order, others by name, unstaged last", () => {
    expect(stageCounts({ unstaged: 1, review: 2, code: 1, zeta: 1, alpha: 3, scout: 0 })).toEqual([
      { stage: "code", n: 1 },
      { stage: "review", n: 2 },
      { stage: "alpha", n: 3 },
      { stage: "zeta", n: 1 },
      { stage: "unstaged", n: 1 },
    ]);
  });

  it("summarises the fixture: total, stale, then the stages", () => {
    const s = pipelineSummary(pipeline as PipelineResponse);
    expect(s.counts).toEqual(["3 in progress", "1 stale", "code 1", "review 1", "unstaged 1"]);
    expect(s.hint).toBe("Stale: no activity for 2h, or the lease expired.");
    expect(pipelineSummary({ total: 0, stale: 0, by_stage: {}, stale_after: "2h" }).counts).toEqual(["0 in progress"]);
  });

  it("formats the time left on a lease", () => {
    expect(timeLeft("2026-03-10T12:12:00Z", NOW)).toBe("12m");
    expect(timeLeft("2026-03-10T12:00:20Z", NOW)).toBe("1m");
    expect(timeLeft("2026-03-10T13:05:00Z", NOW)).toBe("1h05m");
    expect(timeLeft("2026-03-10T14:00:00Z", NOW)).toBe("2h");
    expect(timeLeft("2026-03-12T14:00:00Z", NOW)).toBe("2d");
    expect(timeLeft("2026-03-10T12:00:00Z", NOW)).toBe("");
    expect(timeLeft("2026-03-09T12:00:00Z", NOW)).toBe("");
    expect(timeLeft("not a date", NOW)).toBe("");
  });

  it("flags a stale row with its reason and a live lease with the time left", () => {
    const rows = (pipeline as PipelineResponse).rows;
    expect(pipelineFlag(rows[0]!, NOW)).toEqual({ tone: "stale", text: "⚠ no activity for 8d2h" });
    expect(pipelineFlag(rows[1]!, NOW)).toEqual({ tone: "", text: "" }); // staged, no lease
    expect(pipelineFlag(rows[2]!, NOW)).toEqual({ tone: "lease", text: "lease 12m left" });
    expect(pipelineFlag({ stale: true, lease_expires_at: "2026-03-10T12:12:00Z" }, NOW).tone).toBe("stale"); // stale wins
  });
});

describe("metrics", () => {
  it("formats a row in the TUI's columns", () => {
    const r = sliceMetrics as SliceMetricsResponse;
    expect(metricsCells(r.epics[0]!)).toEqual({
      epic: "fx-epic",
      title: "Checkout epic",
      slices: "2",
      outcome: "1/1",
      revPerSlice: "2.0",
      firstPass: "50%",
      tests: "6",
      red: "1",
      minPerSlice: "60",
      tokens: "32/4/1 (1?)", // 500 rounds up; one slice logged no tokens
      esc: "1",
    });
  });

  it("formats the total row and a no-epic row, and survives zero slices", () => {
    const r = sliceMetrics as SliceMetricsResponse;
    expect(metricsCells(r.total)).toMatchObject({ epic: "all", slices: "3", outcome: "2/1", firstPass: "33%", tokens: "32/4/1 (2?)" });
    const none = { ...r.total, epic: "", epic_title: undefined, slices: 0, review_rounds: 0, first_pass_approvals: 0, slice_wall_minutes: 0 };
    expect(metricsCells(none)).toMatchObject({ epic: "(no epic)", title: "", revPerSlice: "0.0", firstPass: "0%", minPerSlice: "0" });
  });
});

describe("handled rows linger, whoever handled them", () => {
  const prev = [group("e1", "a", "b", "c"), group("", "d")];

  // The server reloads and announces the change before it answers the POST, so the refetch without
  // the row can land first. The row is pinned when the write is sent, so the order does not matter.
  it("keeps a row pinned at click when the refetch lands before the write's response", () => {
    const pinnedAtClick = new Set(["b"]);
    const refetch = [group("e1", "a", "c"), group("", "d")];
    expect(departedIds(prev, refetch, pinnedAtClick)).toEqual([]);
    const shown = reconcile(prev, refetch, pinnedAtClick);
    expect(ids(shown)).toEqual(["e1:a,b,c", ":d"]);
    // The response arrives later: nothing changes.
    expect(ids(reconcile(shown, refetch, pinnedAtClick))).toEqual(["e1:a,b,c", ":d"]);
  });

  it("would have dropped it for good when pinned only after the response (the old order)", () => {
    const refetch = [group("e1", "a", "c"), group("", "d")];
    const dropped = reconcile(prev, refetch, new Set());
    expect(ids(dropped)).toEqual(["e1:a,c", ":d"]);
    expect(ids(reconcile(dropped, refetch, new Set(["b"])))).toEqual(["e1:a,c", ":d"]); // too late
  });

  it("reports a row that left without a write from this desk", () => {
    const refetch = [group("e1", "a"), group("", "d")];
    expect(departedIds(prev, refetch, new Set())).toEqual(["b", "c"]);
    expect(departedIds(prev, refetch, new Set(["b"]))).toEqual(["c"]);
    expect(departedIds(prev, prev, new Set())).toEqual([]);
  });

  it("reports nothing on the first load", () => {
    expect(departedIds([], [group("e1", "a")], new Set())).toEqual([]);
  });

  it("lets a departed row linger when the view pins it, then drops it after the unpin", () => {
    const refetch = [group("e1", "a", "c"), group("", "d")];
    const gone = departedIds(prev, refetch, new Set());
    expect(gone).toEqual(["b"]);
    const lingering = reconcile(prev, refetch, new Set(gone));
    expect(ids(lingering)).toEqual(["e1:a,b,c", ":d"]);
    // After the linger the view takes the row out and unpins it: it does not come back or count as departed.
    const after = removeRow(lingering, "b");
    expect(ids(after)).toEqual(["e1:a,c", ":d"]);
    expect(departedIds(after, refetch, new Set())).toEqual([]);
    expect(ids(reconcile(after, refetch, new Set()))).toEqual(["e1:a,c", ":d"]);
  });

  it("removeRow drops an emptied group and changes nothing else", () => {
    expect(ids(removeRow([group("e1", "a"), group("", "d", "e")], "a"))).toEqual([":d,e"]);
    expect(ids(removeRow(prev, "zzz"))).toEqual(ids(prev));
  });

  it("names the elsewhere outcome and lingers two seconds", () => {
    expect(OUTCOME_LABEL.elsewhere).toBe("Handled elsewhere");
    expect(LINGER_MS).toBe(2000);
  });
});

// beads-bha: an agent rewrites a bead's label (needs-spec removed, then put back) while it is on
// show. The first snapshot lacks the row, so it is marked handled elsewhere; the next lists it again.
describe("a row that left and came back is not handled elsewhere", () => {
  const elsewhere = (tab: string, ...list: string[]): Outcomes => new Map(list.map((i) => [i, { kind: "elsewhere" as const, tab }]));

  it("reports the row the tab lists again after it was marked elsewhere", () => {
    const prev = [group("", "a", "b")];
    const gap = [group("", "a")];
    const gone = departedIds(prev, gap, new Set());
    expect(gone).toEqual(["b"]);
    const marked = elsewhere("spec", ...gone);
    // The label is back before the linger is over: b is listed again but still carries the mark.
    const back = [group("", "a", "b")];
    expect(returnedIds("spec", back, marked)).toEqual(["b"]);
    // The row is placed by the listing, in its old place.
    expect(ids(reconcile(reconcile(prev, gap, new Set(gone)), back, new Set()))).toEqual([":a,b"]);
  });

  it("reports it after the linger removed the row too (it comes back as a new row)", () => {
    const prev = [group("", "a", "b")];
    const gap = [group("", "a")];
    const gone = departedIds(prev, gap, new Set());
    const lingering = reconcile(prev, gap, new Set(gone));
    const after = removeRow(lingering, "b"); // the unpin
    const back = [group("", "a", "b")];
    expect(departedIds(after, back, new Set())).toEqual([]);
    expect(ids(reconcile(after, back, new Set()))).toEqual([":a,b"]);
    expect(returnedIds("spec", back, elsewhere("spec", "b"))).toEqual(["b"]);
  });

  it("leaves alone a row still absent, one handled here, and one that left another tab", () => {
    const list = [group("", "a")];
    expect(returnedIds("spec", list, elsewhere("spec", "b"))).toEqual([]);
    expect(returnedIds("spec", list, done("a"))).toEqual([]); // answered from this desk: its own linger
    expect(returnedIds("signoff", list, elsewhere("approval", "a"))).toEqual([]);
    expect(returnedIds("spec", [], elsewhere("spec", "a"))).toEqual([]);
  });

  it("does not call a row that only moved to another tab handled elsewhere", () => {
    const prev = [group("", "a", "b")];
    const specNow = [group("", "a")];
    expect(departedIds(prev, specNow, new Set())).toEqual(["b"]);
    expect(departedIds(prev, specNow, new Set(), new Set(["a", "b"]))).toEqual([]);
    // A row the whole response lacks is still handled elsewhere.
    expect(departedIds(prev, specNow, new Set(), new Set(["a"]))).toEqual(["b"]);
  });
});

describe("deferred questions", () => {
  const d = (id: string, extra: Partial<DeskRow> = {}) => row(id, { deferred: true, ...extra });
  const w = (id: string) => row(id, { waiting: true });
  // e1: ready a, deferred x, waiting y, ready b; no epic: deferred z, ready c.
  const gs: DeskGroup[] = [
    { epic: "e1", title: "Epic one", rows: [row("a"), d("x"), w("y"), row("b")] },
    { epic: "", rows: [d("z"), row("c")] },
  ];

  it("maps the inbox fixture: a deferred item keeps its date and reason, and is neither ready nor waiting", () => {
    const resp = inboxDeferred as InboxResponse;
    const rows = flatRows(questionGroups(resp, "playtest"));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: "fx-snooze", deferred: true, deferUntil: "2026-03-17T12:00:00Z", deferReason: "after the demo", ready: false, waiting: false });
    const ice = flatRows(questionGroups(resp, "spec"))[0];
    expect(ice).toMatchObject({ id: "fx-ice", deferred: true, ready: false, waiting: false });
    expect(ice).not.toHaveProperty("deferUntil");
    expect(ice).not.toHaveProperty("deferReason");
    // The open one is untouched.
    expect(flatRows(questionGroups(resp, "decision"))[0]).not.toHaveProperty("deferred");
  });

  it("leaves deferred items out of the tab counts", () => {
    expect(questionCounts(inboxDeferred as InboxResponse)).toEqual({ decision: 1, spec: 0, design: 0, playtest: 0 });
  });

  it("a deferred item that also waits is deferred only", () => {
    const resp: InboxResponse = {
      total: 1,
      ready_to_judge: 0,
      waiting: 0,
      deferred: 1,
      groups: [
        {
          epic: "",
          ready_to_judge: 0,
          items: [
            { id: "d1", title: "D1", label: "needs-design", category: "design", awaiting_labels: ["needs-design"], priority: 2, status: "deferred", ready_to_judge: true, waiting: true, waiting_on: "a mock", deferred: true, updated_at: "2026-03-01T10:00:00Z" },
          ],
        },
      ],
    };
    const [r] = flatRows(questionGroups(resp, "design"));
    expect(r).toMatchObject({ deferred: true, waiting: false, ready: false });
    expect(sectionOf(r as DeskRow)).toBe("deferred");
  });

  it("puts a row in one section: deferred beats waiting", () => {
    expect(sectionOf(row("a"))).toBe("ready");
    expect(sectionOf(w("a"))).toBe("waiting");
    expect(sectionOf(d("a"))).toBe("deferred");
    expect(sectionOf({ waiting: true, deferred: true })).toBe("deferred");
  });

  it("splits each epic group into ready, waiting and deferred rows, keeping the order", () => {
    const s = splitSections(gs);
    expect(ids(s.ready)).toEqual(["e1:a,b", ":c"]);
    expect(ids(s.waiting)).toEqual(["e1:y"]);
    expect(ids(s.deferred)).toEqual(["e1:x", ":z"]);
    expect(s.deferred[0]?.title).toBe("Epic one");
    expect(splitSections([])).toEqual({ ready: [], waiting: [], deferred: [] });
    // The older two-way split leaves a deferred row in neither side.
    expect(ids(splitWaiting(gs).ready)).toEqual(["e1:a,b", ":c"]);
  });

  it("counts only the ready rows as what is left in a tab", () => {
    expect(openCount(gs, done())).toBe(3);
    expect(openCount(gs, done("a"))).toBe(2);
  });

  it("Skip and the move after an answer pass over deferred rows, and walk them from a deferred row", () => {
    expect(nextUnhandled(gs, "a", done())).toBe("b");
    expect(nextUnhandled(gs, "b", done())).toBe("c");
    expect(nextUnhandled(gs, "c", done("a", "b"))).toBeNull();
    expect(firstUnhandled(gs, done("a", "b", "c"))).toBeNull();
    expect(nextUnhandled(gs, "x", done())).toBe("z");
    expect(nextUnhandled(gs, "z", done())).toBe("x");
  });

  it("selects the first ready row, never a deferred one, and keeps a named deferred row", () => {
    expect(selectionFor(gs, done(), null)).toEqual({ id: "a", vanished: false });
    expect(selectionFor([{ epic: "", rows: [d("x")] }], done(), null)).toEqual({ id: null, vanished: false });
    expect(selectionFor(gs, done(), "x")).toEqual({ id: "x", vanished: false });
  });

  it("deferring a row moves it to the Deferred section without reordering the rest", () => {
    const before: DeskGroup[] = [{ epic: "e1", rows: [row("a"), row("b"), row("c")] }];
    // The next snapshot lists b as deferred (and sorts it last, as the server does).
    const after = reconcile(before, [{ epic: "e1", rows: [row("a"), row("c"), d("b")] }], new Set(["b"]));
    expect(ids(after)).toEqual(["e1:a,b,c"]); // nothing on show moved
    const s = splitSections(after);
    expect(ids(s.ready)).toEqual(["e1:a,c"]);
    expect(ids(s.deferred)).toEqual(["e1:b"]);
  });

  it("undeferring moves it back to its place in the list", () => {
    const before: DeskGroup[] = [{ epic: "e1", rows: [row("a"), d("b"), row("c")] }];
    const after = reconcile(before, [{ epic: "e1", rows: [row("a"), row("b"), row("c")] }], new Set());
    expect(ids(splitSections(after).ready)).toEqual(["e1:a,b,c"]);
    expect(splitSections(after).deferred).toEqual([]);
  });

  it("maps a deferred approval with its date and reason", () => {
    const resp: ApprovalResponse = {
      total: 2,
      deferred: 1,
      groups: [
        {
          epic: "",
          items: [
            { id: "ap-1", title: "One", issue_type: "task", priority: 1, created_at: "2026-03-01T00:00:00Z", state: "pending" },
            { id: "ap-2", title: "Two", issue_type: "task", priority: 0, created_at: "2026-03-01T00:00:00Z", state: "pending", deferred: true, defer_until: "2026-03-17T12:00:00Z", defer_reason: "later" },
          ],
        },
      ],
    };
    const [one, two] = flatRows(approvalGroups(resp));
    expect(one).not.toHaveProperty("deferred");
    expect(two).toMatchObject({ id: "ap-2", deferred: true, deferUntil: "2026-03-17T12:00:00Z", deferReason: "later" });
    expect(openCount(approvalGroups(resp), done())).toBe(1);
  });

  it("labels the Deferred outcome", () => {
    expect(OUTCOME_LABEL.deferred).toBe("Deferred");
  });
});