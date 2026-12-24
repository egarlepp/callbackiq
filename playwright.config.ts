import { defineConfig, devices } from "@playwright/test";

/*
 * Browser tests: npm run build, then npm run test:browser. See e2e/README.md.
 * Each worker runs its own copy of the built app on a throwaway vault, so test
 * files can run side by side without sharing data.
 */
const ci = Boolean(process.env.CI);

export default defineConfig({
  testDir: "e2e",
  globalSetup: "./e2e/support/global-setup.ts",
  outputDir: "test-results",
  fullyParallel: true,
  workers: 2,
  forbidOnly: ci,
  // One retry on CI, so a slow machine does not hold up a merge. A test that needed it is still reported as flaky.
  retries: ci ? 1 : 0,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: ci ? [["list"], ["github"], ["html", { open: "never" }]] : [["list"]],
  use: {
    ...devices["Desktop Chrome"],
    viewport: { width: 1440, height: 900 },
    locale: "en-US",
    timezoneId: "UTC",
    navigationTimeout: 20_000,
    actionTimeout: 10_000,
    screenshot: "only-on-failure",
    trace: ci ? "on-first-retry" : "off",
    launchOptions: {
      // Nothing outside this computer resolves, so a page that reaches out fails its test.
      args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"],
      // For a machine that already has a Chromium and cannot download Playwright's.
      ...(process.env.E2E_CHROMIUM ? { executablePath: process.env.E2E_CHROMIUM } : {}),
    },
  },
});
