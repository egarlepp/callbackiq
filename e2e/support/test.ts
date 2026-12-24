import { test as base, expect, type BrowserContext, type Page } from "@playwright/test";
import { startApp, type RunningApp } from "./app";
import { PASSPHRASE, seedIds, type SeedIds } from "./seed-info";

export { expect };

/** Opens a page and waits until React has taken it over, so the first click is never lost. */
export async function open(page: Page, path: string) {
  const response = await page.goto(path);
  await page.waitForFunction(() => {
    const header = document.querySelector("header");
    return header !== null && Object.keys(header).some((k) => k.startsWith("__reactFiber$"));
  });
  return response;
}

export async function unlock(page: Page, passphrase: string): Promise<void> {
  await page.getByLabel("Passphrase").fill(passphrase);
  await page.getByRole("button", { name: "Unlock", exact: true }).click();
}

/** Collects what a user would not see but a broken page causes: script errors, failed requests, calls to the internet. */
function watch(context: BrowserContext): string[] {
  const problems: string[] = [];
  context.on("weberror", (e) => problems.push(`Script error on ${e.page()?.url() ?? "a page"}: ${e.error().message}`));
  context.on("console", (m) => {
    if (m.type() === "error") problems.push(`Console error on ${m.page()?.url() ?? "a page"}: ${m.text()} ${m.location().url}`);
  });
  context.on("response", (r) => {
    if (r.status() >= 500) problems.push(`${r.status()} from ${r.request().method()} ${r.url()}`);
  });
  context.on("request", (r) => {
    const { protocol, hostname } = new URL(r.url());
    if (protocol.startsWith("http") && hostname !== "127.0.0.1") problems.push(`Request to another computer: ${r.url()}`);
  });
  return problems;
}

interface TestFixtures {
  /** Runs for every test and fails it on anything `watch` saw. */
  clean: undefined;
}
interface WorkerFixtures {
  /** Which data the file's app starts with. "empty" is a first run, before any vault. */
  vault: "sample" | "empty";
  app: RunningApp;
  ids: SeedIds;
}

export const test = base.extend<TestFixtures, WorkerFixtures>({
  vault: ["sample", { scope: "worker", option: true }],
  app: [
    async ({ vault, browser }, use) => {
      const app = await startApp(vault);
      try {
        if (vault === "sample") {
          const page = await browser.newPage();
          await open(page, `${app.url}/unlock`);
          await unlock(page, PASSPHRASE);
          await page.waitForURL(`${app.url}/`);
          await page.close();
        }
        await use(app);
      } finally {
        await app.stop();
      }
    },
    { scope: "worker", timeout: 60_000 },
  ],
  // Playwright reads the first argument's names, so it has to be a pattern even when empty.
  // eslint-disable-next-line no-empty-pattern
  ids: [async ({}, use) => use(seedIds()), { scope: "worker" }],
  baseURL: async ({ app }, use) => use(app.url),
  clean: [
    async ({ context, app }, use, info) => {
      const problems = watch(context);
      const alreadyUnanswered = app.ai.unanswered.length;
      await use(undefined);
      problems.push(...app.ai.unanswered.slice(alreadyUnanswered).map((r) => `AI request with no stand-in answer: ${r}`));
      if (problems.length || info.status !== info.expectedStatus) await info.attach("server log", { body: app.log(), contentType: "text/plain" });
      expect(problems, "the page ran without errors").toEqual([]);
    },
    { auto: true },
  ],
});
