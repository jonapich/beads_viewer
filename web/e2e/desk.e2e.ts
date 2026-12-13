import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, row, test, writeResponse } from "./fixtures";

// The agent desk (beads-c2o.11). The real tracker covers the flows; page.route mocks cover what a
// small fixture cannot reach (a stale claim, an empty metrics report). The desk beads in the
// fixture manifest (deskA, deskB, deskSignoff, claimed, sliced) belong to this file; the actions
// e2e owns the older decision and signoff beads, so the two never race.

const fixture = (name: string): string => readFileSync(new URL(`../src/lib/api/__fixtures__/${name}`, import.meta.url), "utf8");
const pipelineFixture = fixture("pipeline.json");
const sliceMetricsEmpty = fixture("slice-metrics-empty.json");

const json = (body: string, etag: string) => ({ status: 200, contentType: "application/json", headers: { ETag: etag }, body });

/** The ready questions (waiting ones left out) + approval_pending + signoff_pending of /meta, as the nav badge counts them. */
async function badgeTotal(page: Page, base: string): Promise<number> {
  const meta = (await (await page.request.get(base + "/api/v1/meta")).json()) as {
    counts: { questions: { decision: number; spec: number; design: number; playtest: number }; approval_pending: number; signoff_pending: number };
  };
  const q = meta.counts.questions;
  return q.decision + q.spec + q.design + q.playtest + meta.counts.approval_pending + meta.counts.signoff_pending;
}

/** The requests that are not a GET (a write), collected from now on. */
function collectWrites(page: Page): string[] {
  const writes: string[] = [];
  page.on("request", (r) => {
    if (r.method() !== "GET") writes.push(`${r.method()} ${r.url()}`);
  });
  return writes;
}

/** The toast area: Skip says "Nothing else in <tab>." there when no other row is left. */
const toastArea = (page: Page) => page.getByRole("log", { name: "Notifications" });

/** The POST of the approve-all request, started before the click so the response is not missed. */
const approveAllResponse = (page: Page) =>
  page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/v1/approval/approve");

/** A tab button of the desk (not a list row, whose name starts with its kind chip). */
const tabButton = (page: Page, name: RegExp) => page.locator(".seg").getByRole("button", { name });

const deskLink = (page: Page) => page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /Agent desk/ });

