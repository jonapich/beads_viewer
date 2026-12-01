import { expect, openSection, test } from "./fixtures";

// Glossary terms in bead text (beads-xwk.4). The fixture's glossary holds "Lifeline"; the "Order
// summary" bead's description names it in plain text and in a code span.

test("hovering a glossary term shows its definition; the same word in a code span is plain", async ({ page, rw, tracker: { ids } }) => {
  await rw.signIn(page);
  await page.goto(`${rw.base}/issues/${ids.summary}`);
  await openSection(page, "description");

  const prose = page.locator(".prose", { hasText: "keeps a lease alive" });
  const term = prose.locator(".gterm", { hasText: "lifeline" });
  await expect(term).toHaveCount(1);
  // Never in code.
  await expect(prose.locator("code", { hasText: "lifeline" })).toBeVisible();
  await expect(prose.locator("code .gterm")).toHaveCount(0);

  const card = page.locator("[data-glossary-card]");
  await expect(card).toHaveCount(0);

  await term.hover();
  await expect(card).toBeVisible();
  await expect(card).toHaveAttribute("role", "tooltip");
  await expect(card).toContainText("Lifeline");
  await expect(card).toContainText("Glossary");
  // The definition is Markdown: **lifeline** is bold, and the card does not underline terms again.
  await expect(card.locator("strong")).toHaveText("lifeline");
  await expect(card.locator(".gterm")).toHaveCount(0);

  // The card is inside the viewport.
  const box = await card.boundingBox();
  const vp = page.viewportSize();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(vp!.width);
  expect(box!.y + box!.height).toBeLessThanOrEqual(vp!.height);

  // The pointer can travel from the term onto the card, and the card stays there.
  await card.hover();
  await expect(card).toBeVisible();

  // Leaving the card closes it.
  await page.mouse.move(2, 2);
  await expect(card).toHaveCount(0);

  // Scrolling closes it too.
  await term.hover();
  await expect(card).toBeVisible();
  await page.evaluate(() => {
    const main = document.querySelector("main");
    if (main) main.dispatchEvent(new Event("scroll"));
    document.dispatchEvent(new Event("scroll"));
  });
  await expect(card).toHaveCount(0);
});

test("a term added with bd shows up when the tab is visible again, without a reload", async ({ page, rw, tracker }) => {
  const { summary } = tracker.ids;
  await rw.signIn(page);
  await page.goto(`${rw.base}/issues/${summary}`);
  await openSection(page, "description");

  const prose = page.locator(".prose", { hasText: "keeps a lease alive" });
  await expect(prose.locator(".gterm", { hasText: "lifeline" })).toHaveCount(1);
  await expect(prose.locator(".gterm", { hasText: "moonbeam" })).toHaveCount(0);
  await page.evaluate(() => {
    (window as unknown as { __e2e: number }).__e2e = 1;
  });

  try {
    tracker.bd("glossary", "set", "Moonbeam", "A **moonbeam** is a test term.");
    // What the browser fires when the user comes back to the tab. The server keeps its copy of the
    // list for 2 s, so a switch made sooner than that after the page loaded can still see the old
    // list: the user switches again, and so does the test.
    await expect(async () => {
      await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
      await expect(prose.locator(".gterm", { hasText: "moonbeam" })).toHaveCount(1, { timeout: 1500 });
    }).toPass({ timeout: 15_000 });
    expect(await page.evaluate(() => (window as unknown as { __e2e?: number }).__e2e)).toBe(1);

    await prose.locator(".gterm", { hasText: "moonbeam" }).hover();
    await expect(page.locator("[data-glossary-card]")).toContainText("A moonbeam is a test term.");
  } finally {
    tracker.bd("glossary", "remove", "Moonbeam");
  }
});
