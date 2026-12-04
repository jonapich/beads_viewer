import { expect, openSection, test } from "./fixtures";
import { TITLES } from "./lib/tracker";

// Bead ids in bead text (beads-d3j): a hover card with the type icon, the status glyph and the title, and a click that opens
// the issue's detail in a modal. The "Cross references" bead's description names the summary bead in plain text and in a code
// span, and an id (e2e-zzzzz) the tracker does not have.

test("hovering a bead id shows its title; an id the tracker lacks is plain text", async ({ page, rw, tracker: { ids } }) => {
  await rw.signIn(page);
  await page.goto(`${rw.base}/issues/${ids.refs}`);
  await openSection(page, "description");

  const prose = page.locator(".prose", { hasText: "Read" });
  // The plain id and the one in a code span are both links; the unknown one is not.
  await expect(prose.locator("a.bref", { hasText: ids.summary })).toHaveCount(2);
  await expect(prose.locator("code a.bref", { hasText: ids.summary })).toHaveCount(1);
  await expect(prose.locator("a.bref", { hasText: "zzzzz" })).toHaveCount(0);
  await expect(prose).toContainText("e2e-zzzzz");

  const card = page.locator("[data-bead-card]");
  await expect(card).toHaveCount(0);

  await prose.locator("a.bref").first().hover();
  await expect(card).toBeVisible();
  await expect(card).toHaveAttribute("role", "tooltip");
  await expect(card.locator(".title")).toHaveText(TITLES.summary); // and nothing but the icons beside it
  await expect(card.locator("[data-status]")).toHaveAttribute("data-status", "open");
  await expect(card.locator("svg.ticon")).toHaveCount(1);
  // The card is inside the viewport.
  const box = await card.boundingBox();
  const vp = page.viewportSize();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(vp!.width);
  expect(box!.y + box!.height).toBeLessThanOrEqual(vp!.height);

  // Leaving closes it; scrolling closes it too.
  await page.mouse.move(2, 2);
  await expect(card).toHaveCount(0);
  await prose.locator("code a.bref").hover();
  await expect(card).toBeVisible();
  await page.evaluate(() => document.dispatchEvent(new Event("scroll")));
  await expect(card).toHaveCount(0);
});

test("a click opens the issue in a modal over the page; ids inside swap it, and Back returns", async ({ page, rw, tracker: { ids } }) => {
  await rw.signIn(page);
  const url = `${rw.base}/issues/${ids.refs}`;
  await page.goto(url);
  await openSection(page, "description");
  const modal = page.locator("[data-bead-modal]");
  await expect(modal).toHaveCount(0);

  await page.locator(".prose a.bref", { hasText: ids.summary }).first().click();
  await expect(modal).toBeVisible();
  await expect(modal.getByRole("dialog")).toHaveAttribute("aria-label", `Issue ${ids.summary}`);
  await expect(modal.locator("h1.title")).toHaveText(TITLES.summary);
  await expect(page).toHaveURL(url); // no navigation, no history entry
  await expect(page.locator("[data-bead-card]")).toHaveCount(0);
  await expect(modal.locator("[data-bead-back]")).toHaveCount(0);

  // The glossary card of a term inside the modal draws above it (the modal is no top-layer dialog).
  await openSection(modal, "description");
  const term = modal.locator(".gterm", { hasText: "lifeline" });
  await expect(term).toHaveCount(1);
  await term.hover();
  const gcard = page.locator("[data-glossary-card]");
  await expect(gcard).toBeVisible();
  await gcard.hover(); // fails when something covers it
  await page.mouse.move(2, 2);
  await expect(gcard).toHaveCount(0);

  // The parent link in the header swaps the content instead of navigating.
  await modal.locator('nav[aria-label="Parent"] a').click();
  await expect(modal.locator("h1.title")).toHaveText(TITLES.epic);
  await expect(page).toHaveURL(url);
  await expect(page.locator("main h1.title")).toHaveText(TITLES.refs); // the page under it is unchanged
  const back = modal.locator("[data-bead-back]");
  await expect(back).toBeVisible();
  await back.click();
  await expect(modal.locator("h1.title")).toHaveText(TITLES.summary);
  await expect(back).toHaveCount(0);

  // A click on the backdrop closes it.
  await page.mouse.click(4, 4);
  await expect(modal).toHaveCount(0);
  await expect(page).toHaveURL(url);
});

test("the X button closes the modal, and Open full page navigates to the issue", async ({ page, rw, tracker: { ids } }) => {
  await rw.signIn(page);
  const url = `${rw.base}/issues/${ids.refs}`;
  await page.goto(url);
  await openSection(page, "description");
  const modal = page.locator("[data-bead-modal]");

  const open = async (): Promise<void> => {
    await page.locator(".prose a.bref", { hasText: ids.summary }).first().click();
    await expect(modal.locator("h1.title")).toHaveText(TITLES.summary);
  };

  await open();
  await modal.getByRole("button", { name: "Close", exact: true }).click();
  await expect(modal).toHaveCount(0);

  await open();
  await modal.getByRole("link", { name: "Open full page" }).click();
  await expect(page).toHaveURL(`${rw.base}/issues/${ids.summary}`);
  await expect(modal).toHaveCount(0);
  await expect(page.locator("main h1.title")).toHaveText(TITLES.summary);
});

test("the modal is the issue page: the same actions, here the title editor", async ({ page, rw, tracker: { ids } }) => {
  await rw.signIn(page);
  await page.goto(`${rw.base}/issues/${ids.refs}`);
  await openSection(page, "description");
  await page.locator(".prose a.bref", { hasText: ids.summary }).first().click();
  const modal = page.locator("[data-bead-modal]");
  await expect(modal.locator("h1.title")).toHaveText(TITLES.summary);
  // Editable like the page: the pencil beside the title, and the status pill that opens a menu. Nothing is saved.
  await expect(modal.getByRole("button", { name: "Edit title" })).toBeVisible();
  await expect(modal.locator("button[data-status-anchor]")).toBeVisible();
  await modal.locator("button[data-status-anchor]").click();
  await expect(page.locator("#status-menu")).toBeVisible();
  // The menu is above the modal's own content and not behind its backdrop.
  await page.locator("#status-menu").getByRole("option").first().hover();
});

test("a read-only tracker shows the same modal without the edit controls", async ({ page, ro, tracker: { ids } }) => {
  await ro.signIn(page);
  await page.goto(`${ro.base}/issues/${ids.refs}`);
  await openSection(page, "description");
  await page.locator(".prose a.bref", { hasText: ids.summary }).first().click();
  const modal = page.locator("[data-bead-modal]");
  await expect(modal.locator("h1.title")).toHaveText(TITLES.summary);
  await expect(modal.getByRole("button", { name: "Edit title" })).toHaveCount(0);
  await expect(modal.locator("button[data-status-anchor]")).toHaveCount(0);
});