test.describe("agent desk", () => {
  test.beforeEach(async ({ page, rw }) => {
    await rw.signIn(page);
  });

  test("/ opens the desk in place, and there is no Overview", async ({ page, rw }) => {
    const entries = await page.evaluate(() => history.length);
    await page.goto(rw.base + "/");
    await expect(page).toHaveURL(/\/desk(\?|$)/);
    await expect(page.getByRole("heading", { level: 1, name: "Agent desk" })).toBeVisible();
    await expect(deskLink(page)).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("link", { name: "Overview" })).toHaveCount(0);
    // The redirect replaced "/" instead of adding a history entry: loading "/" costs exactly one entry.
    expect(await page.evaluate(() => history.length)).toBe(entries + 1);
  });

  test("the nav badge counts the ready questions, approvals and sign-offs, and the desk opens on the Decision tab", async ({ page, rw, tracker: { ids } }) => {
    const total = await badgeTotal(page, rw.base);
    // deskA, deskB, deskSpec, the ready design, the two ready playtests, deskSignoff and the six pending approvals at least; the waiting questions are left out.
    expect(total).toBeGreaterThanOrEqual(13);
    await expect(deskLink(page).locator(".badge")).toHaveText(String(total));
    await expect(deskLink(page).locator(".badge")).toHaveAttribute("title", /decisions? · .*1 spec · 1 design · 2 playtests · \d+ approvals · \d+ sign-offs?$/);

    await deskLink(page).click();
    await expect(page).toHaveURL(/\/desk\?tab=decision&id=/);
    await expect(page.getByRole("heading", { level: 1, name: "Agent desk" })).toBeVisible();
    await expect(tabButton(page, /^Decision/)).toHaveAttribute("aria-pressed", "true");
    // Eight tabs, in this order, and no Inbox.
    await expect(page.locator(".seg button")).toHaveText([/^Decision/, /^Spec/, /^Design/, /^Playtest/, /^Approval/, /^Sign-off/, /^Pipeline/, /^Metrics/]);
    await expect(tabButton(page, /^Inbox/)).toHaveCount(0);
    // Each question tab counts what the user can act on: the waiting questions (two designs, one playtest) are not counted.
    await expect(tabButton(page, /^Spec/).locator(".n")).toHaveText("1");
    await expect(tabButton(page, /^Design/).locator(".n")).toHaveText("1");
    await expect(tabButton(page, /^Playtest/).locator(".n")).toHaveText("2");
    // Each part of the summary line links to its tab.
    await expect(page.locator(".summary").getByRole("button", { name: /1 spec to define/ })).toBeVisible();
    await expect(page.locator(".summary").getByRole("button", { name: /1 design to review/ })).toBeVisible();
    await expect(page.locator(".summary").getByRole("button", { name: /2 playtests/ })).toBeVisible();
    await expect(page.locator(`[data-row="${ids.deskA}"]`)).toBeVisible();
    await expect(page.locator(`[data-row="${ids.deskB}"]`)).toBeVisible();
    // The selected row's pane has the answer form.
    await expect(page.locator('[data-desk-list] [aria-current="true"]')).toHaveCount(1);
    await expect(page.getByRole("button", { name: "Post answer" })).toBeVisible();
    // The pane header's id is the link to the full issue page; there is no separate "Open issue" link.
    const selectedId = (await page.locator(".pane").getAttribute("data-pane")) ?? "";
    await expect(page.locator(".pane").getByRole("link", { name: selectedId })).toHaveAttribute("href", `/issues/${selectedId}`);
    await expect(page.getByRole("link", { name: /^Open issue/ })).toHaveCount(0);
  });

  test("an old ?tab=inbox link opens the default tab", async ({ page, rw }) => {
    await page.goto(`${rw.base}/desk?tab=inbox`);
    await expect(page).toHaveURL(/\/desk\?tab=decision&id=/);
    await expect(tabButton(page, /^Decision/)).toHaveAttribute("aria-pressed", "true");
    await expect(tabButton(page, /^Inbox/)).toHaveCount(0);
  });

  test("each question tab lists only its own category, named by its chip and its list label", async ({ page, rw, tracker: { ids } }) => {
    await page.goto(`${rw.base}/desk?tab=spec`);
    const spec = page.locator("[data-desk-list]");
    await expect(spec.getByRole("group", { name: "Specs" })).toBeVisible();
    await expect(spec.locator("[data-row]")).toHaveCount(1);
    await expect(spec.locator(`[data-row="${ids.deskSpec}"] .kt`)).toHaveText("Spec");

    await tabButton(page, /^Playtest/).click();
    await expect(page).toHaveURL(/tab=playtest/);
    const list = page.locator("[data-desk-list]");
    await expect(list.getByRole("group", { name: "Playtests" })).toBeVisible();
    await expect(list.locator("[data-row]")).toHaveCount(2);
    await expect(list.locator(`[data-row="${ids.deskPlaytest}"] .kt`)).toHaveText("Playtest");
    await expect(list.locator(`[data-row="${ids.deskA}"]`)).toHaveCount(0);
    await expect(page.locator(".pane .kt")).toHaveText("Playtest");
  });

  test("Skip on the Decision tab moves to another row and writes nothing", async ({ page, rw, tracker: { ids } }) => {
    const writes = collectWrites(page);
    await page.goto(`${rw.base}/desk?tab=decision&id=${ids.deskB}`);
    const pane = page.locator(".pane");
    await expect(pane).toHaveAttribute("data-pane", ids.deskB);
    await pane.getByRole("button", { name: "Skip" }).click();
    await expect(pane).not.toHaveAttribute("data-pane", ids.deskB);
    const skipped = page.locator(`[data-row="${ids.deskB}"]`);
    await expect(skipped).toBeVisible(); // skipped, not handled
    await expect(skipped).not.toContainText("Answered");
    expect(writes).toEqual([]);
  });

  test("Skip on the only row of a tab says there is nothing else, and writes nothing", async ({ page, rw, tracker: { ids } }) => {
    const writes = collectWrites(page);
    await page.goto(`${rw.base}/desk?tab=spec&id=${ids.deskSpec}`);
    const pane = page.locator(".pane");
    await expect(pane).toHaveAttribute("data-pane", ids.deskSpec);
    await pane.getByRole("button", { name: "Skip" }).click();
    await expect(toastArea(page)).toContainText("Nothing else in Spec.");
    await expect(pane).toHaveAttribute("data-pane", ids.deskSpec); // the selection stays
    expect(writes).toEqual([]);
  });

  test("Skip on the Design tab passes over the waiting rows: the one ready design has nothing else after it", async ({ page, rw, tracker: { ids } }) => {
    const writes = collectWrites(page);
    await page.goto(`${rw.base}/desk?tab=design&id=${ids.deskDesignReady}`);
    const pane = page.locator(".pane");
    await expect(pane).toHaveAttribute("data-pane", ids.deskDesignReady);
    await pane.getByRole("button", { name: "Skip" }).click();
    await expect(toastArea(page)).toContainText("Nothing else in Design.");
    await expect(pane).toHaveAttribute("data-pane", ids.deskDesignReady); // the selection stays; the waiting rows are not Skip targets
    expect(writes).toEqual([]);
  });

  test("Skip on a waiting row goes to the next waiting row, and writes nothing", async ({ page, rw, tracker: { ids } }) => {
    const writes = collectWrites(page);
    await page.goto(`${rw.base}/desk?tab=design&id=${ids.deskDesign}`);
    const pane = page.locator(".pane");
    await expect(pane).toHaveAttribute("data-pane", ids.deskDesign);
    // The selected row is waiting, so its section is open (a selection is never hidden behind the header).
    const list = page.locator("[data-desk-list]");
    await expect(list.getByRole("button", { name: /^Waiting · / })).toHaveAttribute("aria-expanded", "true");
    await pane.getByRole("button", { name: "Skip" }).click();
    await expect(pane).toHaveAttribute("data-pane", ids.deskDesignWait); // the other waiting row, not the ready one
    await pane.getByRole("button", { name: "Skip" }).click();
    await expect(pane).toHaveAttribute("data-pane", ids.deskDesign); // the last waiting row: the nearest one above
    expect(writes).toEqual([]);
  });

  test("Skip on the Playtest tab moves to the other playtest and writes nothing", async ({ page, rw, tracker: { ids } }) => {
    const writes = collectWrites(page);
    await page.goto(`${rw.base}/desk?tab=playtest&id=${ids.deskPlaytest}`);
    const pane = page.locator(".pane");
    await expect(pane).toHaveAttribute("data-pane", ids.deskPlaytest);
    await pane.getByRole("button", { name: "Skip" }).click();
    await expect(pane).toHaveAttribute("data-pane", ids.deskPlaytestB);
    await expect(page.locator(`[data-row="${ids.deskPlaytest}"]`)).toBeVisible();
    expect(writes).toEqual([]);
  });

  test("Sign-off: Skip moves to another pending sign-off and writes nothing", async ({ page, rw, tracker: { ids } }) => {
    const writes = collectWrites(page);
    await page.goto(`${rw.base}/desk?tab=signoff&id=${ids.captured}`);
    const pane = page.locator(".pane");
    await expect(pane).toHaveAttribute("data-pane", ids.captured);
    await pane.getByRole("button", { name: "Skip" }).click();
    await expect(pane).not.toHaveAttribute("data-pane", ids.captured);
    await expect(page.locator(`[data-row="${ids.captured}"]`)).toBeVisible();
    expect(writes).toEqual([]);
  });

  test("Design and Playtest: ready rows first, the waiting ones under a collapsed header that opens on click and stays open", async ({ page, rw, tracker: { ids } }) => {
    await page.goto(`${rw.base}/desk?tab=design`);
    const list = page.locator("[data-desk-list]");
    const ready = list.locator(`[data-row="${ids.deskDesignReady}"]`);
    await expect(ready).toBeVisible();
    // The ready row is the one selected on arrival; the waiting rows are not in the list until the header opens.
    await expect(page.locator(".pane")).toHaveAttribute("data-pane", ids.deskDesignReady);
    const header = list.getByRole("button", { name: "Waiting · 2" });
    await expect(header).toHaveAttribute("aria-expanded", "false");
    await expect(list.locator(`[data-row="${ids.deskDesign}"]`)).toHaveCount(0);
    await expect(list.locator(`[data-row="${ids.deskDesignWait}"]`)).toHaveCount(0);
    // Every row above the header is ready, so the row carries no tag; the group header says how many are.
    await expect(ready).not.toContainText("Ready to judge");
    await expect(list.locator(".gh").first()).toContainText("1 ready to judge");
    // Waiting rows are not counted anywhere: the tab count is the one ready design.
    await expect(tabButton(page, /^Design/).locator(".n")).toHaveText("1");

    await header.click();
    await expect(header).toHaveAttribute("aria-expanded", "true");
    const wait = list.locator(`[data-section="waiting"] [data-row="${ids.deskDesignWait}"]`);
    await expect(wait).toBeVisible();
    // The wait-kind chip replaces the status chip; the note and the time say what it waits for.
    await expect(wait.locator(".wk")).toHaveText("mock");
    await expect(wait.locator(".kt")).toHaveCount(0);
    await expect(wait).toContainText("Waiting on: a dark-theme mock of the badges");
    await expect(wait).toContainText(/ · (just now|\d+ [mhd] ago)/);
    await expect(wait).not.toContainText("Ready to judge");
    await expect(tabButton(page, /^Design/).locator(".n")).toHaveText("1");

    // It stays open for the visit, and each tab keeps its own state.
    await tabButton(page, /^Playtest/).click();
    await expect(page).toHaveURL(/tab=playtest/);
    const playHeader = list.getByRole("button", { name: /^Waiting · \d+$/ });
    await expect(playHeader).toHaveAttribute("aria-expanded", "false");
    await expect(list.locator(`[data-row="${ids.deskPlaytestWait}"]`)).toHaveCount(0);
    await tabButton(page, /^Design/).click();
    await expect(list.getByRole("button", { name: "Waiting · 2" })).toHaveAttribute("aria-expanded", "true");
    await expect(wait).toBeVisible();
    await list.getByRole("button", { name: "Waiting · 2" }).click();
    await expect(list.getByRole("button", { name: "Waiting · 2" })).toHaveAttribute("aria-expanded", "false");
    await expect(wait).toHaveCount(0);
  });

  test("a waiting row's pane says what it waits for and still lets the user answer", async ({ page, rw, tracker: { ids } }) => {
    await page.goto(`${rw.base}/desk?tab=design&id=${ids.deskDesignWait}`);
    const pane = page.locator(".pane");
    await expect(pane).toHaveAttribute("data-pane", ids.deskDesignWait);
    await expect(pane.getByRole("status").filter({ hasText: "Waiting on a mock" })).toContainText(
      /Waiting on a mock: a dark-theme mock of the badges\. Set .*(just now|\d+ [mhd] ago)\. You can still answer\./,
    );
    await expect(pane.getByRole("link", { name: /^Open / })).toHaveCount(0);
    // The form works (the notice is information, not a lock); nothing is posted here.
    await expect(pane.getByRole("radio", { name: /Go ahead/ })).toBeEnabled();
    await pane.getByRole("radio", { name: /Go ahead/ }).click();
    await expect(pane.getByRole("button", { name: "Post answer" })).toBeEnabled();
  });

  test("a ready design offers its mock; a playtest offers its build, opened when it is a URL and copied when it is a path", async ({ page, rw, context, tracker: { ids } }) => {
    await page.goto(`${rw.base}/desk?tab=design&id=${ids.deskDesignReady}`);
    const pane = page.locator(".pane");
    await expect(pane).toHaveAttribute("data-pane", ids.deskDesignReady);
    const open = pane.getByRole("link", { name: "Open mock ↗" });
    await expect(open).toHaveAttribute("href", "https://example.invalid/mock/receipt-colour");
    await expect(open).toHaveAttribute("target", "_blank");
    await expect(pane.getByRole("status")).toHaveCount(0); // ready: no waiting notice

    await page.goto(`${rw.base}/desk?tab=playtest&id=${ids.deskPlaytestB}`);
    await expect(pane).toHaveAttribute("data-pane", ids.deskPlaytestB);
    await expect(pane.getByRole("link", { name: "Open build ↗" })).toHaveAttribute("href", "https://example.invalid/builds/0.3");

    // A path (or a commit) cannot be opened from a page: shown as text, with a copy button.
    await page.goto(`${rw.base}/desk?tab=playtest&id=${ids.deskPlaytest}`);
    await expect(pane).toHaveAttribute("data-pane", ids.deskPlaytest);
    await expect(pane.getByRole("link", { name: /^Open / })).toHaveCount(0);
    const build = pane.locator("[data-build]");
    await expect(build).toContainText("Build");
    await expect(build.locator("code")).toHaveText("builds/game-0.3.zip");
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: rw.base });
    await build.getByRole("button", { name: "Copy build" }).click();
    await expect(toastArea(page)).toContainText("Copied the build");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("builds/game-0.3.zip");
  });

  test("Playtest: answering marks the row, advances, removes needs-playtest and drops the nav badge", async ({ page, rw, tracker }) => {
    const { deskPlaytest, deskPlaytestB } = tracker.ids;
    const before = await badgeTotal(page, rw.base);
    await page.goto(`${rw.base}/desk?tab=playtest&id=${deskPlaytest}`);
    const pane = page.locator(".pane");
    await expect(pane).toHaveAttribute("data-pane", deskPlaytest);
    await expect(pane.locator(".kt")).toHaveText("Playtest");
    await expect(pane).toContainText("Needs your playtest");
    expect(tracker.show(deskPlaytest).labels).toContain("needs-playtest");

    await pane.getByRole("radio", { name: /Go ahead/ }).click();
    const post = writeResponse(page, "POST", deskPlaytest, "/answer");
    await page.getByRole("button", { name: "Post answer" }).click();

    // Before the POST has an answer: the row says Answered and the selection has moved on to the other playtest.
    const answered = page.locator(`[data-row="${deskPlaytest}"]`);
    await expect(answered).toContainText("Answered");
    await expect(answered).toContainText("(a) Go ahead");
    await expect(page.locator(".pane")).toHaveAttribute("data-pane", deskPlaytestB);

    expect((await post).status()).toBe(200);
    expect(tracker.show(deskPlaytest).labels ?? []).not.toContain("needs-playtest");
    await expect(answered).toHaveCount(0); // lingered, then left
    await expect(deskLink(page).locator(".badge")).toHaveText(String(before - 1));
  });
  test("Decision: answering marks the row and advances at once, and the row leaves after the linger", async ({ page, rw, tracker }) => {
    const { deskA } = tracker.ids;
    await page.goto(`${rw.base}/desk?tab=decision&id=${deskA}`);
    const pane = page.locator(".pane");
    await expect(pane).toHaveAttribute("data-pane", deskA);
    await expect(pane.getByRole("heading", { level: 2 })).toHaveText("Desk question one");
    expect(tracker.show(deskA).labels).toContain("needs-decision");

    // Nothing is pre-selected (the recommended option only carries a tag): Post is off and nothing is previewed.
    await expect(pane.getByRole("radio", { checked: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Post answer" })).toBeDisabled();
    await expect(pane.locator("[data-preview]")).toHaveCount(0);
    await pane.getByRole("radio", { name: /Go ahead/ }).click();
    await expect(pane.locator("[data-preview]")).toContainText("Will post when you click Post answer:");
    await expect(pane.locator("[data-preview]")).toContainText("Decision: (a) Go ahead");
    await pane.getByLabel("Add a note (optional)").fill("e2e desk answer");
    const post = writeResponse(page, "POST", deskA, "/answer");
    await page.getByRole("button", { name: "Post answer" }).click();

    // Optimistic: the row says Answered and the selection has moved on while bd is still working, i.e.
    // before the POST has an answer. (bd takes a second or more per step; these assertions need not wait for it.)
    const answered = page.locator(`[data-row="${deskA}"]`);
    await expect(answered).toContainText("Answered");
    await expect(answered).toContainText("(a) Go ahead");
    await expect(answered).not.toHaveAttribute("aria-current", "true");
    const selected = page.locator('[data-desk-list] [aria-current="true"]');
    await expect(selected).toHaveCount(1);
    await expect(selected).not.toHaveAttribute("data-row", deskA);
    await expect(selected).not.toContainText("Answered");
    const id = await selected.getAttribute("data-row");
    expect(id).toBeTruthy();
    expect(new URL(page.url()).searchParams.get("id")).toBe(id);
    await expect(pane).toHaveAttribute("data-pane", id ?? "");

    expect((await post).status()).toBe(200);
    // bd has the answer; the handled row lingers about two seconds, muted, and then leaves the list.
    expect(tracker.show(deskA).labels ?? []).not.toContain("needs-decision");
    const comments = tracker.json<{ text: string }[]>("comments", deskA, "--json");
    expect(comments.map((c) => c.text).join("\n")).toContain("e2e desk answer");
    await expect(answered).toHaveCount(0);
    await expect(selected).toHaveCount(1);
  });

  // beads-bha: an agent rewrites the label of a bead that is on show (remove, then add back). The
  // snapshot in between lacks the bead, so the desk says "Handled elsewhere"; when the label is back
  // the bead still awaits the user and must read as the awaiting row it is.
  test("a bead whose label an agent rewrites in the background is not left as 'Handled elsewhere'", async ({ page, rw, tracker }) => {
    const { id } = tracker.json<{ id: string }>("create", "--json", "Desk spec rewrite", "--type", "task", "--label", "needs-spec", "--description", "Question: Which rule?");
    try {
      tracker.export();
      await page.goto(`${rw.base}/desk?tab=spec&id=${id}`);
      const line = page.locator(`[data-row="${id}"]`);
      await expect(line).toBeVisible();
      await expect(line).not.toContainText("Handled elsewhere");

      tracker.bd("update", id, "--remove-label", "needs-spec");
      tracker.export();
      await expect(line).toContainText("Handled elsewhere");

      tracker.bd("update", id, "--add-label", "needs-spec");
      tracker.export();
      // Back in the queue: listed, with no mark (it may have lingered out of the list first, and comes back).
      await expect(line).toHaveCount(1);
      await expect(line).not.toContainText("Handled elsewhere");
      await line.click();
      await expect(page.locator(".pane")).toHaveAttribute("data-pane", id);
      await expect(page.locator(".pane")).not.toContainText("no longer awaits you");
      await expect(page.locator(".pane").getByRole("button", { name: "Post answer" })).toBeVisible();
    } finally {
      tracker.bd("close", id);
      tracker.export();
    }
  });

  test("Design: a question with no mock yet is listed as waiting, says so and can still be answered", async ({ page, rw, tracker }) => {
    const { deskDesign } = tracker.ids;
    await page.goto(`${rw.base}/desk?tab=design&id=${deskDesign}`);
    const pane = page.locator(".pane");
    await expect(pane).toHaveAttribute("data-pane", deskDesign);
    await expect(pane.locator(".kt")).toHaveText("Design");
    // A bead from before waits existed (no --wait-on): the chip and the note come from its description.
    const waitRow = page.locator(`[data-desk-list] [data-section="waiting"] [data-row="${deskDesign}"]`);
    await expect(waitRow).toContainText("Waiting on: an HTML mock of both layouts");
    await expect(waitRow.locator(".wk")).toHaveText("mock");
    await expect(tabButton(page, /^Design/).locator(".n")).toHaveText("1"); // the ready design only: waiting rows are not counted
    await expect(pane.getByRole("status").filter({ hasText: "Waiting on:" })).toContainText("Waiting on: an HTML mock of both layouts. You can still answer.");

    // The notice is information, not a lock: the form works as it does on the issue page.
    const post = pane.getByRole("button", { name: "Post answer" });
    await expect(pane.getByRole("radio", { name: /Compact/ })).toBeEnabled();
    await expect(post).toBeDisabled(); // nothing picked yet: not blocked by the missing mock, just nothing to post
    await pane.getByRole("radio", { name: /Compact/ }).click();
    await expect(post).toBeEnabled();
    const answer = writeResponse(page, "POST", deskDesign, "/answer");
    await post.click();
    expect((await answer).status()).toBe(200);
    expect(tracker.show(deskDesign).labels ?? []).not.toContain("needs-design");
  });
  // ---- Design review (beads-07x). deskDesignReady is "never written" (the Defer flows and the Skip tests share
  // it), so the two POSTs are answered by a mock: the requests are what these tests check, and the tracker's
  // side (a comment of kind answer or user, the label) is covered by the Go tests of pkg/api and pkg/tracker.

  /** Answers the POST of a write on `id` with a 200 and returns the bodies it received. */
  async function mockAnswer(page: Page, id: string): Promise<unknown[]> {
    const bodies: unknown[] = [];
    await page.route(`**/api/v1/issues/${id}/answer`, async (route) => {
      bodies.push(JSON.parse(route.request().postData() ?? "{}"));
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ id, generation: 99, data_hash: "mock" }) });
    });
    return bodies;
  }

  test("Design: Approve mock and Request changes sit on a ready design, with the options form under them", async ({ page, rw, tracker: { ids } }) => {
    await page.goto(`${rw.base}/desk?tab=design&id=${ids.deskDesignReady}`);
    const pane = page.locator(".pane");
    await expect(pane).toHaveAttribute("data-pane", ids.deskDesignReady);
    await expect(pane.getByRole("button", { name: "Approve mock" })).toBeEnabled();
    await expect(pane.getByRole("button", { name: /^Request changes/ })).toBeEnabled();
    await expect(pane.getByRole("button", { name: "Post answer" })).toBeVisible(); // the options still pick an answer
    // Other kinds keep their form alone.
    // (deskPlaytestB: the answer test of this file consumes deskPlaytest.)
    await page.goto(`${rw.base}/desk?tab=playtest&id=${ids.deskPlaytestB}`);
    await expect(pane).toHaveAttribute("data-pane", ids.deskPlaytestB);
    await expect(pane.getByRole("button", { name: "Post answer" })).toBeVisible();
    await expect(pane.getByRole("button", { name: "Approve mock" })).toHaveCount(0);
    await expect(pane.getByRole("button", { name: /^Request changes/ })).toHaveCount(0);
  });

  test("Design: Approve mock posts the answer 'approved', marks the row and moves on", async ({ page, rw, tracker: { ids } }) => {
    const id = ids.deskDesignReady;
    const bodies = await mockAnswer(page, id);
    await page.goto(`${rw.base}/desk?tab=design&id=${id}`);
    const pane = page.locator(".pane");
    await expect(pane).toHaveAttribute("data-pane", id);
    await pane.getByRole("button", { name: "Approve mock" }).click();
    await expect(page.locator(`[data-row="${id}"]`)).toContainText("Approved");
    await expect.poll(() => bodies).toEqual([{ text: "approved" }]);
    await expect(toastArea(page)).toContainText(`Approved the mock of ${id}`);
  });

  test("Design: Request changes posts the text as a change request and the card stays", async ({ page, rw, tracker: { ids } }) => {
    const id = ids.deskDesignReady;
    const bodies = await mockAnswer(page, id);
    await page.goto(`${rw.base}/desk?tab=design&id=${id}`);
    const pane = page.locator(".pane");
    await expect(pane).toHaveAttribute("data-pane", id);

    await pane.getByRole("button", { name: /^Request changes/ }).click();
    const send = pane.getByRole("button", { name: "Send changes" });
    await expect(send).toBeDisabled(); // nothing typed yet
    await pane.getByLabel("What should change?").fill("  make the receipt colour darker  ");
    await expect(send).toBeEnabled();
    await send.click();

    await expect.poll(() => bodies).toEqual([{ text: "make the receipt colour darker", changes: true }]);
    await expect(toastArea(page)).toContainText(`Changes requested on ${id}`);
    // Not handled: no mark on the row, the selection stays, the form closed and its draft is gone.
    const listed = page.locator(`[data-row="${id}"]`);
    await expect(listed).toBeVisible();
    await expect(listed).not.toContainText("Approved");
    await expect(listed).not.toContainText("Answered");
    await expect(pane).toHaveAttribute("data-pane", id);
    await expect(pane.getByLabel("What should change?")).toHaveCount(0);
    await pane.getByRole("button", { name: /^Request changes/ }).click();
    await expect(pane.getByLabel("What should change?")).toHaveValue("");
  });

  test("Approval: the tab lists pending beads by epic with type, priority and creator, and the pane shows the whole description", async ({ page, rw, tracker: { ids } }) => {
    await page.goto(`${rw.base}/desk?tab=approval&id=${ids.apOne}`);
    await expect(page.getByRole("button", { name: /^Approval/ })).toHaveAttribute("aria-pressed", "true");
    const list = page.locator("[data-desk-list]");
    const row = list.locator(`[data-row="${ids.apOne}"]`);
    await expect(row).toContainText(ids.apOne);
    await expect(row).toContainText("Approval target");
    await expect(row.getByRole("img", { name: "feature" })).toBeVisible();
    await expect(row.locator("[data-p]")).toHaveText("P4");
    await expect(row).toContainText(/by .+ · /);
    // Grouped by epic: the two children sit under their epic, which offers Approve all for both.
    const header = list.locator(".gh").filter({ hasText: ids.apEpic });
    await expect(header).toContainText("Approval epic");
    await expect(header.getByRole("button", { name: "Approve all (2)" })).toBeVisible();
    await expect(list.locator(`[data-row="${ids.apA}"]`)).toBeVisible();

    const pane = page.locator(".pane");
    await expect(pane).toHaveAttribute("data-pane", ids.apOne);
    await expect(pane.locator(".kt")).toHaveText("Approval");
    await expect(pane.getByRole("heading", { level: 2 })).toHaveText("Approval target");
    // The description is for judging the scope: shown whole, never collapsed behind "Show all".
    await expect(pane.getByText("Out of scope: adding a card")).toBeVisible();
    await expect(pane.getByRole("button", { name: "Show all" })).toHaveCount(0);
    await expect(pane.getByRole("button", { name: "Approve", exact: true })).toBeEnabled();
    await expect(pane.getByRole("button", { name: "Skip" })).toBeVisible();
    // The block is the title and the buttons, in this order, and nothing else.
    const block = pane.locator("[data-needs=\"Approval\"]");
    await expect(block).toContainText("Awaiting your approval");
    await expect(block.getByRole("button")).toHaveText(["Approve", "Request changes…", "Reject"]);
    await expect(pane.getByText("An agent filed this bead")).toHaveCount(0);
    await expect(pane.getByText("Rejecting closes the bead")).toHaveCount(0);
  });

  test("Approval: Request changes sends the note to the agent, keeps the bead out of ready and moves it to Waiting", async ({ page, rw, tracker }) => {
    const { apRevise } = tracker.ids;
    const before = await badgeTotal(page, rw.base);
    await page.goto(`${rw.base}/desk?tab=approval&id=${apRevise}`);
    const pane = page.locator(".pane");
    await expect(pane).toHaveAttribute("data-pane", apRevise);

    await pane.getByRole("button", { name: /^Request changes/ }).click();
    const note = pane.getByLabel("What should change?");
    const send = pane.getByRole("button", { name: "Send back" });
    await expect(send).toBeDisabled(); // a blank note is not sent
    await note.fill("split the API part into its own bead");
    await pane.getByRole("button", { name: "Cancel" }).click();
    await expect(note).toHaveCount(0);
    expect(tracker.show(apRevise).labels).toContain("needs-approval"); // nothing was sent
    await pane.getByRole("button", { name: /^Request changes/ }).click();
    await expect(note).toHaveValue("split the API part into its own bead");

    const post = writeResponse(page, "POST", apRevise, "/approval");
    await send.click();
    const row = page.locator(`[data-row="${apRevise}"]`);
    await expect(row).toContainText("Changes requested");
    expect((await post).status()).toBe(200);

    // The bead keeps the gate label, carries the state, and the note is a comment of kind user.
    expect(tracker.show(apRevise).labels).toContain("needs-approval");
    const shown = tracker.json<Array<{ metadata?: Record<string, string> }>>("show", apRevise, "--json")[0];
    expect(shown?.metadata?.approval).toBe("changes_requested");
    expect(shown?.metadata?.approval_note).toBe("split the API part into its own bead");
    const last = tracker.json<{ data?: unknown }>("comments", apRevise, "--kind", "user", "--last", "--json");
    expect(JSON.stringify(last)).toContain("split the API part into its own bead");

    // It left the count of what waits for the user, and now sits in the Waiting section of the tab.
    await expect(deskLink(page).locator(".badge")).toHaveText(String(before - 1));
    const waiting = page.locator("[data-desk-list]").getByRole("button", { name: /^Waiting/ });
    await expect(waiting).toBeVisible();
    await waiting.click();
    const waitingRow = page.locator(`[data-row="${apRevise}"]`);
    await expect(waitingRow).toContainText("split the API part into its own bead");

    // Opening it shows the state and the note, and it can still be approved or rejected.
    await waitingRow.click();
    await expect(pane).toContainText("Changes requested");
    await expect(pane.locator("[data-changes-note]")).toHaveText("split the API part into its own bead");
    await expect(pane.getByRole("button", { name: "Approve", exact: true })).toBeEnabled();
    await expect(pane.getByRole("button", { name: "Reject", exact: true })).toBeEnabled();
  });

  test("Approval: Request changes can wait for a capture, which returns the bead to the ready rows once it is linked", async ({ page, rw, tracker }) => {
    const { apWait } = tracker.ids;
    await page.goto(`${rw.base}/desk?tab=approval&id=${apWait}`);
    const pane = page.locator(".pane");
    await expect(pane).toHaveAttribute("data-pane", apWait);

    await pane.getByRole("button", { name: /^Request changes/ }).click();
    const choice = pane.getByRole("group", { name: "Before it comes back, wait for" });
    await expect(choice.locator("label.pill")).toHaveText(["Nothing", "Mock", "Capture", "Build"]);
    await expect(choice.getByRole("radio", { name: "Nothing" })).toBeChecked();
    await pane.getByLabel("What should change?").fill("need a capture to decide");
    await choice.locator("label.pill", { hasText: "Capture" }).click();
    await expect(choice.getByRole("radio", { name: "Capture" })).toBeChecked();
    // Cancel and reopen keeps the choice, like the note.
    await pane.getByRole("button", { name: "Cancel" }).click();
    await pane.getByRole("button", { name: /^Request changes/ }).click();
    await expect(choice.getByRole("radio", { name: "Capture" })).toBeChecked();

    const post = writeResponse(page, "POST", apWait, "/approval");
    await pane.getByRole("button", { name: "Send back" }).click();
    const res = await post;
    expect(res.status()).toBe(200);
    expect(JSON.parse(res.request().postData() ?? "{}")).toEqual({ changes: true, note: "need a capture to decide", wait_on: "capture" });

    // bd recorded the wait and the intent that returns the bead by itself.
    const shown = tracker.json<Array<{ metadata?: Record<string, string> }>>("show", apWait, "--json")[0];
    expect(shown?.metadata).toMatchObject({ approval: "changes_requested", approval_wait: "capture", wait: "capture" });

    // It sits under Waiting with a "capture" chip, out of the badge, and its pane says what it waits on.
    const list = page.locator("[data-desk-list]");
    await list.getByRole("button", { name: /^Waiting/ }).click();
    const waiting = list.locator(`[data-section="waiting"] [data-row="${apWait}"]`);
    await expect(waiting).toContainText("need a capture to decide");
    await expect(waiting.locator(".wk")).toHaveText("capture");
    const before = await badgeTotal(page, rw.base);
    await waiting.click();
    await expect(pane.locator("[data-wait]")).toContainText("Waiting on a capture");
    await expect(pane.locator("[data-changes-note]")).toHaveText("need a capture to decide");

    // The agent links the capture: no reload, the row leaves Waiting for the ready rows and the badge counts it.
    tracker.bd("link", "add", apWait, "--kind", "capture", "--url", "https://example.invalid/shot.png");
    tracker.export();
    await expect(list.locator(`[data-section="waiting"] [data-row="${apWait}"]`)).toHaveCount(0);
    const back = list.locator(`[data-row="${apWait}"]`);
    await expect(back).toHaveCount(1);
    await expect(back).not.toContainText("need a capture to decide");
    await expect(deskLink(page).locator(".badge")).toHaveText(String(before + 1));
    await expect(pane.locator("[data-wait]")).toHaveCount(0);
    await expect(pane.locator("[data-needs=\"Approval\"]")).toContainText("Awaiting your approval");
  });

  test("Approval: Skip moves to the next row without a write", async ({ page, rw, tracker: { ids } }) => {
    const writes: string[] = [];
    page.on("request", (r) => {
      if (r.method() !== "GET") writes.push(r.url());
    });
    await page.goto(`${rw.base}/desk?tab=approval&id=${ids.apOne}`);
    const pane = page.locator(".pane");
    await expect(pane).toHaveAttribute("data-pane", ids.apOne);
    await pane.getByRole("button", { name: "Skip" }).click();
    await expect(pane).not.toHaveAttribute("data-pane", ids.apOne);
    await expect(page.locator(`[data-row="${ids.apOne}"]`)).toBeVisible(); // skipped, not handled
    expect(writes).toEqual([]);
  });

  test("Approval: Approve all names a failed bead on its row only", async ({ page, rw, tracker: { ids } }) => {
    // Mocked: the second id fails, the first is approved; nothing is written to the tracker.
    let sent: string[] = [];
    await page.route("**/api/v1/approval/approve", async (route) => {
      sent = (JSON.parse(route.request().postData() ?? "{}") as { ids: string[] }).ids;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ approved: [sent[0]], failed: [{ id: sent[1], message: "bd: locked" }], generation: 99, data_hash: "mock" }),
      });
    });
    await page.goto(`${rw.base}/desk?tab=approval`);
    const header = page.locator("[data-desk-list] .gh").filter({ hasText: ids.apEpic2 });
    await header.getByRole("button", { name: "Approve all (2)" }).click();
    await header.getByRole("button", { name: "Approve", exact: true }).click();
    await expect.poll(() => sent.length).toBe(2);
    const [ok, bad] = sent as [string, string];
    await expect(page.locator(`[data-row="${ok}"]`)).toContainText("Approved");
    const failed = page.locator(`[data-row="${bad}"]`);
    await expect(failed).toContainText("Not saved");
    await expect(failed).not.toContainText("Approved");
    await expect(failed.locator(".tag.err")).toHaveAttribute("title", "bd: locked");
  });

  test("Approval: approving marks the row at once, advances, removes the label and drops the nav badge", async ({ page, rw, tracker }) => {
    const { apOne } = tracker.ids;
    const before = await badgeTotal(page, rw.base);
    await page.goto(`${rw.base}/desk?tab=approval&id=${apOne}`);
    const pane = page.locator(".pane");
    await expect(pane).toHaveAttribute("data-pane", apOne);
    expect(tracker.show(apOne).labels).toContain("needs-approval");

    const post = writeResponse(page, "POST", apOne, "/approval");
    await pane.getByRole("button", { name: "Approve", exact: true }).click();

    // Before the POST has an answer: the row already says Approved and the selection has moved on.
    const approved = page.locator(`[data-row="${apOne}"]`);
    await expect(approved).toContainText("Approved");
    await expect(approved).not.toHaveAttribute("aria-current", "true");
    await expect(page.locator('[data-desk-list] [aria-current="true"]')).toHaveCount(1);
    await expect(page.locator('[data-desk-list] [aria-current="true"]')).not.toHaveAttribute("data-row", apOne);

    expect((await post).status()).toBe(200);
    expect(tracker.show(apOne).labels ?? []).not.toContain("needs-approval");
    await expect(approved).toHaveCount(0); // lingered, then left
    await expect(deskLink(page).locator(".badge")).toHaveText(String(before - 1));
  });

  test("Approval: Reject asks for a reason, Cancel keeps the draft, and Reject and close closes the bead", async ({ page, rw, tracker }) => {
    const { apReject } = tracker.ids;
    await page.goto(`${rw.base}/desk?tab=approval&id=${apReject}`);
    const pane = page.locator(".pane");
    await expect(pane).toHaveAttribute("data-pane", apReject);

    await pane.getByRole("button", { name: "Reject", exact: true }).click();
    const reason = pane.getByLabel("Reason (optional, becomes the close reason)");
    await reason.fill("not this quarter");
    await pane.getByRole("button", { name: "Cancel" }).click();
    await expect(reason).toHaveCount(0);
    expect(tracker.show(apReject).status).toBe("open"); // nothing was sent
    await pane.getByRole("button", { name: "Reject", exact: true }).click();
    await expect(reason).toHaveValue("not this quarter");

    const post = writeResponse(page, "POST", apReject, "/approval");
    await pane.getByRole("button", { name: "Reject and close" }).click();
    const rejected = page.locator(`[data-row="${apReject}"]`);
    await expect(rejected).toContainText("Rejected");
    await expect(rejected).not.toHaveAttribute("aria-current", "true");

    expect((await post).status()).toBe(200);
    const shown = tracker.json<Array<{ status: string; close_reason?: string }>>("show", apReject, "--json")[0];
    expect(shown?.status).toBe("closed");
    expect(shown?.close_reason).toBe("Rejected: not this quarter");
    await expect(rejected).toHaveCount(0);
  });

  test("Approval: Approve all confirms inline, then approves the whole group with one request", async ({ page, rw, tracker }) => {
    const { apEpic, apA, apB } = tracker.ids;
    await page.goto(`${rw.base}/desk?tab=approval`);
    const header = page.locator("[data-desk-list] .gh").filter({ hasText: apEpic });
    await header.getByRole("button", { name: "Approve all (2)" }).click();
    await expect(header).toContainText("Approve 2 beads?");
    await header.getByRole("button", { name: "Cancel" }).click();
    await expect(header.getByRole("button", { name: "Approve all (2)" })).toBeVisible();
    expect(tracker.show(apA).labels).toContain("needs-approval"); // the cancel sent nothing

    await header.getByRole("button", { name: "Approve all (2)" }).click();
    const bodies: string[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST" && new URL(r.url()).pathname === "/api/v1/approval/approve") bodies.push(r.postData() ?? "");
    });
    const post = approveAllResponse(page);
    await header.getByRole("button", { name: "Approve", exact: true }).click();
    await expect(page.locator(`[data-row="${apA}"]`)).toContainText("Approved");
    await expect(page.locator(`[data-row="${apB}"]`)).toContainText("Approved");

    expect((await post).status()).toBe(200);
    expect(bodies).toHaveLength(1);
    expect((JSON.parse(bodies[0] ?? "{}") as { ids: string[] }).ids.sort()).toEqual([apA, apB].sort());
    expect(tracker.show(apA).labels ?? []).not.toContain("needs-approval");
    expect(tracker.show(apB).labels ?? []).not.toContain("needs-approval");
    await expect(page.locator(`[data-row="${apA}"]`)).toHaveCount(0);
    await expect(page.locator(`[data-row="${apB}"]`)).toHaveCount(0);
  });

  test("Sign-off: approving marks the row at once, removes the label and drops the nav badge", async ({ page, rw, tracker }) => {
    const { deskSignoff } = tracker.ids;
    const before = await badgeTotal(page, rw.base);
    await page.goto(`${rw.base}/desk?tab=signoff&id=${deskSignoff}`);
    await expect(page.locator(".pane")).toHaveAttribute("data-pane", deskSignoff);
    await expect(page.getByText("Keep carts 30 days")).toBeVisible(); // the call made on the user's behalf
    expect(tracker.show(deskSignoff).labels).toContain("needs-signoff");

    const post = writeResponse(page, "POST", deskSignoff, "/signoff");
    await page.getByRole("button", { name: "Approve", exact: true }).click();

    // Before the POST has an answer: the row already shows the result, and the selection has moved on
    // to another pending sign-off (the fixture has more than one).
    const approved = page.locator(`[data-row="${deskSignoff}"]`);
    await expect(approved).toContainText("Approved");
    await expect(approved).not.toHaveAttribute("aria-current", "true");
    await expect(page.locator('[data-desk-list] [aria-current="true"]')).toHaveCount(1);

    expect((await post).status()).toBe(200);
    expect(tracker.show(deskSignoff).labels ?? []).not.toContain("needs-signoff");
    await expect(page.locator(`[data-row="${deskSignoff}"]`)).toHaveCount(0); // lingered, then left

    if (before - 1 === 0) await expect(deskLink(page).locator(".badge")).toHaveCount(0);
    else await expect(deskLink(page).locator(".badge")).toHaveText(String(before - 1));
  });
  test("Pipeline: the claimed bead is listed with its stage, a row opens the drawer, and it refetches every minute", async ({ page, rw, tracker }) => {
    const { claimed } = tracker.ids;
    const requests: string[] = [];
    page.on("request", (r) => {
      if (new URL(r.url()).pathname === "/api/v1/pipeline") requests.push(r.url());
    });
    await page.clock.install();
    await page.goto(`${rw.base}/desk?tab=pipeline`);
    const tr = page.locator(`tr[data-id="${claimed}"]`);
    await expect(tr).toBeVisible();
    await expect(tr.locator(".tag")).toHaveText("code");
    await expect(tr).toContainText("Claimed target");
    await expect(page.getByText(/\d+ in progress/).first()).toBeVisible();
    await expect(page.getByRole("button", { name: /^Pipeline/ })).toHaveAttribute("aria-pressed", "true");

    // Staying on the tab, the pipeline is fetched again a minute later (staleness depends on the clock).
    const seen = requests.length;
    await page.clock.fastForward("01:05");
    await expect.poll(() => requests.length).toBeGreaterThan(seen);

    await tr.getByRole("button", { name: "Claimed target" }).click();
    const drawer = page.getByRole("complementary", { name: "Issue details" });
    await expect(drawer).toBeVisible();
    await expect(drawer).toContainText("Claimed target");
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
  });

  test("Pipeline: a stale claim is flagged with its reason", async ({ page, rw }) => {
    await page.route("**/api/v1/pipeline", (r) => r.fulfill(json(pipelineFixture, '"mock-pipeline"')));
    await page.goto(`${rw.base}/desk?tab=pipeline`);
    const stale = page.locator('tr[data-id="fx-c"]');
    await expect(stale).toHaveClass(/stale/);
    await expect(stale).toContainText("⚠ no activity for 8d2h");
    await expect(page.locator('tr[data-id="fx-a"]')).not.toHaveClass(/stale/);
    await expect(page.locator(".psum")).toContainText("3 in progress");
    await expect(page.locator(".psum")).toContainText("1 stale");
  });

  test("Metrics: the logged slice is summed per epic with a total row", async ({ page, rw }) => {
    await page.goto(`${rw.base}/desk?tab=metrics`);
    await expect(page.getByRole("button", { name: /^Metrics/ })).toHaveAttribute("aria-pressed", "true");
    // The fixture's one slice has no epic: Slices, ✓/✗, Rev/slice, 1st-pass, Tests, Red, Min/slice, Tokens k, Esc.
    const cells = page.locator('tr[data-metrics-row=""] td');
    await expect(cells).toHaveText(["(no epic)", "", "1", "1/0", "1.0", "100%", "3", "1", "20", "12/3/0", "0"]);
    await expect(page.locator("tr[data-metrics-total]")).toContainText("All · 1 epic");
  });

  test("Metrics: no slice metadata shows the empty state", async ({ page, rw }) => {
    await page.route("**/api/v1/slice-metrics", (r) => r.fulfill(json(sliceMetricsEmpty, '"mock-metrics"')));
    await page.goto(`${rw.base}/desk?tab=metrics`);
    await expect(page.getByText("No slice metrics")).toBeVisible();
    await expect(page.getByText("No bead carries slice_outcome metadata.")).toBeVisible();
  });

  // ---- Defer (beads-hbq.9). The question set aside in the fixture (deskDeferred) is only read; the flows
  // that write use deskDesignReady (the Design tab's one ready row) and put it back, so no other test sees it.

  test("Playtest: a deferred question sits in a collapsed Deferred section with its date and reason, out of every count", async ({ page, rw, tracker: { ids } }) => {
    const writes = collectWrites(page);
    await page.goto(`${rw.base}/desk?tab=playtest`);
    const list = page.locator("[data-desk-list]");
    // Not counted: /meta puts it in questions.deferred, and the tab, the badge and the summary line count only the other playtests
    // (how many is for the tests that answer them to say, so this one reads it from /meta).
    const meta = (await (await page.request.get(rw.base + "/api/v1/meta")).json()) as { counts: { questions: { playtest: number; deferred?: number } } };
    expect(meta.counts.questions.deferred).toBe(1);
    const open = meta.counts.questions.playtest;
    await expect(tabButton(page, /^Playtest/).locator(".n")).toHaveText(String(open));
    await expect(page.locator(".summary").getByRole("button", { name: new RegExp(`^${open} playtests?$`) })).toBeVisible();
    await expect(deskLink(page).locator(".badge")).toHaveText(String(await badgeTotal(page, rw.base)));
    // Under its own collapsed header, below the ready rows (and below Waiting).
    const header = list.getByRole("button", { name: "Deferred · 1" });
    await expect(header).toHaveAttribute("aria-expanded", "false");
    await expect(list.locator(`[data-row="${ids.deskDeferred}"]`)).toHaveCount(0);
    expect(await list.locator("[data-section]").evaluateAll((els) => els.map((e) => e.getAttribute("data-section")))).toEqual(["waiting", "deferred"]);

    await header.click();
    await expect(header).toHaveAttribute("aria-expanded", "true");
    const deferred = list.locator(`[data-section="deferred"] [data-row="${ids.deskDeferred}"]`);
    await expect(deferred).toBeVisible();
    // The pill carries the date; the reason is on the row's second line; the row can be undeferred in place.
    await expect(deferred.locator("[data-deferred]")).toHaveText(/^deferred · [A-Z][a-z]{2} \d{1,2}(, \d{4})?$/);
    await expect(deferred).toContainText("Deferred: after the demo");
    await expect(deferred).not.toContainText("Ready to judge");
    await expect(list.getByRole("button", { name: `Undefer ${ids.deskDeferred}` })).toBeEnabled();

    // Its pane says so and offers Undefer, not Defer; Skip stays on the deferred rows and writes nothing.
    await deferred.click();
    const pane = page.locator(".pane");
    await expect(pane).toHaveAttribute("data-pane", ids.deskDeferred);
    await expect(pane.locator("[data-deferred]")).toBeVisible();
    await expect(pane.getByRole("status").filter({ hasText: "Deferred until" })).toContainText(/Deferred until [A-Z][a-z]{2} \d{1,2}(, \d{4})?: after the demo\./);
    await expect(pane.getByRole("button", { name: "Undefer" })).toBeVisible();
    await expect(pane.getByRole("button", { name: "Defer", exact: true })).toHaveCount(0);
    await pane.getByRole("button", { name: "Skip" }).click();
    await expect(toastArea(page)).toContainText("Nothing else in Playtest.");
    await expect(pane).toHaveAttribute("data-pane", ids.deskDeferred);

    // Other lists show the pill too: the Issues list marks the bead as deferred.
    await page.goto(`${rw.base}/issues`);
    await expect(row(page, ids.deskDeferred).locator("[data-deferred]")).toHaveText(/^until [A-Z][a-z]{2} \d{1,2}/); // the info tag: a snowflake, then the date
    expect(writes).toEqual([]);
  });

  test("Defer: the pane's inline choice defers with a week and a reason, the row moves to the Deferred section, and Undefer brings it back", async ({ page, rw, tracker }) => {
    test.setTimeout(90_000);
    const { deskDesignReady: id } = tracker.ids;
    await page.goto(`${rw.base}/desk?tab=design&id=${id}`);
    const pane = page.locator(".pane");
    await expect(pane).toHaveAttribute("data-pane", id);
    const list = page.locator("[data-desk-list]");
    await expect(tabButton(page, /^Design/).locator(".n")).toHaveText("1");

    // The button opens a small inline choice: until I undefer, one week, a date; and an optional reason.
    await pane.getByRole("button", { name: "Defer", exact: true }).click();
    const form = pane.getByRole("form", { name: "Defer" });
    await expect(form.getByRole("radio", { name: "Until I undefer" })).toBeChecked();
    await expect(form.getByRole("radio", { name: "One week" })).toBeVisible();
    await expect(form.getByLabel("Day it comes back")).toBeVisible();
    // A date must be after today.
    await form.getByRole("radio", { name: "A date" }).check();
    await form.getByRole("button", { name: "Defer", exact: true }).click();
    await expect(form.getByRole("alert")).toContainText("Pick the day it comes back.");
    await form.getByRole("radio", { name: "One week" }).check();
    await form.getByLabel("Reason (optional)").fill("after the demo");

    const post = writeResponse(page, "POST", id, "/defer");
    await form.getByRole("button", { name: "Defer", exact: true }).click();
    // The row says Deferred at once; the request carries the week and the reason.
    await expect(list.locator(`[data-row="${id}"]`)).toContainText("Deferred");
    const response = await post;
    expect(response.status()).toBe(200);
    expect(response.request().postDataJSON()).toEqual({ until: "+7d", reason: "after the demo" });
    const bead = tracker.json<Array<{ status: string; defer_until?: string; metadata?: Record<string, unknown> }>>("show", id, "--json")[0];
    expect(bead?.status).toBe("deferred");
    expect(bead?.defer_until).toBeTruthy();
    expect(bead?.metadata?.["defer_reason"]).toBe("after the demo");

    // It left the count and the ready rows, and sits under Deferred · 1, with its date and reason.
    await expect(tabButton(page, /^Design/).locator(".n")).toHaveText("0");
    const header = list.getByRole("button", { name: "Deferred · 1" });
    await expect(header).toBeVisible();
    await expect(header).toHaveAttribute("aria-expanded", "false");
    await expect(list.locator(`[data-row="${id}"]`)).toHaveCount(0);
    await header.click();
    const deferred = list.locator(`[data-section="deferred"] [data-row="${id}"]`);
    await expect(deferred.locator("[data-deferred]")).toHaveText(/^deferred · [A-Z][a-z]{2} \d{1,2}/);
    await expect(deferred).toContainText("Deferred: after the demo");

    // Undefer on the row: back among the ready rows, counted again.
    const undo = writeResponse(page, "POST", id, "/undefer");
    await list.getByRole("button", { name: `Undefer ${id}` }).click();
    expect((await undo).status()).toBe(200);
    expect(tracker.show(id).status).toBe("open");
    await expect(tabButton(page, /^Design/).locator(".n")).toHaveText("1");
    await expect(list.getByRole("button", { name: /^Deferred · / })).toHaveCount(0);
    await expect(list.locator(`[data-row="${id}"]`)).toBeVisible();
    await expect(list.locator(`[data-row="${id}"] [data-deferred]`)).toHaveCount(0);
  });

  test("Defer: with no date it is deferred until undeferred, and the toast's Undo puts it back", async ({ page, rw, tracker }) => {
    test.setTimeout(90_000);
    const { deskDesignReady: id } = tracker.ids;
    await page.goto(`${rw.base}/desk?tab=design&id=${id}`);
    const pane = page.locator(".pane");
    await expect(pane).toHaveAttribute("data-pane", id);
    const writes = collectWrites(page);

    await pane.getByRole("button", { name: "Defer", exact: true }).click();
    const post = writeResponse(page, "POST", id, "/defer");
    await pane.getByRole("form", { name: "Defer" }).getByRole("button", { name: "Defer", exact: true }).click();
    const response = await post;
    expect(response.status()).toBe(200);
    expect(response.request().postDataJSON()).toEqual({}); // no date, no reason
    expect(tracker.show(id).status).toBe("deferred");
    expect(writes.filter((w) => !w.includes("/defer"))).toEqual([]);

    // The success toast offers Undo, which undefers it.
    await expect(toastArea(page)).toContainText(`Deferred ${id}`);
    const undo = writeResponse(page, "POST", id, "/undefer");
    await toastArea(page).getByRole("button", { name: "Undo" }).click();
    expect((await undo).status()).toBe(200);
    expect(tracker.show(id).status).toBe("open");
    await expect(tabButton(page, /^Design/).locator(".n")).toHaveText("1");
  });

  test("Defer: the bead page says it is deferred and offers Undefer", async ({ page, rw, tracker }) => {
    test.setTimeout(90_000);
    const { deskDesignReady: id } = tracker.ids;
    // Deferred from outside bv (bd defer), the way an agent would: the page follows without a reload.
    await page.goto(`${rw.base}/issues/${encodeURIComponent(id)}`);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Desk design with a mock");
    tracker.bd("defer", id, "--reason", "waiting for art");
    tracker.bd("update", id, "--set-metadata", "defer_reason=waiting for art");
    tracker.export();
    const notice = page.getByRole("status").filter({ hasText: "Deferred" });
    await expect(notice).toContainText("Deferred: waiting for art.");
    const undo = writeResponse(page, "POST", id, "/undefer");
    await notice.getByRole("button", { name: "Undefer" }).click();
    expect((await undo).status()).toBe(200);
    expect(tracker.show(id).status).toBe("open");
    await expect(page.getByRole("status").filter({ hasText: "Deferred" })).toHaveCount(0);
  });

  // Last in the file: it makes a waiting playtest ready, which the Playtest tests above must not see.
  test("a bd link add of the awaited kind moves the row from Waiting to the ready rows without a reload", async ({ page, rw, tracker }) => {
    const { deskPlaytestWait } = tracker.ids;
    await page.goto(`${rw.base}/desk?tab=playtest`);
    const list = page.locator("[data-desk-list]");
    const header = list.getByRole("button", { name: /^Waiting · \d+$/ });
    await header.click();
    const waiting = list.locator(`[data-section="waiting"] [data-row="${deskPlaytestWait}"]`);
    await expect(waiting).toContainText("Waiting on: the 0.4 build with the boss fight");
    await expect(waiting.locator(".wk")).toHaveText("build");
    const count = Number((await tabButton(page, /^Playtest/).locator(".n").textContent())?.trim());
    const before = await badgeTotal(page, rw.base);

    // The agent attaches the build: the same bd write that adds the link ends the wait.
    tracker.bd("link", "add", deskPlaytestWait, "--kind", "build", "--url", "https://example.invalid/builds/0.4", "--note", "0.4");
    tracker.export();

    // No reload: the next snapshot moves the row out of Waiting and into the ready rows, and it is counted now.
    const moved = list.locator(`[data-row="${deskPlaytestWait}"]`);
    await expect(list.locator(`[data-section="waiting"] [data-row="${deskPlaytestWait}"]`)).toHaveCount(0);
    await expect(moved).toHaveCount(1);
    await expect(moved.locator(".kt")).toHaveText("Playtest");
    await expect(moved).not.toContainText("Waiting on");
    await expect(tabButton(page, /^Playtest/).locator(".n")).toHaveText(String(count + 1));
    await expect(deskLink(page).locator(".badge")).toHaveText(String(before + 1));
    // Its pane offers the build now.
    await moved.click();
    await expect(page.locator(".pane").getByRole("link", { name: "Open build ↗" })).toHaveAttribute("href", "https://example.invalid/builds/0.4");
  });
});

