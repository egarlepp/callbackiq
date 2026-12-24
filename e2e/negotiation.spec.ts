import { RECRUITER_LINE, SAY_INSTEAD } from "./support/ai-stand-in";
import { expect, open, test } from "./support/test";

test("practice asking for more on your own, and see the lowest number you said", async ({ page, ids }) => {
  await open(page, `/jobs/${ids.offerJob}?tab=offer`);
  await page.getByLabel("Lowest you'd take").fill("210,000");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("link", { name: "Practice negotiating" }).click();
  await page.getByRole("radio", { name: "Firm" }).check({ force: true });
  await page.getByRole("button", { name: "Start on your own" }).click();
  await expect(page.getByText("Where do you stand?")).toBeVisible();
  await expect(page.getByText("don't go below $210,000")).toBeVisible();
  // This computer has no speech model, so replies are typed.
  await page.getByLabel("Your reply").fill("I'd love to join. I'm looking for 215 on base, but 205 works.");
  await page.getByRole("button", { name: "Reply", exact: true }).click();
  await expect(page.getByText("What are you basing that on?")).toBeVisible();
  await page.getByRole("button", { name: "End the call" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("How the call went");
  await expect(page.getByText("Below your $210,000")).toBeVisible();
  const first = page.getByRole("group", { name: /Said you want the job first/ });
  await first.getByLabel("Yes").check();
  await page.getByRole("button", { name: "Save checklist" }).click();
  await expect(page.getByText("1 of 1")).toBeVisible();
});

test("the AI plays the recruiter only after a yes given that time", async ({ page, ids }) => {
  await open(page, `/jobs/offers/practice?job=${ids.offerJob}`);
  const start = page.getByRole("button", { name: "Start with the AI" });
  await expect(start).toBeDisabled();
  await page.getByRole("checkbox", { name: /Yes, send the ticked pay details/ }).check();
  await start.click();
  await page.getByLabel("Your reply").fill("I want to join, and I'm looking for 215.");
  await page.getByRole("button", { name: "Reply", exact: true }).click();
  await expect(page.getByText(RECRUITER_LINE)).toBeVisible();
  await page.getByRole("button", { name: "End the call" }).click();
  await expect(page.getByText("“I want to join” You opened with it.")).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "Save to my asks" }).click();
  await expect(page.getByRole("button", { name: "Saved to your asks" })).toBeVisible();
  await page.getByRole("link", { name: "Back to the offer" }).click();
  await expect(page.getByText(SAY_INSTEAD)).toBeVisible();

  await open(page, `/jobs/offers/practice?job=${ids.offerJob}`);
  await expect(page.getByRole("checkbox", { name: /Yes, send the ticked pay details/ })).not.toBeChecked();
});
