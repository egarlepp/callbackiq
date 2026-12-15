import { eq } from "drizzle-orm";
import { AiError, type ClaudeClient } from "../ai/client";
import type { AppDatabase } from "../db/client";
import { sourceDocuments, type ExtractOption, type ExtractPlan } from "../db/schema";
import { cleanExtractOptions, EXTRACT_OPTION_INFO } from "../ingest/extract-options";
import { logRoundActivity } from "./job-activity";
import { draftRoundBestAnswers, RoundPrepError, writeDebriefSynopsis, writeRoundPrepQuestions } from "./round-prep";
import { ThankYouError, writeThankYou } from "./thank-you-notes";

/*
 * The "Also do" steps picked with question extraction. Each is a step the
 * interview page already offers, run here for the transcript's interview:
 * the debrief draft and thank-you notes right after extraction, prep questions
 * and best answer drafts when the review is saved. One failing step never
 * stops the others; each outcome is kept on the source for its page to show.
 */

type Result = ExtractPlan["results"][number];

const whenOf = (option: ExtractOption) => EXTRACT_OPTION_INFO.find((i) => i.option === option)?.when ?? "extract";
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function planOf(db: AppDatabase, docId: string): { roundId: string | null; plan: ExtractPlan | null } {
  const row = db.select({ roundId: sourceDocuments.roundId, plan: sourceDocuments.extractPlan }).from(sourceDocuments).where(eq(sourceDocuments.id, docId)).get();
  return { roundId: row?.roundId ?? null, plan: row?.plan ?? null };
}

/**
 * Saves what was picked, keeping earlier outcomes. A source with no interview
 * keeps no picks, since every step needs one.
 */
export function saveExtractPicks(db: AppDatabase, docId: string, picks: readonly ExtractOption[]): void {
  const { roundId, plan } = planOf(db, docId);
  const next: ExtractPlan | null = roundId ? { picks: cleanExtractOptions(picks), results: plan?.results ?? [] } : null;
  db.update(sourceDocuments).set({ extractPlan: next }).where(eq(sourceDocuments.id, docId)).run();
}

/**
 * The picks after the review form: its ticks replace the review-time steps,
 * and the steps that ran with extraction stay as they were picked.
 */
export function withReviewPicks(stored: readonly ExtractOption[], ticked: readonly ExtractOption[]): ExtractOption[] {
  const keep = stored.filter((o) => whenOf(o) === "extract");
  const add = ticked.filter((o) => whenOf(o) === "review");
  return EXTRACT_OPTION_INFO.map((i) => i.option).filter((o) => keep.includes(o) || add.includes(o));
}

/** True when the source has picked steps of this kind waiting to run. */
export function hasFollowUps(db: AppDatabase, docId: string, when: "extract" | "review"): boolean {
  const { roundId, plan } = planOf(db, docId);
  return Boolean(roundId && plan?.picks.some((o) => whenOf(o) === when));
}

/** What a failed step shows: the app's own message for known errors, an error code for Claude's, never raw text. */
function failure(option: ExtractOption, err: unknown, at: number): Result {
  if (err instanceof RoundPrepError || err instanceof ThankYouError) return { option, ok: false, detail: err.message, at };
  if (err instanceof AiError) return { option, ok: false, detail: "", code: err.code, at };
  return { option, ok: false, detail: "Something went wrong.", at };
}

async function runOne(db: AppDatabase, client: ClaudeClient, roundId: string, option: ExtractOption, at: number): Promise<Result> {
  try {
    switch (option) {
      case "debrief": {
        const n = await writeDebriefSynopsis(db, client, roundId);
        logRoundActivity(db, roundId, `Filled in the debrief from the transcript (${plural(n, "topic", "topics")})`);
        return { option, ok: true, detail: `${plural(n, "topic", "topics")} drafted in the interview's debrief.`, at };
      }
      case "thankYou": {
        const n = await writeThankYou(db, client, roundId);
        logRoundActivity(db, roundId, `Drafted ${plural(n, "thank-you note", "thank-you notes")}`);
        return { option, ok: true, detail: `${plural(n, "note", "notes")} drafted. Nothing was sent.`, at };
      }
      case "prepQuestions": {
        const n = await writeRoundPrepQuestions(db, client, roundId);
        logRoundActivity(db, roundId, `Suggested ${plural(n, "prep question", "prep questions")}`);
        return { option, ok: true, detail: `${plural(n, "question", "questions")} suggested on the interview's page.`, at };
      }
      case "bestAnswers": {
        const r = await draftRoundBestAnswers(db, client, roundId);
        if (r.drafted > 0) logRoundActivity(db, roundId, `Drafted ${plural(r.drafted, "best answer", "best answers")}`);
        const rest = [r.remaining ? `${r.remaining} still to do` : "", r.failed ? `${r.failed} failed` : ""].filter(Boolean).join(", ");
        return { option, ok: r.failed === 0, detail: `${plural(r.drafted, "draft", "drafts")} written${rest ? `, ${rest}` : ""}.`, at };
      }
    }
  } catch (err) {
    return failure(option, err, at);
  }
}

/**
 * Runs the picked steps of one kind for the source's interview, in the list's
 * order (so the debrief draft is there before the thank-you notes), and keeps
 * each outcome on the source. Returns this run's outcomes.
 */
export async function runFollowUps(
  db: AppDatabase,
  client: ClaudeClient,
  docId: string,
  when: "extract" | "review",
  now: Date = new Date(),
): Promise<Result[]> {
  const { roundId, plan } = planOf(db, docId);
  if (!roundId || !plan) return [];
  const out: Result[] = [];
  for (const option of cleanExtractOptions(plan.picks).filter((o) => whenOf(o) === when)) {
    out.push(await runOne(db, client, roundId, option, now.getTime()));
  }
  if (out.length) {
    // Read again: the picks may have changed while the steps ran.
    const latest = planOf(db, docId).plan ?? plan;
    const results = [...latest.results.filter((r) => !out.some((o) => o.option === r.option)), ...out];
    db.update(sourceDocuments).set({ extractPlan: { picks: latest.picks, results } }).where(eq(sourceDocuments.id, docId)).run();
  }
  return out;
}

/** One line for the background run's message, such as "Debrief summary draft done; Thank-you note drafts failed." */
export function followUpSummary(results: readonly Result[]): string {
  return results.map((r) => `${EXTRACT_OPTION_INFO.find((i) => i.option === r.option)?.label ?? r.option} ${r.ok ? "done" : "failed"}`).join("; ");
}
