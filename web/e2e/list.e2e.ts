import { expect, row, test } from "./fixtures";

test.describe("issue list", () => {
  test.beforeEach(async ({ page, rw }) => {
    await rw.signIn(page);
    await page.goto(rw.base + "/issues");
  });

  test("tree view expands and collapses", async ({ page, tracker: { ids } }) => {
    await expect(row(page, ids.epic)).toBeVisible();
    await expect(page.getByRole("button", { name: "Tree" })).toHaveAttribute("aria-pressed", "true");

    await page.getByRole("button", { name: "Expand all" }).click();
    await expect(row(page, ids.cart)).toBeVisible();
    await expect(row(page, ids.payform)).toBeVisible();

    await page.getByRole("button", { name: "Collapse all" }).click();
    await expect(row(page, ids.cart)).toBeHidden();
    await expect(row(page, ids.epic)).toBeVisible();
  });

  test("flat view lists every active issue without expanding", async ({ page, tracker: { ids } }) => {
    const flat = page.getByRole("button", { name: "Flat" });
    await flat.click();
    await expect(flat).toHaveAttribute("aria-pressed", "true");
    await expect(row(page, ids.cart)).toBeVisible();
    await expect(row(page, ids.bug)).toBeVisible();
    // The expand controls belong to the tree.
    await expect(page.getByRole("button", { name: "Expand all" })).toHaveCount(0);
  });

  test("a row reads status, id, priority, title, then labels and age, with no triage score or Show in tree button", async ({ page, tracker: { ids } }) => {
    await page.getByRole("button", { name: "Flat" }).click();
    const r = row(page, ids.deskB);
    await expect(r).toBeVisible();
    await expect(r.locator(".c-tri")).toHaveCount(0);
    await expect(r.getByRole("button", { name: "Show in tree" })).toHaveCount(0);
    // x-positions: id, then priority, then title (age is only shown on a wide list).
    const x = async (sel: string) => (await r.locator(sel).first().boundingBox())!.x;
    expect(await x(".c-id")).toBeLessThan(await x(".pp"));
    expect(await x(".pp")).toBeLessThan(await x(".t-btn"));
    // Labels are not capped at two: no "+N" while the column has room for what this issue has.
    await expect(r.locator(".lbl", { hasText: "needs-decision" })).toBeVisible();
  });

  test("a flat row's ... menu has Show in tree, which switches to the tree on that row", async ({ page, tracker: { ids } }) => {
    await page.getByRole("button", { name: "Flat" }).click();
    await row(page, ids.payform).getByRole("button", { name: `Actions for ${ids.payform}` }).click();
    await page.getByRole("dialog", { name: `Actions for ${ids.payform}` }).getByRole("button", { name: "Show in tree" }).click();
    await expect(page.getByRole("button", { name: "Tree" })).toHaveAttribute("aria-pressed", "true");
    await expect(row(page, ids.payform)).toBeVisible();
  });

  test("the state filter shows and hides closed issues",async ({ page, tracker: { ids } }) => {
    // Active (the default) leaves out closed issues that need no sign-off.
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
});
