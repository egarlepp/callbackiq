import { readdirSync } from "node:fs";
import path from "node:path";
import type { SeedIds } from "./support/seed-info";
import { expect, open, test } from "./support/test";

/*
 * Opens every page the app has, on the sample vault. Pages are found on disk,
 * so a new one is covered as soon as it exists. A page with an id in its
 * address also needs a line in WITH_ID.
 */

/** Which seeded row each page with an id opens on. */
const WITH_ID: Record<string, (ids: SeedIds) => string> = {
  "/cheat-sheets/[sheetId]": (s) => `/cheat-sheets/${s.sheet}`,
  "/companies/[companyId]": (s) => `/companies/${s.company}`,
  "/grading/[attemptId]": (s) => `/grading/${s.attempt}`,
  "/grading/review/[attemptId]": (s) => `/grading/review/${s.attempt}`,
  "/jobs/[roleId]": (s) => `/jobs/${s.job}`,
  "/jobs/[roleId]/audit": (s) => `/jobs/${s.job}/audit`,
  "/jobs/[roleId]/cv-check": (s) => `/jobs/${s.job}/cv-check`,
  "/jobs/[roleId]/interview/[roundId]": (s) => `/jobs/${s.job}/interview/${s.pastRound}`,
  "/jobs/[roleId]/interview/[roundId]/dossier": (s) => `/jobs/${s.job}/interview/${s.round}/dossier`,
  "/jobs/[roleId]/interview/[roundId]/live": (s) => `/jobs/${s.job}/interview/${s.round}/live`,
  "/jobs/[roleId]/sheet-profile": (s) => `/jobs/${s.job}/sheet-profile`,
  "/jobs/[roleId]/sheet/[roundId]": (s) => `/jobs/${s.job}/sheet/${s.round}`,
  "/jobs/offers/practice/[practiceId]": (s) => `/jobs/offers/practice/${s.negotiation}`,
  "/library/[entryId]": (s) => `/library/${s.libraryEntry}`,
  "/library/import/[docId]": (s) => `/library/import/${s.answersDoc}`,
  "/mock/[sessionId]": (s) => `/mock/${s.mockSession}`,
  "/practice/[sessionId]": (s) => `/practice/${s.practiceSession}`,
  "/practice/attempts/[attemptId]": (s) => `/practice/attempts/${s.attempt}`,
  "/research/[companyId]": (s) => `/research/${s.company}`,
  "/roles/[id]": (s) => `/roles/${s.role}`,
  "/roles/[id]/structure": (s) => `/roles/${s.role}/structure`,
  "/sources/[id]": (s) => `/sources/${s.source}`,
  "/targeting/[roleId]": (s) => `/targeting/${s.job}`,
  "/thank-you-notes/[roundId]": (s) => `/thank-you-notes/${s.pastRound}`,
};

/** Pages that send an unlocked vault on to another page, and where to. */
const SENT_ON: Record<string, (ids: SeedIds) => string> = {
  "/research": () => "/companies",
  "/research/[companyId]": (s) => `/companies/${s.company}`,
  "/restore": () => "/settings/backup",
  "/settings/usage": () => "/settings",
  "/targeting": () => "/jobs",
  "/targeting/[roleId]": () => "/jobs",
  "/unlock": () => "/",
};

/** Pages that need more than their address to show their content. */
const QUERY: Record<string, string> = {
  "/rubrics/edit": "?r=behavioral&from=1",
};

const APP = path.join("src", "app");
const routes = readdirSync(APP, { recursive: true, encoding: "utf8" })
  .filter((f) => path.basename(f) === "page.tsx")
  .map((f) => `/${path.dirname(f).split(path.sep).join("/")}`.replace(/^\/\.$/, "/"))
  .sort();

for (const route of routes) {
  test(`opens ${route}`, async ({ page, ids }) => {
    const known = WITH_ID[route];
    if (route.includes("[") && !known) throw new Error(`${route} is new: add it to WITH_ID in e2e/pages.spec.ts, and a row for it to e2e/support/seed.ts if there is none.`);
    const address = known?.(ids) ?? route;
    const response = await open(page, address + (QUERY[route] ?? ""));
    expect(response?.status()).toBe(200);
    expect(new URL(page.url()).pathname).toBe(SENT_ON[route]?.(ids) ?? address);
    await expect(page.getByRole("main").getByRole("heading", { level: 1 }).first()).toBeVisible();
    await expect(page.getByRole("alert").filter({ hasText: /\S/ })).toHaveCount(0);
  });
}

test("the lists above name pages that exist", () => {
  const listed = [WITH_ID, SENT_ON, QUERY].flatMap(Object.keys);
  expect(listed.filter((r) => !routes.includes(r))).toEqual([]);
});
