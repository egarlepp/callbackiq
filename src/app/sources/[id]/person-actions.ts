"use server";

import { redirect } from "@/lib/app/fresh-redirect";
import { claudeClient, friendlyError, requireUnlocked } from "@/lib/app/server";
import { startBackgroundRun } from "@/lib/app/background-runs";
import { personDetailsRun } from "@/lib/app/person-details-run";
import { PERSON_DETAIL_KINDS } from "@/lib/db/schema";
import {
  addDetailSchema,
  addPersonDetail,
  discardFindings,
  type FindingPick,
  findingPicksSchema,
  saveFindings,
} from "@/lib/services/person-details";

const page = (docId: string) => `/sources/${docId}`;
const withError = (docId: string, err: unknown) => `${page(docId)}?error=${encodeURIComponent(friendlyError(err))}#people`;

/** Has Claude read the call for what the interviewers said about themselves, in the background. */
export async function findPersonDetailsAction(docId: string): Promise<void> {
  const ctx = await requireUnlocked();
  const client = await claudeClient();
  if (!client) redirect(`${page(docId)}?error=NO_API_KEY#people`);
  startBackgroundRun(ctx, ...personDetailsRun(ctx.database.db, client, docId));
  redirect(`${page(docId)}#people`);
}

/** Keeps the ticked details on the people picked for them. */
export async function saveFindingsAction(docId: string, count: number, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  let saved = 0;
  try {
    const kinds = new Set<string>(PERSON_DETAIL_KINDS);
    const picks: FindingPick[] = [];
    for (let i = 0; i < Math.min(count, 200); i++) {
      const kind = String(form.get(`kind-${i}`) ?? "");
      picks.push({
        index: i,
        keep: form.get(`keep-${i}`) === "on",
        interviewerId: String(form.get(`person-${i}`) ?? "") || null,
        kind: (kinds.has(kind) ? kind : "background") as FindingPick["kind"],
        detail: String(form.get(`detail-${i}`) ?? "").trim(),
      });
    }
    saved = saveFindings(ctx.database.db, docId, findingPicksSchema.parse(picks));
  } catch (err) {
    redirect(withError(docId, err));
  }
  redirect(`${page(docId)}?kept=${saved}#people`);
}

/** Drops what Claude found. */
export async function discardFindingsAction(docId: string): Promise<void> {
  const ctx = await requireUnlocked();
  discardFindings(ctx.database.db, docId);
  redirect(`${page(docId)}#people`);
}

export type PartDetailResult = { ok: true; added: boolean } | { ok: false; error: string };

/** Keeps one part of Who said what as a detail on a person, from the transcript's editor. */
export async function savePartDetailAction(
  docId: string,
  input: { interviewerId: string; kind: string; detail: string; quote: string; atMs: number | null },
): Promise<PartDetailResult> {
  const ctx = await requireUnlocked();
  try {
    const parsed = addDetailSchema.parse({ interviewerId: input.interviewerId, kind: input.kind, detail: input.detail, quote: input.quote.slice(0, 1000) });
    const atMs = typeof input.atMs === "number" && Number.isFinite(input.atMs) && input.atMs >= 0 ? Math.round(input.atMs) : null;
    const added = addPersonDetail(ctx.database.db, parsed, { docId, atMs });
    return { ok: true, added };
  } catch (err) {
    return { ok: false, error: friendlyError(err) };
  }
}
