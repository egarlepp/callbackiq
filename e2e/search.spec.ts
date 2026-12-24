import { expect, open, test } from "./support/test";

test("find a transcript from any page with the keyboard, and land on what was said", async ({ page, ids }) => {
  // Results open on a part only once the transcript's speakers are labeled.
  await open(page, `/sources/${ids.source}`);
  await page.getByRole("button", { name: "Name speakers yourself" }).click();
  await expect(page.locator('[data-part="0"]')).toBeVisible();

  await open(page, "/guide");
  await page.keyboard.press("Control+k");
  const box = page.getByRole("combobox", { name: "Search everything" });
  await expect(box).toBeFocused();
  await box.fill("Fernbrook");
  await expect(page.getByRole("option").first()).toHaveAttribute("aria-selected", "true");

  // Enter straight after typing waits for these results instead of opening one of the last ones.
  await box.fill("halcyon three regions");
  await box.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/sources/${ids.source}\\?part=\\d+`));
  await expect(box).toBeHidden();
  const part = new URL(page.url()).searchParams.get("part");
  await expect(page.locator(`[data-part="${part}"]`)).toBeInViewport();

  await page.keyboard.press("Control+k");
  await box.fill("fernbrook");
  await page.getByRole("button", { name: /^Jobs and companies/ }).click();
  await expect(page.getByRole("group", { name: "Questions" })).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Jobs and companies" }).getByRole("option").first()).toBeVisible();
});

test("a new question can be found straight away, and searching for nothing says so", async ({ page }) => {
  const question = "When did you last overrule a periwinkle forecast?";
  await open(page, "/questions?add=1");
  const panel = page.getByRole("region", { name: "Add a question" });
  await panel.getByRole("textbox", { name: "Question", exact: true }).fill(question);
  await panel.getByRole("button", { name: "Save question" }).click();
  await expect(page.getByRole("status").filter({ hasText: /added|saved/i }).first()).toBeVisible();

  await page.getByRole("button", { name: "Search everything" }).click();
  const box = page.getByRole("combobox", { name: "Search everything" });
  await box.fill("periwinkle forecasts");
  await expect(page.getByRole("option", { name: question })).toBeVisible();
  await box.fill("no such words anywhere");
  await expect(page.getByText("Nothing found.")).toBeVisible();
  await box.press("Escape");
  await expect(box).toBeHidden();
});
