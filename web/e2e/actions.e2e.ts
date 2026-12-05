import { expect, openSection, row, test, writeResponse } from "./fixtures";

test.beforeEach(async ({ page, rw }) => {
  await rw.signIn(page);
});

test("priority quick action: the pill picks P0 and bd has it", async ({ page, rw, tracker }) => {
  const { bug } = tracker.ids;
  await page.goto(rw.base + "/issues");
  await expect(row(page, bug)).toBeVisible();
  expect(tracker.show(bug).priority).toBe(2);

  const put = writeResponse(page, "PUT", bug, "/priority");
  await row(page, bug).locator('[data-pop-anchor="prio"]').click();
  await page.getByRole("dialog", { name: `Actions for ${bug}` }).getByRole("button", { name: "Priority P0" }).click();
  expect((await put).status()).toBe(200);

  await expect(row(page, bug).locator(".pp")).toHaveText("P0");
  // bd finished before the server answered, so no polling is needed.
  expect(tracker.show(bug).priority).toBe(0);
});

test("defer quick action: the snowflake after P4 opens the Defer choice, defers the bead, and Undefer brings it back", async ({ page, rw, tracker }) => {
  test.setTimeout(90_000);
  // Shares the bug with the priority test above; this one puts it back (undefer) before it ends.
  const { bug: id } = tracker.ids;
  await page.goto(rw.base + "/issues");
  await expect(row(page, id)).toBeVisible();
  expect(tracker.show(id).status).toBe("open");

  // The snowflake is the last entry of the priority picker, after P0..P4.
  await row(page, id).locator('[data-pop-anchor="prio"]').click();
  const pop = page.getByRole("dialog", { name: `Actions for ${id}` });
  await expect(pop.locator(".pills button")).toHaveText(["P0", "P1", "P2", "P3", "P4", "❄"]);
  await pop.getByRole("button", { name: "Defer", exact: true }).click();

  // The existing Defer choice (until when, why) opens in the popover.
  const form = pop.getByRole("form", { name: "Defer" });
  await expect(form.getByRole("radio", { name: "Until I undefer" })).toBeChecked();
  await form.getByRole("radio", { name: "One week" }).check();
  await form.getByLabel("Reason (optional)").fill("e2e defer");
  const post = writeResponse(page, "POST", id, "/defer");
  await form.getByRole("button", { name: "Defer", exact: true }).click();
  expect((await post).status()).toBe(200);
  await expect(pop).toHaveCount(0);
  await expect(row(page, id).locator("[data-deferred]")).toBeVisible();
  expect(tracker.show(id).status).toBe("deferred");

  // A deferred bead's entry reads Undefer and acts at once.
  await row(page, id).locator('[data-pop-anchor="prio"]').click();
  const undo = writeResponse(page, "POST", id, "/undefer");
  await pop.getByRole("button", { name: "Undefer", exact: true }).click();
  expect((await undo).status()).toBe(200);
  await expect(row(page, id).locator("[data-deferred]")).toHaveCount(0);
  expect(tracker.show(id).status).toBe("open");
});

test("defer quick action: the issue page's priority picker has it too, and a closed bead has none", async ({ page, rw, tracker }) => {
  const { bug, oldtask } = tracker.ids;
  await page.goto(`${rw.base}/issues/${bug}`);
  await page.locator('[data-pop-anchor="prio"]').click();
  await expect(page.getByRole("dialog", { name: `Actions for ${bug}` }).getByRole("button", { name: "Defer", exact: true })).toBeVisible();

  await page.goto(`${rw.base}/issues/${oldtask}`);
  await page.locator('[data-pop-anchor="prio"]').click();
  const pop = page.getByRole("dialog", { name: `Actions for ${oldtask}` });
  await expect(pop.getByRole("button", { name: "Priority P0" })).toBeVisible();
  await expect(pop.getByRole("button", { name: /^(Defer|Undefer)$/ })).toHaveCount(0);
});
test("sign-off approve: the card goes away and the needs-signoff label is removed", async ({ page, rw, tracker }) => {
  const { signoff } = tracker.ids;
  await page.goto(`${rw.base}/issues/${signoff}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Ship the cart");
  expect(tracker.show(signoff).labels).toContain("needs-signoff");

  const post = writeResponse(page, "POST", signoff, "/signoff");
  await page.getByRole("button", { name: "Approve" }).click();
  expect((await post).status()).toBe(200);

  await expect(page.getByRole("button", { name: "Approve" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Dispute/ })).toHaveCount(0);
  expect(tracker.show(signoff).labels ?? []).not.toContain("needs-signoff");
});

test("decision answer: the picked option and note are posted and the label is removed", async ({ page, rw, tracker }) => {
  const { decision } = tracker.ids;
  await page.goto(`${rw.base}/issues/${decision}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Pick a payment provider");
  expect(tracker.show(decision).labels).toContain("needs-decision");

  const options = page.getByRole("radiogroup", { name: "Options" });
  const stripe = options.getByRole("radio", { name: /Stripe/ });
  await stripe.click();
  // The arrow keys move the choice and the focus (roving tabindex); Tab does not walk the options.
  await page.keyboard.press("ArrowDown");
  await expect(stripe).toHaveAttribute("aria-checked", "false");
  await expect(options.getByRole("radio", { name: /Adyen/ })).toBeFocused();
  await expect(options.getByRole("radio", { name: /Adyen/ })).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("ArrowUp");
  await expect(stripe).toBeFocused();
  await expect(stripe).toHaveAttribute("aria-checked", "true");
  await page.getByLabel("Add a note (optional)").fill("e2e answer");

  const post = writeResponse(page, "POST", decision, "/answer");
  await page.getByRole("button", { name: "Post answer" }).click();
  expect((await post).status()).toBe(200);

  await expect(page.getByRole("button", { name: "Post answer" })).toHaveCount(0);
  expect(tracker.show(decision).labels ?? []).not.toContain("needs-decision");
  const comments = tracker.json<{ text: string }[]>("comments", decision, "--json");
  expect(comments.map((c) => c.text).join("\n")).toContain("e2e answer");
});

test("comment: a bead with no comments still offers the box, and the text lands in bd as a user comment", async ({ page, rw, tracker }) => {
  const { cart } = tracker.ids;
  await page.goto(`${rw.base}/issues/${cart}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Cart model");
  expect(tracker.json<unknown[] | null>("comments", cart, "--json") ?? []).toHaveLength(0);

  const activity = await openSection(page, "activity");
  const add = activity.getByRole("button", { name: "Add comment" });
  await expect(add).toBeDisabled();
  await activity.getByLabel("Add a comment").fill("e2e user comment");
  await expect(add).toBeEnabled();

  const post = writeResponse(page, "POST", cart, "/comments");
  await add.click();
  expect((await post).status()).toBe(200);

  // The new comment shows up in the section and the box is empty again.
  await expect(activity).toContainText("e2e user comment");
  await expect(activity.getByLabel("Add a comment")).toHaveValue("");
  const comments = tracker.json<{ text: string }[]>("comments", cart, "--json");
  // bd stores the kind as a first line of the text; the author is left to bd.
  expect(comments.map((c) => c.text)).toEqual(["bd-kind: user\ne2e user comment"]);
});
