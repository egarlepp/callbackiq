"use server";

import { startBackgroundRun, trackRun } from "@/lib/app/background-runs";
import { redirect } from "@/lib/app/fresh-redirect";
import { claudeClient, friendlyError, requireUnlocked } from "@/lib/app/server";
import { METHODOLOGIES, type Methodology, type PrepStatus, type QuestionCategory } from "@/lib/db/schema";
import { addQuestion, bulkTagQuestions, setQuestionTags, type AddQuestionResult } from "@/lib/services/bank";
import { suggestCategoriesForQuestion } from "@/lib/services/review";
import { addWordings, deleteWording, linkQuestions, makeWordingMain, unlinkWording } from "@/lib/services/question-links";
import { categorizeQuestionsWithAi, MAX_AI_CATEGORIZE_PER_RUN } from "@/lib/services/ai-categories";
import { deleteAiAnswer, MAX_AI_ANSWERS_PER_RUN, saveAiAnswerToLibrary, writeAiAnswers } from "@/lib/services/bank-answers";

/** Saves a question's categories, theme, rounds and regions from the Question bank, then returns to the same filtered list. */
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
    // Likewise categoriesShown: the row's picker sends nothing when every category is taken off.
    const categories = form.get("categoriesShown") ? form.getAll("categories").filter((v): v is string => typeof v === "string") : undefined;
    setQuestionTags(ctx.database.db, questionId, { theme: typeof theme === "string" ? theme : "", askedIn: rounds, regions, categories });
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
      categoriesMode: (form.get("categoriesMode") as "keep" | "add" | "remove" | "replace" | null) ?? "keep",
      categories: strings("bulkCategories"),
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

/**
 * Has Claude set the categories of the questions picked in the bank (ticked
 * rows, the uncategorized ones in the list, or the whole list), as a
 * background run. Categories are only added, never taken off.
 */
export async function categorizeWithAiAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const back = safeBank(form.get("back"));
  const ids = [...new Set(form.getAll("aiCatQuestionId").filter((v): v is string => typeof v === "string" && v.length > 0 && v.length <= 64))];
  if (!ids.length) redirect(withParam(back, "error", "No questions to categorize: tick some, or pick every question in this list."));
  if (ids.length > MAX_AI_CATEGORIZE_PER_RUN) redirect(withParam(back, "error", `Pick at most ${MAX_AI_CATEGORIZE_PER_RUN} questions in one run.`));
  const onlyUncategorized = form.get("aiCatOnlyNone") === "on";
  const allowNew = form.get("aiCatAllowNew") === "on";
  const client = await claudeClient();
  if (!client) redirect(withParam(back, "error", "Add your Claude API key in Settings first."));
  const n = ids.length;
  const run = startBackgroundRun(
    ctx,
    { feature: "suggest-categories", key: "bank-categories", label: `Categorize with AI: ${n} ${n === 1 ? "question" : "questions"}`, href: back },
    async () => {
      const r = await categorizeQuestionsWithAi(ctx.database.db, client, ids, { onlyUncategorized, allowNew });
      const parts = [`${r.tagged} ${r.tagged === 1 ? "question" : "questions"} categorized`];
      if (r.untouched) parts.push(`${r.untouched} left without a category`);
      if (r.skipped) parts.push(`${r.skipped} already had one`);
      if (r.newCategories.length) parts.push(`new on your list: ${[...new Set(r.newCategories)].join(", ")}`);
      else if (r.proposed.length) parts.push(`Claude also proposed: ${r.proposed.slice(0, 5).join(", ")}`);
      return { message: `${parts.join("; ")}.`, href: back, failed: false };
    },
  );
  redirect(withParam(back, run.started ? "catStarted" : "catRunning", String(n)));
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

/** One entry per non-empty line of a textarea. */
const lines = (v: FormDataEntryValue | null): string[] => (typeof v === "string" ? v.split(/\r?\n/).map((l) => l.trim()).filter(Boolean) : []);

/**
 * Adds one question (and, if given, your answer) from the Question bank's
 * Add a question panel. "Save and add another" keeps the panel open.
 */