test.describe("agent desk, read-only tracker", () => {
  test("the form is disabled and the page says why", async ({ page, ro, tracker: { ids } }) => {
    await ro.signIn(page);
    await page.goto(`${ro.base}/desk?tab=decision&id=${ids.deskB}`);
    await expect(page.locator(".pane")).toHaveAttribute("data-pane", ids.deskB);
    await expect(page.getByRole("button", { name: "Post answer" })).toBeDisabled();
    await expect(page.locator("div.notice")).toBeVisible();
  });

  test("the Defer button is disabled and says why", async ({ page, ro, tracker: { ids } }) => {
    await ro.signIn(page);
    await page.goto(`${ro.base}/desk?tab=decision&id=${ids.deskB}`);
    const pane = page.locator(".pane");
    await expect(pane).toHaveAttribute("data-pane", ids.deskB);
    await expect(pane.getByRole("button", { name: "Defer", exact: true })).toBeDisabled();
    await expect(pane.getByRole("button", { name: "Defer", exact: true })).toHaveAttribute("title", /Read-only/);
  });

  test("the Design review buttons are disabled and say why", async ({ page, ro, tracker: { ids } }) => {
    await ro.signIn(page);
    await page.goto(`${ro.base}/desk?tab=design&id=${ids.deskDesignReady}`);
    const pane = page.locator(".pane");
    await expect(pane).toHaveAttribute("data-pane", ids.deskDesignReady);
    await expect(pane.getByRole("button", { name: "Approve mock" })).toBeDisabled();
    await expect(pane.getByRole("button", { name: "Approve mock" })).toHaveAttribute("title", /Read-only/);
    await expect(pane.getByRole("button", { name: /^Request changes/ })).toBeDisabled();
  });

  test("the Approval buttons are disabled and the page says why", async ({ page, ro, tracker: { ids } }) => {
    await ro.signIn(page);
    await page.goto(`${ro.base}/desk?tab=approval&id=${ids.apOne}`);
    const pane = page.locator(".pane");
    await expect(pane).toHaveAttribute("data-pane", ids.apOne);
    await expect(pane.getByRole("button", { name: "Approve", exact: true })).toBeDisabled();
    await expect(pane.getByRole("button", { name: "Reject", exact: true })).toBeDisabled();
    await expect(page.getByRole("button", { name: /^Approve all/ }).first()).toBeDisabled();
    await expect(page.locator("div.notice")).toBeVisible();
  });
});
