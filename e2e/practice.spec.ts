import { SCORE_RATIONALE, SUGGESTED_SENTENCE } from "./support/ai-stand-in";
import { expect, open, test } from "./support/test";

test("type a practice answer and get it scored", async ({ page, app }) => {
  const answer = "I brought the regional leads together and we agreed on one shared demo environment.";
  await open(page, "/practice");
  await page.getByRole("button", { name: "Start practicing" }).click();
  await expect(page).toHaveURL(/\/practice\/[0-9a-f-]{36}$/);
  await page.getByRole("button", { name: "Type it instead" }).click();
  await page.getByRole("textbox", { name: /^Your answer/ }).fill(answer);
  const release = app.ai.hold();
  await page.getByRole("button", { name: "Score this answer" }).click();
  await expect(page.getByRole("heading", { name: "The AI is scoring your answer" })).toBeVisible();
  release();

  // The page opens the feedback by itself when the score is in.
  await expect(page).toHaveURL(/\/practice\/attempts\/[0-9a-f-]{36}/);
  const main = page.getByRole("main");
  await expect(main).toContainText(SCORE_RATIONALE);
  await expect(main).toContainText(SUGGESTED_SENTENCE);
  await page.getByText("Your answer as scored").click();
  await expect(main.getByText(answer)).toBeVisible();
});
