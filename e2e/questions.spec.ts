import { EXTRACTED } from "./support/ai-stand-in";
import { expect, open, test } from "./support/test";

test("add a question by hand and find it by its answer", async ({ page }) => {
  const question = "Which vendor contract did you walk away from?";
  await open(page, "/questions?add=1");
  const panel = page.getByRole("region", { name: "Add a question" });
  await panel.getByRole("textbox", { name: "Question", exact: true }).fill(question);
  await panel.getByRole("textbox", { name: /^Your answer/ }).fill("The tarpaulin supplier, over the renewal clause.");
  await panel.getByRole("button", { name: "Save question" }).click();
  await expect(page.getByRole("status").filter({ hasText: "with your answer" })).toBeVisible();

  const search = page.getByPlaceholder("Search questions and answers…");
  await search.fill("tarpaulin");
  await search.press("Enter");
  await expect(page).toHaveURL(/q=tarpaulin/);
  await expect(page.getByRole("main")).toContainText(question);
  await expect(page.getByRole("main")).not.toContainText("Why Fernbrook, and why now?");
});

test("import a transcript, review what the AI found, and save it to the bank", async ({ page }) => {
  const [kept, dropped] = EXTRACTED.questions.map((q) => q.question);
  await open(page, "/import");
  await page.getByLabel("Or paste the text").fill(
    `**Riley Okafor:** ${kept}\n\n**Sam Rivera:** We rank them by revenue at risk every Monday.\n\n**Riley Okafor:** ${dropped}\n\n**Sam Rivera:** Agree on the success test before the first call.`,
  );
  await page.locator("#import-title").fill("Fictional escalations call");
  await page.locator('input[name="consent"]').check();
  await page.getByRole("button", { name: "Import and encrypt" }).click();
  await expect(page).toHaveURL(/\/sources\/[0-9a-f-]{36}/);

  await page.getByRole("button", { name: "Extract questions" }).click();
  await expect(page.getByText("2 questions found.")).toBeVisible();
  await page.getByLabel("Keep #2").uncheck();
  await page.getByRole("button", { name: "Save to question bank" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved to the question bank" })).toBeVisible();

  await open(page, "/questions");
  await expect(page.getByRole("main")).toContainText(kept ?? "");
  await expect(page.getByRole("main")).not.toContainText(dropped ?? "");
});
