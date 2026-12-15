"use server";

import { startBackgroundRun } from "@/lib/app/background-runs";
import { redirect } from "@/lib/app/fresh-redirect";
import { claudeClient, friendlyError, requireUnlocked } from "@/lib/app/server";
import { METHODOLOGIES, type Methodology, type PrepStatus, type QuestionCategory } from "@/lib/db/schema";
import { bulkTagQuestions, setQuestionTags } from "@/lib/services/bank";
import { deleteAiAnswer, MAX_AI_ANSWERS_PER_RUN, saveAiAnswerToLibrary, writeAiAnswers } from "@/lib/services/bank-answers";

/** Saves a question's theme, rounds and regions from the Question bank, then returns to the same filtered list. */
export async function setQuestionTagsAction(questionId: string, back: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const safeBack = back.startsWith("/questions") ? back : "/questions";
  const theme = form.get("theme");
  const rounds = form.getAll("round").filter((v): v is string => typeof v === "string");
  const other = form.get("roundOther");
  if (typeof other === "string") rounds.push(...other.split(",").map((r) => r.trim()).filter(Boolean));
  try {
    // The row form always sends its region boxes (marked by regionsShown), so unticking them all clears them.
    const regions = form.get("regionsShown") ? form.getAll("region").filter((v): v is string => typeof v === "string") : undefined;
    setQuestionTags(ctx.database.db, questionId, { theme: typeof theme === "string" ? theme : "", askedIn: rounds, regions });
  } catch (err) {
    redirect(`${safeBack}${safeBack.includes("?") ? "&" : "?"}error=${encodeURIComponent(friendlyError(err))}`);
  }
  redirect(safeBack);
}

const str = (v: FormDataEntryValue | null): string | undefined => (typeof v === "string" ? v : undefined);

const withParam = (back: string, key: string, value: string) => `${back}${back.includes("?") ? "&" : "?"}${key}=${encodeURIComponent(value)}`;

/** Applies a theme, rounds and/or type to every ticked question in the bank, then returns to the same list. */
export async function bulkTagQuestionsAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const backRaw = form.get("back");
  const back = typeof backRaw === "string" && backRaw.startsWith("/questions") ? backRaw : "/questions";
  const strings = (name: string) => form.getAll(name).filter((v): v is string => typeof v === "string");
  const rounds = strings("bulkRound");
  const other = form.get("bulkRoundOther");
  if (typeof other === "string") rounds.push(...other.split(",").map((r) => r.trim()).filter(Boolean));
  const category = form.get("bulkCategory");
  const regions = strings("bulkRegion");
  const otherRegions = form.get("bulkRegionOther");
  if (typeof otherRegions === "string") regions.push(...otherRegions.split(",").map((r) => r.trim()).filter(Boolean));
  const prep = form.get("bulkPrep");
  const company = str(form.get("whereCompany"));
  let changed = 0;
  try {
    changed = bulkTagQuestions(ctx.database.db, {
      questionIds: strings("questionId"),
      themeMode: (form.get("themeMode") as "keep" | "set" | "clear" | null) ?? "keep",
      theme: typeof form.get("bulkTheme") === "string" ? (form.get("bulkTheme") as string) : "",
      roundsMode: (form.get("roundsMode") as "keep" | "add" | "remove" | "replace" | null) ?? "keep",
      rounds,
      category: typeof category === "string" && category ? (category as QuestionCategory) : undefined,
      regionsMode: (form.get("regionsMode") as "keep" | "add" | "remove" | "replace" | null) ?? "keep",
      regions,
      prepStatus: typeof prep === "string" && prep ? (prep as PrepStatus | "clear") : undefined,
      whereMode: (form.get("whereMode") as "keep" | "add" | "replace" | null) ?? "keep",
      companyId: company === "__new" ? undefined : company,
      newCompany: company === "__new" ? str(form.get("whereNewCompany")) : undefined,
      roleId: str(form.get("whereJob")),
      roundId: str(form.get("whereRound")),
      interviewerId: form.get("whereInterviewer") === "__new" ? undefined : str(form.get("whereInterviewer")),
      newInterviewer: str(form.get("whereNewInterviewer")),
      newInterviewerTitle: str(form.get("whereNewInterviewerTitle")),
    });
  } catch (err) {
    redirect(withParam(back, "error", friendlyError(err)));
  }
  redirect(withParam(back, "tagged", String(changed)));
}

const safeBank = (raw: FormDataEntryValue | null | string): string => (typeof raw === "string" && raw.startsWith("/questions") && !raw.startsWith("//") ? raw : "/questions");

/**
 * Has Claude write an AI answer for each question picked in the bank (ticked
 * rows, or every row in the list), as a background run. Answers cite verified
 * facts only; anything else is a gap. One run at a time per methodology.
 */
export async function writeAiAnswersAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const back = safeBank(form.get("back"));
  const ids = [...new Set(form.getAll("aiQuestionId").filter((v): v is string => typeof v === "string" && v.length > 0 && v.length <= 64))];
  if (!ids.length) redirect(withParam(back, "error", "Tick at least one question first."));
  if (ids.length > MAX_AI_ANSWERS_PER_RUN) redirect(withParam(back, "error", `Pick at most ${MAX_AI_ANSWERS_PER_RUN} questions in one run.`));
  const methodRaw = form.get("aiMethod");
  const methodology: Methodology = METHODOLOGIES.find((m) => m === methodRaw) ?? "classic";
  const skipExisting = form.get("aiSkip") === "on";
  const client = await claudeClient();
  if (!client) redirect(withParam(back, "error", "Add your Claude API key in Settings first."));
  const n = ids.length;
  const run = startBackgroundRun(
    ctx,
    { feature: "bank-answer", key: `bank-answers:${methodology}`, label: `AI answers: ${n} ${n === 1 ? "question" : "questions"}`, href: back },
    async () => {
      const r = await writeAiAnswers(ctx.database.db, client, ids, { methodology, skipExisting });
      const parts = [`${r.written} AI ${r.written === 1 ? "answer" : "answers"} written`];
      if (r.gaps) parts.push(`${r.gaps} ${r.gaps === 1 ? "gap" : "gaps"} to fill`);
      if (r.skipped) parts.push(`${r.skipped} skipped`);
      if (r.failed) parts.push(`${r.failed} failed`);
      return { message: `${parts.join(", ")}.`, href: withParam(back, "answers", "1"), failed: r.written === 0 && r.failed > 0 };
    },
  );
  redirect(withParam(back, run.started ? "aiStarted" : "aiRunning", String(n)));
}

/** Copies an AI answer into My best answers as a draft, then opens it there to check and verify. */
export async function saveAiAnswerAction(aiAnswerId: string, back: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const safe = safeBank(back);
  let entryId: string;
  try {
    entryId = saveAiAnswerToLibrary(ctx.database.db, aiAnswerId, { replace: form.get("replace") === "1" });
  } catch (err) {
    redirect(withParam(safe, "error", friendlyError(err)));
  }
  redirect(`/library/${entryId}`);
}

export async function deleteAiAnswerAction(aiAnswerId: string, back: string): Promise<void> {
  const ctx = await requireUnlocked();
  deleteAiAnswer(ctx.database.db, aiAnswerId);
  redirect(safeBank(back));
}
