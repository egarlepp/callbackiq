import { groupLinks, isGroup, NAV, USER_MENU } from "@/components/nav";
import { expect, open, test } from "./support/test";

for (const entry of NAV) {
  test(`the ${entry.label} menu item goes where it says`, async ({ page }) => {
    await open(page, "/guide");
    const bar = page.getByRole("navigation", { name: "Main" });
    if (!isGroup(entry)) {
      await bar.getByRole("link", { name: entry.label, exact: true }).click();
      await expect(page).toHaveURL(entry.href);
      return;
    }
    for (const link of groupLinks(entry)) {
      const menu = bar.getByRole("button", { name: entry.label, exact: true });
      await menu.click();
      await bar.locator(`a[href="${link.href}"]`).click();
      await expect(page).toHaveURL(link.href);
      await expect(page.getByRole("main").getByRole("heading", { level: 1 }).first()).toBeVisible();
      // The menu closes itself on the new page; the next click has to open it, not close it.
      await expect(menu).toHaveAttribute("aria-expanded", "false");
    }
  });
}

test("the photo menu opens its pages, and dark mode stays on", async ({ page }) => {
  await open(page, "/");
  const photo = page.getByRole("button", { name: /^Your profile and settings/ });
  for (const link of USER_MENU) {
    await photo.click();
    await page.locator(`#nav-me a[href="${link.href}"]`).click();
    await expect(page).toHaveURL(link.href);
    await expect(photo).toHaveAttribute("aria-expanded", "false");
  }
  const html = page.locator("html");
  await photo.click();
  await page.getByRole("button", { name: "Switch to dark mode" }).click();
  await expect(html).toHaveAttribute("data-theme", "dark");
  await open(page, "/questions");
  await expect(html).toHaveAttribute("data-theme", "dark");
});
