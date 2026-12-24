import { expect, open, test } from "./support/test";

test("add a job, then an interview for it", async ({ page }) => {
  await open(page, "/jobs/new");
  await page.getByRole("combobox", { name: "Company" }).selectOption({ label: "+ Add a new company…" });
  await page.getByLabel("New company name").fill("Quillmark");
  await page.getByLabel("Role title").fill("Principal Solutions Architect");
  await page.getByLabel("Pay").fill("$190k");
  await page.getByRole("button", { name: "Add job", exact: true }).click();
  await expect(page).toHaveURL(/\/jobs\/[0-9a-f-]{36}\?created=1/);
  const job = new URL(page.url()).pathname.split("/").pop() ?? "";
  await expect(page.getByRole("main")).toContainText("Principal Solutions Architect");
  await expect(page.getByRole("main")).toContainText("Quillmark");

  await open(page, `/jobs/interview?job=${job}`);
  await page.getByLabel("Interview", { exact: true }).fill("Architecture review");
  await page.getByLabel("Date", { exact: true }).fill("2031-03-04");
  await page.getByRole("button", { name: "Add interview", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/jobs/${job}\\?saved=1`));
  await expect(page.locator("#interviews")).toContainText("Architecture review");

  await open(page, "/jobs");
  await expect(page.getByRole("main")).toContainText("Quillmark");
});
