import type { ClaudeClient } from "../ai/client";
import type { UnlockedContext } from "../app/runtime";
import { defaultWebFetcher, type WebFetcher } from "../ingest/safe-fetch";
import { readGithub, readPortfolio, WebProfileError } from "../ingest/web-profile";
import { runFactExtraction, type FactExtractionOutcome } from "./profile";
import { storeProfileDocument } from "./sources";
import { getUserProfile } from "./user-profile";

/*
 * "Import from GitHub" and "Import from portfolio" on the Profile page. Only
 * when the user presses the button: the public page is read on this computer
 * (src/lib/ingest/web-profile.ts), stored encrypted as an import, and Claude
 * pulls facts out of it. Facts land unverified with the usual look-alike
 * check, exactly like a CV. If Claude fails, the import stays with
 * "Extract facts" to try again; nothing is fetched twice.
 */

export type WebProfileSource = "github" | "portfolio";

export interface WebProfileImportResult {
  docId: string;
  extraction: FactExtractionOutcome;
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export async function importWebProfile(
  ctx: UnlockedContext,
  source: WebProfileSource,
  client: ClaudeClient,
  fetcher: WebFetcher = defaultWebFetcher,
): Promise<WebProfileImportResult> {
  const me = getUserProfile(ctx.database.db);
  const url = source === "github" ? me.githubUrl : me.portfolioUrl;
  if (!url) throw new WebProfileError("NOT_FOUND", `Add your ${source === "github" ? "GitHub" : "portfolio"} link in Edit profile first`);

  let title: string;
  let fileName: string;
  let markdown: string;
  if (source === "github") {
    const gh = await readGithub(url, fetcher);
    title = `GitHub: ${gh.login} (${today()})`;
    fileName = `github-${gh.login}.md`;
    markdown = gh.markdown;
  } else {
    markdown = await readPortfolio(url, fetcher);
    const host = new URL(url).hostname.replace(/^www\./, "");
    title = `Portfolio: ${host} (${today()})`;
    fileName = `portfolio-${host.replace(/[^a-z0-9.-]/gi, "-")}.md`;
  }
  const docId = await storeProfileDocument(ctx, { kind: "web_profile", title, fileName, original: Buffer.from(markdown, "utf8"), text: markdown });
  return { docId, extraction: await runFactExtraction(ctx, client, docId) };
}
