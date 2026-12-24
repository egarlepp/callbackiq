import { expect, open, test } from "./support/test";

test("write down an offer, ask for more, and hold it against your pay today", async ({ page, ids }) => {
  // The tab is there before any offer, at whatever stage the job is.
  await open(page, `/jobs/${ids.job}`);
  await page.getByRole("tab", { name: "Offer" }).click();
  await page.getByLabel("Base a year").fill("a lot");
  await page.getByRole("button", { name: "Save offer" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Base" })).toBeVisible();
  // What was typed is still there to correct.
  await expect(page.getByLabel("Base a year")).toHaveValue("a lot");
  await page.getByLabel("Base a year").fill("225k");
  await page.getByLabel("Answer by").fill("2031-03-04");
  await page.getByRole("button", { name: "Save offer" }).click();
  await expect(page.getByText("Year one as offered: $225,000")).toBeVisible();

  await page.getByRole("link", { name: "Ask about base", exact: true }).click();
  await page.getByLabel("What you want").fill("240,000");
  await page.getByLabel("Where it stands").selectOption({ label: "Agreed" });
  await page.getByRole("button", { name: "Save ask" }).click();
  await expect(page.getByText("Year one with what they agreed: $240,000")).toBeVisible();

  await open(page, "/jobs/offers/today");
  await page.getByLabel("Company").fill("Halcyon Freight");
  await page.getByLabel("Base a year").fill("190,000");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page).toHaveURL(/\/jobs\/offers$/);
  const table = page.getByRole("table");
  await expect(table.getByRole("columnheader", { name: /Fernbrook Logistics/ })).toContainText("$240,000");
  await expect(table.getByRole("columnheader", { name: /Fernbrook Logistics/ })).toContainText("Highest pay");
  await expect(table.getByRole("columnheader", { name: /Halcyon Freight/ })).toContainText("$190,000");
});

test("detail starts folded, and ratings and weights are kept", async ({ page }) => {
  await open(page, "/jobs/offers");
  await expect(page.getByRole("slider")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Money", exact: true })).toHaveAttribute("aria-expanded", "false");

  await page.getByRole("button", { name: "What matters to you", exact: true }).click();
  const slider = page.getByRole("slider").first();
  await slider.focus();
  const before = await slider.inputValue();
  await slider.press(before === "5" ? "ArrowLeft" : "ArrowRight");
  const after = await slider.inputValue();
  const saved = page.waitForResponse((r) => r.request().method() === "POST" && r.url().includes("/jobs/offers"));
  await saved;
  const rate = page.getByRole("group", { name: /at Tallgrass Robotics$/ }).first().getByRole("button").nth(3);
  await Promise.all([page.waitForResponse((r) => r.request().method() === "POST"), rate.click()]);

  // The section stays open, and so do the numbers in it.
  await page.reload();
  await expect(page.getByRole("slider").first()).toHaveValue(after);
  await expect(rate).toHaveAttribute("aria-pressed", "true");
});

test("an offer that runs out before another interview says so, with a note asking for time", async ({ page, ids }) => {
  await open(page, "/");
  await expect(page.getByRole("main")).toContainText("Offers to answer");

  await open(page, "/jobs/offers");
  await expect(page.getByText("Tallgrass Robotics' deadline is a day before Fernbrook Logistics' Team panel.")).toBeVisible();
  await page.getByRole("link", { name: "Ask for more time" }).click();
  await expect(page).toHaveURL(new RegExp(`/jobs/${ids.offerJob}\\?tab=offer&more=1`));
  await expect(page.getByLabel("Note asking for more time")).toHaveValue(/Tallgrass Robotics/);
});
