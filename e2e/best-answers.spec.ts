import { CLEANED_SENTENCE } from "./support/ai-stand-in";
import { expect, open, test } from "./support/test";

test("say what is missing, fix it, and compare the AI's version", async ({ page, ids }) => {
  const claim = "I ran a weekly review with every regional lead.";
  const main = page.getByRole("main");
  await open(page, `/library/${ids.libraryEntry}?edit=1`);

  // A claim typed in the editor needs proof before the answer can be verified.
  await page.getByRole("button", { name: "Add a sentence" }).click();
  await page.getByRole("textbox", { name: "Sentence 2" }).fill(claim);
  await expect(main).toContainText("1 sentence needs proof");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(main).toContainText("1 to fix before you can verify");
  await expect(main).toContainText(claim);

  await page.getByRole("textbox", { name: "What is true, for number 1" }).fill("Ran a weekly review with all three regional leads");
  await page.getByRole("button", { name: "Save as my fact" }).click();
  await expect(main).toContainText("Nothing. Every claim has a verified fact behind it.");

  await page.getByRole("button", { name: "Clean up my answer" }).click();
  await page.getByRole("link", { name: "Compare it with yours" }).click();
  await expect(main).toContainText("What the AI read");
  await expect(main).toContainText(CLEANED_SENTENCE);
  await expect(main).toContainText(claim);
  await page.getByRole("button", { name: "Use this version" }).click();
  await expect(main).toContainText("The AI version is now your draft");
  await expect(main).not.toContainText(claim);

  await page.getByRole("link", { name: "All best answers" }).click();
  await expect(page).toHaveURL(/\/library$/);
});

test("a fact typed in the editor proves the sentence", async ({ page, ids }) => {
  await open(page, `/library/${ids.libraryEntry}?edit=1`);
  const main = page.getByRole("main");
  await page.getByRole("button", { name: "Add a sentence" }).click();
  await page.getByRole("textbox", { name: "Sentence 2" }).fill("I halved setup time.");
  await page.getByRole("textbox", { name: /Type what is true/ }).fill("Halved demo setup time in one quarter");
  await page.getByRole("button", { name: "Save as my fact" }).click();
  await expect(main).toContainText("Every claim has proof");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(main).toContainText("Halved demo setup time in one quarter");
  await expect(main).toContainText("Nothing. Every claim has a verified fact behind it.");
});