export async function addQuestionAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const back = safeBank(form.get("back"));
  const another = form.get("next") === "another";
  let result: AddQuestionResult;
  try {
    result = addQuestion(ctx.database.db, {
      text: str(form.get("text")) ?? "",
      category: (str(form.get("category")) ?? "behavioral") as QuestionCategory,
      theme: str(form.get("theme")),
      roleId: str(form.get("roleId")),
      answer: str(form.get("answer")),
      answerKind: form.get("answerKind") === "interview" ? "interview" : "prep",
      mergeInto: form.get("target") === "existing" ? str(form.get("mergeInto")) : undefined,
      wordings: lines(form.get("wordings")),
      categories: form.getAll("categories").filter((v): v is string => typeof v === "string"),
    });
  } catch (err) {
    redirect(withParam(withParam(back, "add", "1"), "error", friendlyError(err)));
  }
  let next = withParam(back, result.merged ? "addedTo" : "added", result.questionId);
  if (result.answerSaved) next = withParam(next, "addedAnswer", "1");
  if (result.wordingsAdded) next = withParam(next, "addedWordings", String(result.wordingsAdded));
  if (another) next = withParam(next, "add", "1");
  redirect(next);
}

/** Claude's category picks for the question typed on Add a question; nothing is saved. */
export async function suggestQuestionCategoriesAction(question: string, answer: string): Promise<{ ids: string[]; proposed: string[] } | { error: string }> {
  const ctx = await requireUnlocked();
  const client = await claudeClient();
  if (!client) return { error: friendlyError("NO_API_KEY") };
  try {
    return await trackRun(
      ctx,
      { feature: "suggest-categories", key: "suggest-categories:add-question", label: "Suggest categories: a new question", href: "/questions?add=1" },
      () => suggestCategoriesForQuestion(ctx.database.db, client, { question: question.slice(0, 1000), answer: answer.slice(0, 20_000) }),
      (out) => `${out.ids.length + out.proposed.length} categories suggested.`,
    );
  } catch (err) {
    return { error: friendlyError(err) };
  }
}

/** Links the ticked questions as one question asked in other words, under the wording picked as the main one. */
export async function linkQuestionsAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const back = safeBank(form.get("back"));
  const mainId = str(form.get("linkMain")) ?? "";
  const ids = form.getAll("linkQuestionId").filter((v): v is string => typeof v === "string" && v.length > 0);
  let linked = 0;
  try {
    linked = linkQuestions(ctx.database.db, { mainId, otherIds: ids.filter((id) => id !== mainId) });
  } catch (err) {
    redirect(withParam(back, "error", friendlyError(err)));
  }
  redirect(withParam(withParam(back, "linked", String(linked)), "linkedTo", mainId));
}

/** Adds other ways of asking a question from its row in the bank, one per line. */
export async function addWordingsAction(questionId: string, back: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const safe = safeBank(back);
  let added = 0;
  try {
    const texts = lines(form.get("wordings"));
    if (!texts.length) throw new Error("Type at least one other wording.");
    added = addWordings(ctx.database.db, questionId, texts);
  } catch (err) {
    redirect(withParam(safe, "error", friendlyError(err)));
  }
  redirect(withParam(withParam(safe, "wordingsAdded", String(added)), "wordingsOpen", questionId));
}

/** Unlinks, deletes or promotes one linked wording, then returns to the bank with that question's wordings open. */
export async function wordingAction(kind: "unlink" | "delete" | "main", wordingId: string, questionId: string, back: string): Promise<void> {
  const ctx = await requireUnlocked();
  const safe = safeBank(back);
  try {
    if (kind === "unlink") unlinkWording(ctx.database.db, wordingId);
    else if (kind === "delete") deleteWording(ctx.database.db, wordingId);
    else makeWordingMain(ctx.database.db, wordingId);
  } catch (err) {
    redirect(withParam(safe, "error", friendlyError(err)));
  }
  redirect(withParam(withParam(safe, "wording", kind), "wordingsOpen", questionId));
}
