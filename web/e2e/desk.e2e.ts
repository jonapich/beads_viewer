import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, test, writeResponse } from "./fixtures";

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
    // deskA, deskB, deskSpec, the two playtests, deskSignoff and the six pending approvals at least; the waiting design question is left out.
    expect(total).toBeGreaterThanOrEqual(12);
    await expect(deskLink(page).locator(".badge")).toHaveText(String(total));
    await expect(deskLink(page).locator(".badge")).toHaveAttribute("title", /decisions? · .*1 spec · 2 playtests · \d+ approvals · \d+ sign-offs?$/);

    await deskLink(page).click();
    await expect(page).toHaveURL(/\/desk\?tab=decision&id=/);
    await expect(page.getByRole("heading", { level: 1, name: "Agent desk" })).toBeVisible();
    await expect(tabButton(page, /^Decision/)).toHaveAttribute("aria-pressed", "true");
    // Eight tabs, in this order, and no Inbox.
    await expect(page.locator(".seg button")).toHaveText([/^Decision/, /^Spec/, /^Design/, /^Playtest/, /^Approval/, /^Sign-off/, /^Pipeline/, /^Metrics/]);
    await expect(tabButton(page, /^Inbox/)).toHaveCount(0);
    // Each question tab counts what the user can act on: the design question waits for its mock, so it is not counted.
    await expect(tabButton(page, /^Spec/).locator(".n")).toHaveText("1");
    await expect(tabButton(page, /^Design/).locator(".n")).toHaveText("0");
    await expect(tabButton(page, /^Playtest/).locator(".n")).toHaveText("2");
    // Each part of the summary line links to its tab.
    await expect(page.locator(".summary").getByRole("button", { name: /1 spec to define/ })).toBeVisible();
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

  test("Skip on the Design tab: the waiting question is the only row, so there is nothing else", async ({ page, rw, tracker: { ids } }) => {
    const writes = collectWrites(page);
    await page.goto(`${rw.base}/desk?tab=design&id=${ids.deskDesign}`);
    const pane = page.locator(".pane");
    await expect(pane).toHaveAttribute("data-pane", ids.deskDesign);
    await pane.getByRole("button", { name: "Skip" }).click();
    await expect(toastArea(page)).toContainText("Nothing else in Design.");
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

  test("Design: a question with no mock yet is listed as waiting, says so and can still be answered", async ({ page, rw, tracker }) => {
    const { deskDesign } = tracker.ids;
    await page.goto(`${rw.base}/desk?tab=design&id=${deskDesign}`);
    const pane = page.locator(".pane");
    await expect(pane).toHaveAttribute("data-pane", deskDesign);
    await expect(pane.locator(".kt")).toHaveText("Design");
    await expect(page.locator(`[data-desk-list] [data-row="${deskDesign}"]`)).toContainText("Waiting on: an HTML mock of both layouts");
    await expect(tabButton(page, /^Design/).locator(".n")).toHaveText("0"); // waiting: not counted
    await expect(pane.getByRole("status").filter({ hasText: "No mock or artifact is attached" })).toContainText("waiting on: an HTML mock of both layouts");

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
    await expect(pane.getByText("Rejecting closes the bead; reopen it to undo.")).toBeVisible();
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
});

test.describe("agent desk, read-only tracker", () => {
  test("the form is disabled and the page says why", async ({ page, ro, tracker: { ids } }) => {
    await ro.signIn(page);
    await page.goto(`${ro.base}/desk?tab=decision&id=${ids.deskB}`);
    await expect(page.locator(".pane")).toHaveAttribute("data-pane", ids.deskB);
    await expect(page.getByRole("button", { name: "Post answer" })).toBeDisabled();
    await expect(page.locator("div.notice")).toBeVisible();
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
