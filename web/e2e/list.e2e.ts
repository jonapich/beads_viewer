import { expect, row, test } from "./fixtures";

test.describe("issue list", () => {
  test.beforeEach(async ({ page, rw }) => {
    await rw.signIn(page);
    await page.goto(rw.base + "/issues");
  });

  test("the list is a tree, collapsed by default: top-level rows only, no Flat view", async ({ page, tracker: { ids } }) => {
    await expect(row(page, ids.epic)).toBeVisible();
    await expect(row(page, ids.bug)).toBeVisible();
    await expect(row(page, ids.cart)).toBeHidden();
    await expect(row(page, ids.payform)).toBeHidden();
    await expect(page.getByRole("button", { name: "Flat" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Tree" })).toHaveCount(0);
    await expect(page.getByText("Without epic")).toHaveCount(0);
  });

  test("a row's caret opens it, and Expand all / Collapse all open and close every row", async ({ page, tracker: { ids } }) => {
    await expect(row(page, ids.epic)).toBeVisible();
    await row(page, ids.epic).getByRole("button", { name: `Expand ${ids.epic}` }).click();
    await expect(row(page, ids.cart)).toBeVisible();
    await row(page, ids.epic).getByRole("button", { name: `Expand ${ids.epic}` }).click();
    await expect(row(page, ids.cart)).toBeHidden();

    await page.getByRole("button", { name: "Expand all" }).click();
    await expect(row(page, ids.cart)).toBeVisible();
    await expect(row(page, ids.payform)).toBeVisible();

    await page.getByRole("button", { name: "Collapse all" }).click();
    await expect(row(page, ids.cart)).toBeHidden();
    await expect(row(page, ids.epic)).toBeVisible();
  });

  test("the filters match top-level rows only; opening a row shows its children whatever their type", async ({ page, rw, tracker: { ids } }) => {
    // Type epic: the epic is top-level and matches; its task children do not, and are not listed on their own.
    await page.goto(`${rw.base}/issues?type=epic`);
    await expect(row(page, ids.epic)).toBeVisible();
    await expect(row(page, ids.bug)).toBeHidden();
    await expect(row(page, ids.cart)).toBeHidden();
    // Opening it lists its open children (tasks), although the filter says epic only.
    await row(page, ids.epic).getByRole("button", { name: `Expand ${ids.epic}` }).click();
    await expect(row(page, ids.cart)).toBeVisible();
    await expect(row(page, ids.summary)).toBeVisible();
  });

  test("excluding the epic type leaves the top-level rows that are not epics", async ({ page, rw, tracker: { ids } }) => {
    await page.goto(`${rw.base}/issues?type=-epic`);
    await expect(row(page, ids.bug)).toBeVisible();
    await expect(row(page, ids.epic)).toBeHidden();
    await expect(row(page, ids.cart)).toBeHidden();
  });

  test("an old link (mode=flat, epic=none) opens the tree, and the URL drops them", async ({ page, rw, tracker: { ids } }) => {
    await page.goto(`${rw.base}/issues?mode=flat&epic=none&type=-bug`);
    await expect(row(page, ids.epic)).toBeVisible();
    await expect(row(page, ids.bug)).toBeHidden();
    await expect(row(page, ids.cart)).toBeHidden();
    await expect.poll(() => new URL(page.url()).search).toBe("?type=-bug");
  });

  test("the state filter shows and hides closed issues",async ({ page, tracker: { ids } }) => {
    // Active (the default) leaves out every closed issue, sign-off or not.
    await expect(row(page, ids.bug)).toBeVisible();
    await expect(row(page, ids.oldtask)).toBeHidden();

    const chip = page.locator('[data-chip="state"]');
    const state = page.getByRole("group", { name: "State filter" });
    await chip.click();
    await state.getByRole("radio", { name: "All" }).check();
    await expect(row(page, ids.oldtask)).toBeVisible();
    await expect(row(page, ids.bug)).toBeVisible();

    await state.getByRole("radio", { name: "Closed" }).check();
    await expect(row(page, ids.oldtask)).toBeVisible();
    await expect(row(page, ids.bug)).toBeHidden();

    await state.getByRole("radio", { name: "Active" }).check();
    await expect(row(page, ids.oldtask)).toBeHidden();
    await expect(row(page, ids.bug)).toBeVisible();
  });

  test("search narrows the list and Clear search brings it back", async ({ page, tracker: { ids } }) => {
    await expect(row(page, ids.epic)).toBeVisible();

    await page.getByRole("textbox", { name: "Search issues" }).fill("rounding");
    await expect(page.locator("[data-row]")).toHaveCount(1);
    await expect(row(page, ids.bug)).toBeVisible();

    await page.getByRole("button", { name: "Clear search" }).click();
    await expect(row(page, ids.epic)).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Search issues" })).toHaveValue("");
  });

  test("the peek drawer opens from a row and closes with Escape", async ({ page, tracker: { ids } }) => {
    await row(page, ids.bug).locator(".t-btn").click();
    const drawer = page.getByRole("complementary", { name: "Issue details" });
    await expect(drawer).toBeVisible();
    await expect(drawer).toContainText("Tax rounding off by a cent");
    // The id is the link to the full page (there is no separate "Open full view" link).
    await expect(drawer.getByRole("link", { name: ids.bug })).toHaveAttribute("href", `/issues/${ids.bug}`);
    await expect(page.getByRole("link", { name: "Open full view" })).toHaveCount(0);

    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
  });

  test("the peek drawer shows the description, the comments and the history", async ({ page, tracker: { ids } }) => {
    await row(page, ids.epic).locator(".t-btn").click();
    const drawer = page.getByRole("complementary", { name: "Issue details" });
    // The sections start collapsed (beads-pcl); their text is still in the DOM.
    for (const sec of ["description", "history"]) await expect(drawer.locator(`[data-sec="${sec}"]`)).not.toHaveAttribute("open", /.*/);
    await expect(drawer.locator('[data-sec="description"]')).toContainText("Redesign the checkout so a returning customer pays in two clicks.");
    await expect(drawer.locator('[data-sec="history"]')).toContainText("Created");

    await page.getByRole("button", { name: "Expand all" }).click();
    await row(page, ids.payform).locator(".t-btn").click();
    await expect(drawer).toContainText("Payment form");
    await expect(drawer.locator('[data-sec="activity"]')).toContainText("Plain comment: pushed a fixup.");
    await expect(drawer.locator('[data-sec="history"]')).toContainText("Created");
  });

  test("no assignee anywhere: not on a row, in the filters or in the drawer", async ({ page, tracker: { ids } }) => {
    await page.getByRole("button", { name: "Expand all" }).click();
    // payform is assigned to Alice in the fixture.
    await row(page, ids.payform).locator(".t-btn").click();
    const drawer = page.getByRole("complementary", { name: "Issue details" });
    await expect(drawer).toContainText("Payment form");
    await expect(page.locator(".c-asg")).toHaveCount(0);
    await expect(page.locator('[data-chip="assignee"]')).toHaveCount(0);
    await expect(drawer.getByText("Assignee")).toHaveCount(0);
    await expect(page.getByText("Alice")).toHaveCount(0);
  });

  test("tree view tints every second top-level group, and a label chip is colored by its text", async ({ page, tracker: { ids } }) => {
    await expect(row(page, ids.epic)).toBeVisible();
    const rows = page.locator("[data-row]");
    await expect(rows.first()).not.toHaveClass(/\balt\b/);
    // The fixture has several top-level issues, so a second group exists.
    await expect(page.locator("[data-row].alt").first()).toBeVisible();

    // A label chip carries a color class (needs-decision keeps its dedicated look). deskB is needs-decision and no
    // test ever writes it; ids.decision is answered by actions.e2e.ts, which drops its label before this test can run.
    const chip = row(page, ids.deskB).locator(".lbl", { hasText: "needs-decision" });
    await expect(chip).toHaveClass(/\blc-need\b/);
  });

  test("the drawer's id opens the full issue page, and the copy button beside it does not",async ({ page, tracker: { ids } }) => {
    await row(page, ids.bug).locator(".t-btn").click();
    const drawer = page.getByRole("complementary", { name: "Issue details" });
    await expect(drawer).toBeVisible();

    await drawer.getByRole("button", { name: "Copy issue id" }).click();
    await expect(page).toHaveURL(/\/issues(\?|$)/); // still on the list

    await drawer.getByRole("link", { name: ids.bug }).click();
    await expect(page).toHaveURL(new RegExp(`/issues/${ids.bug}$`));
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Tax rounding off by a cent");
  });

  test("a row shows its id without the project prefix, and its type icon copies the full id", async ({ page, context, rw, tracker: { ids } }) => {
    const r = row(page, ids.bug);
    await expect(r.locator(".c-id")).toHaveText(ids.bug.replace(/^e2e-/, ""));
    await expect(r.locator(".c-id")).toHaveAttribute("title", ids.bug);
    // No type word after the title, and no hover tooltip on the type icon.
    await expect(r.locator(".t-line")).not.toContainText(/\bbug\b/i);
    await expect(r.locator("[data-type-slot]")).not.toHaveAttribute("title", /.*/);

    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: rw.base });
    await r.locator("[data-type-slot]").click();
    await expect(r.locator("[data-type-slot] .pop")).toHaveText(`Copied ${ids.bug}`);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(ids.bug);
    // The click is the icon's own: the row's peek drawer stays closed and the list stays put.
    await expect(page.getByRole("complementary", { name: "Issue details" })).toBeHidden();
    await expect(r.locator("[data-type-slot] .pop")).toBeHidden();
  });
});
