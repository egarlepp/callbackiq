import { expect, open, test, unlock } from "./support/test";

test.use({ vault: "empty" });

const MINE = "a fictional passphrase for one test";

test("set up a vault, lock it, and get back in both ways", async ({ page }) => {
  let recoveryKey = "";
  const lock = async () => {
    await page.getByRole("button", { name: /^Your profile and settings/ }).click();
    await page.getByTitle("Lock the vault now").click();
    await expect(page.getByRole("heading", { name: "Unlock" })).toBeVisible();
  };

  await test.step("a new install opens on setup", async () => {
    await open(page, "/");
    await expect(page).toHaveURL("/setup");
    await page.getByLabel("Passphrase", { exact: false }).first().fill(MINE);
    await page.getByLabel("Confirm passphrase").fill(MINE);
    await page.getByRole("button", { name: "Create vault" }).click();
  });

  await test.step("the recovery key has to be saved before going on", async () => {
    const key = page.locator("p.font-mono");
    await expect(key).toHaveText(/^\s*\w{4}(-\w{4})+\s*$/);
    recoveryKey = (await key.innerText()).trim();
    await expect(page.getByRole("link", { name: "Continue" })).toBeHidden();
    await page.getByLabel(/I saved it/).check();
    await page.getByRole("link", { name: "Continue" }).click();
    await expect(page).toHaveURL("/");
    await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  });

  await test.step("a locked vault shows nothing but the unlock page", async () => {
    await lock();
    await open(page, "/questions");
    await expect(page).toHaveURL("/unlock");
    await expect(page.getByRole("navigation", { name: "Main" })).toBeHidden();
  });

  await test.step("a wrong passphrase is refused", async () => {
    await unlock(page, "not the passphrase at all");
    await expect(page.getByRole("alert").filter({ hasText: /passphrase/i })).toBeVisible();
    await expect(page).toHaveURL("/unlock");
  });

  await test.step("the passphrase opens it", async () => {
    await unlock(page, MINE);
    await expect(page).toHaveURL("/");
    await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  });

  await test.step("so does the recovery key", async () => {
    await lock();
    await page.getByRole("button", { name: "Use the recovery key instead" }).click();
    await page.getByLabel("Recovery key").fill(recoveryKey);
    await page.getByRole("button", { name: "Unlock", exact: true }).click();
    await expect(page).toHaveURL("/");
    await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  });
});
