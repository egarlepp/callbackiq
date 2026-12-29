"use server";

import { startBackgroundRun } from "@/lib/app/background-runs";
import { documentLabel } from "@/lib/app/run-labels";
import { redirect } from "@/lib/app/fresh-redirect";
import { z } from "zod";
import { claudeClient, friendlyError, requireUnlocked } from "@/lib/app/server";
import { outcomeMessage } from "@/lib/app/phase3-errors";
import type { AppDatabase } from "@/lib/db/client";
import { ANSWER_PARTS, PROPOSAL_KINDS, QUESTION_CATEGORIES, type ProposalKind } from "@/lib/db/schema";
import { extractDocumentText } from "@/lib/ingest/parse";
import { confirmSentence, dropSentence, fillGapWithFact, fillGapWithNewFact, ownFact, type GapTarget } from "@/lib/services/best-answer-gaps";
import { acceptProposal, discardProposal, improveRunKey, runProposal } from "@/lib/services/best-answer-proposals";
import {
  answersDocumentSchema,
  deleteLibraryAnswer,
  DRILL_RATINGS,
  rateDrill,
  linkImportedAnswers,
  runAnswerImport,
  saveAnswerImport,
  saveAttemptToLibrary,
  storeAnswersDocument,
  storePlaybookDocument,
  unverifyLibraryAnswer,
  updateLibraryAnswer,
  verifyLibraryAnswer,
  type AnswerImportResult,
  type EditedSentence,
  type ImportDecision,
} from "@/lib/services/library";
import { addFact } from "@/lib/services/profile";
import { IMPORT_EXTENSIONS, MAX_UPLOAD_BYTES } from "@/lib/services/sources";

const str = (form: FormData, key: string): string => {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
};
const withError = (path: string, err: unknown) => `${path}${path.includes("?") ? "&" : "?"}error=${encodeURIComponent(friendlyError(err))}`;

/**
 * Where an answer action returns when it was run from a panel under a
 * question (a job's questions table) instead of the answer's own page. Only a
 * path inside the app is accepted.
 */
const backFrom = (form: FormData | undefined): string | null => {
  const back = form ? str(form, "back") : "";
  return /^\/(?![/\\])/.test(back) ? back : null;
};

/** Adds query parameters to a path, before its #hash. */
const withParams = (path: string, params: Record<string, string>): string => {
  const hashAt = path.indexOf("#");
  const base = hashAt === -1 ? path : path.slice(0, hashAt);
  const hash = hashAt === -1 ? "" : path.slice(hashAt);
  const url = new URL(base, "http://local");
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return `${url.pathname}${url.search}${hash}`;
};

export async function saveAttemptToLibraryAction(attemptId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  let entryId: string;
  try {
    entryId = saveAttemptToLibrary(ctx.database.db, attemptId, { replace: form.get("replace") === "on" });
  } catch (err) {
    redirect(withError(`/practice/attempts/${attemptId}`, err));
  }
  redirect(`/library/${entryId}?saved=1`);
}

export async function updateLibraryAnswerAction(entryId: string, rows: number, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const sentences: EditedSentence[] = [];
  for (let i = 0; i < Math.min(rows, 80); i += 1) {
    const part = z.enum(ANSWER_PARTS).safeParse(str(form, `s${i}_part`));
    sentences.push({
      text: str(form, `s${i}_text`),
      factIds: form.getAll(`s${i}_facts`).filter((v): v is string => typeof v === "string" && v.length > 0),
      gap: str(form, `s${i}_gap`).trim() || null,
      framing: form.get(`s${i}_framing`) === "on",
      part: part.success ? part.data : null,
    });
  }
  const back = backFrom(form);
  let gaps = 0;
  try {
    ({ gaps } = updateLibraryAnswer(ctx.database.db, entryId, sentences));
  } catch (err) {
    redirect(back ? withParams(back, { bestEdit: entryId, bestError: friendlyError(err) }) : withError(`/library/${entryId}?edit=1`, err));
  }
  redirect(back ? withParams(back, { bestDone: `updated-${gaps}` }) : `/library/${entryId}?updated=${gaps}`);
}

export async function verifyLibraryAnswerAction(entryId: string, form?: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const back = backFrom(form);
  try {
    verifyLibraryAnswer(ctx.database.db, entryId);
  } catch (err) {
    redirect(back ? withParams(back, { bestError: friendlyError(err) }) : withError(`/library/${entryId}`, err));
  }
  redirect(back ? withParams(back, { bestDone: "verified" }) : `/library/${entryId}?verified=1`);
}

export async function unverifyLibraryAnswerAction(entryId: string, form?: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const back = backFrom(form);
  try {
    unverifyLibraryAnswer(ctx.database.db, entryId);
  } catch (err) {
    redirect(back ? withParams(back, { bestError: friendlyError(err) }) : withError(`/library/${entryId}`, err));
  }
  redirect(back ? withParams(back, { bestDone: "unverified" }) : `/library/${entryId}`);
}

export async function deleteLibraryAnswerAction(entryId: string, methodology: string, form?: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const back = backFrom(form);
  deleteLibraryAnswer(ctx.database.db, entryId);
  redirect(back ? withParams(back, { bestDone: "deleted" }) : `/library?method=${methodology === "demo" ? "demo" : "classic"}&deleted=1`);
}

export async function rateDrillAction(entryId: string, query: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const rating = z.enum(DRILL_RATINGS).safeParse(str(form, "rating"));
  if (rating.success) {
    try {
      rateDrill(ctx.database.db, entryId, rating.data);
    } catch (err) {
      redirect(withError(`/library/drill?${query}`, err));
    }
  }
  redirect(`/library/drill?${query}`);
}

// ── Seeding from a document ─────────────────────────────────────────────────

export interface AnswersFormState {
  error?: string;
}

export async function storeAnswersDocumentAction(_prev: AnswersFormState, form: FormData): Promise<AnswersFormState> {
  const ctx = await requireUnlocked();
  let text = str(form, "text");
  let fileName: string | null = null;
  let original: Buffer | undefined;
  const file = form.get("file");
  if (file instanceof File && file.size > 0) {
    if (file.size > MAX_UPLOAD_BYTES) return { error: "That file is over 20 MB." };
    if (/\.html?$/i.test(file.name)) {
      // An interview playbook page: read on this computer, straight to review.
      let playbookId: string;
      try {
        playbookId = await storePlaybookDocument(ctx, { title: str(form, "title"), fileName: file.name }, Buffer.from(await file.arrayBuffer()));
      } catch (err) {
        return { error: friendlyError(err) };
      }
      redirect(`/library/import/${playbookId}`);
    }
    if (!IMPORT_EXTENSIONS.some((ext) => file.name.toLowerCase().endsWith(ext))) {
      return { error: "Upload a .txt, .md, .docx, .pdf or playbook .html file, or paste the text." };
    }
    fileName = file.name;
    original = Buffer.from(await file.arrayBuffer());
    try {
      text = (await extractDocumentText(original, file.name)).text;
    } catch (err) {
      return { error: friendlyError(err) };
    }
  }
  const parsed = answersDocumentSchema.safeParse({ title: str(form, "title") || fileName?.replace(/\.[^.]+$/, "") || "", text, fileName });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Some fields are not valid." };
  let docId: string;
  try {
    docId = await storeAnswersDocument(ctx, parsed.data, original);
  } catch (err) {
    return { error: friendlyError(err) };
  }
  redirect(`/library/import/${docId}`);
}

export async function runAnswerImportAction(docId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const client = await claudeClient();
  const href = `/library/import/${docId}`;
  if (!client) redirect(`${href}?error=${encodeURIComponent(outcomeMessage("NO_API_KEY"))}`);
  const methodology = str(form, "methodology") === "demo" ? "demo" : "classic";
  startBackgroundRun(
    ctx,
    { feature: "extract-answers", key: `extract-answers:${docId}`, label: `Answer import: ${documentLabel(ctx.database.db, docId)}`, href },
    async () => {
      const outcome = await runAnswerImport(ctx, client, docId, methodology);
      return outcome.ok
        ? { message: "The answers are ready to review." }
        : { failed: true, message: outcomeMessage(outcome.code), href: `${href}?error=${encodeURIComponent(outcomeMessage(outcome.code))}` };
    },
  );
  redirect(href);
}

export async function saveAnswerImportAction(docId: string, count: number, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const decisions: ImportDecision[] = [];
  for (let i = 0; i < Math.min(count, 200); i += 1) {
    const category = z.enum(QUESTION_CATEGORIES).safeParse(str(form, `a${i}_category`));
    const target = str(form, `a${i}_target`);
    decisions.push({
      index: i,
      include: form.get("skip_answers") !== "on" && form.get(`a${i}_include`) === "on",
      target: target === "new" ? "new" : target.startsWith("similar:") ? "similar" : "matched",
      similarId: target.startsWith("similar:") ? target.slice("similar:".length) : null,
      category: category.success ? category.data : "behavioral",
      replace: form.get(`a${i}_replace`) === "on",
    });
  }
  let result: AnswerImportResult;
  const playbook = form.get("playbook") === "1";
  try {
    // Per-item picks from the review screen; each list holds the positions ticked.
    const n = (key: string) => Math.min(Number(str(form, key)) || 0, 500);
    const ticked = (prefix: string, count: number) => Array.from({ length: count }, (_, i) => i).filter((i) => form.get(`${prefix}_${i}`) === "on");
    result = saveAnswerImport(ctx.database.db, docId, decisions, {
      proof: ticked("proof", n("proof_count")),
      upgrades: ticked("upgrade", n("upgrade_count")),
      lessons: Array.from({ length: n("lesson_count") }, (_, i) => {
        const v = form.get(`lesson_${i}`);
        return v === "add" || v === "replace" ? v : "skip";
      }),
    });
  } catch (err) {
    redirect(withError(`/library/import/${docId}`, err));
  }
  if (playbook) {
    const q = new URLSearchParams({
      saved: String(result.saved),
      skipped: String(result.skipped),
      facts: String(result.facts),
      lessons: String(result.lessons),
      upgrades: String(result.upgrades),
    });
    redirect(`/library/import/${docId}?${q.toString()}`);
  }
  redirect(`/library?imported=${result.saved}&skipped=${result.skipped}`);
}

export async function linkImportedAnswersAction(docId: string): Promise<void> {
  const ctx = await requireUnlocked();
  const client = await claudeClient();
  const href = `/library/import/${docId}`;
  if (!client) redirect(`${href}?error=${encodeURIComponent(outcomeMessage("NO_API_KEY"))}`);
  startBackgroundRun(
    ctx,
    { feature: "link-facts", key: `link-facts:${docId}`, label: `Fact linking: ${documentLabel(ctx.database.db, docId)}`, href },
    async () => {
      const outcome = await linkImportedAnswers(ctx, client, docId);
      const q = new URLSearchParams({ linkedAnswers: String(outcome.answers), linkedSentences: String(outcome.sentences) });
      if (!outcome.ok) q.set("error", outcomeMessage(outcome.code));
      return {
        failed: !outcome.ok,
        message: outcome.ok ? `${outcome.answers} ${outcome.answers === 1 ? "answer" : "answers"} linked to your facts.` : outcomeMessage(outcome.code),
        href: `${href}?${q.toString()}`,
      };
    },
  );
  redirect(href);
}

// ── What's missing, and the AI's version ────────────────────────────────────

const gapTarget = (entryId: string, index: number, form: FormData): GapTarget => ({ entryId, index, sentence: str(form, "sentence") });

async function fixGap(entryId: string, fix: (db: AppDatabase) => number, done: "fact" | "dropped"): Promise<never> {
  const ctx = await requireUnlocked();
  let gaps = 0;
  try {
    gaps = fix(ctx.database.db);
  } catch (err) {
    redirect(withError(`/library/${entryId}`, err));
  }
  redirect(`/library/${entryId}?fixed=${done}&left=${gaps}`);
}

/** Saves the sentence itself, as the user left it in the box, as a verified fact that proves it. */
export async function confirmSentenceAction(entryId: string, index: number, form: FormData): Promise<void> {
  await fixGap(entryId, (db) => confirmSentence(db, gapTarget(entryId, index, form), str(form, "reworded")), "fact");
}

/** Saves other proof the user typed as a verified fact and cites it for one sentence. */
export async function fillGapWithNewFactAction(entryId: string, index: number, form: FormData): Promise<void> {
  await fixGap(entryId, (db) => fillGapWithNewFact(db, gapTarget(entryId, index, form), str(form, "fact"), str(form, "reworded")), "fact");
}

/** Cites a fact already on the profile for one sentence, verifying it when it wasn't yet. */
export async function fillGapWithFactAction(entryId: string, index: number, factId: string, form: FormData): Promise<void> {
  await fixGap(entryId, (db) => fillGapWithFact(db, gapTarget(entryId, index, form), factId, str(form, "reworded")), "fact");
}

export async function dropSentenceAction(entryId: string, index: number, form: FormData): Promise<void> {
  await fixGap(entryId, (db) => dropSentence(db, gapTarget(entryId, index, form)), "dropped");
}

/** Adds a fact typed in the answer editor, which stays open. Cited once the answer is saved. */
export async function addOwnFactAction(text: string): Promise<{ fact: { id: string; type: string; text: string } } | { error: string }> {
  const ctx = await requireUnlocked();
  try {
    const fact = ownFact(z.string().parse(text).trim());
    return { fact: { ...fact, id: addFact(ctx.database.db, fact) } };
  } catch (err) {
    return { error: friendlyError(err) };
  }
}

/** Starts the AI on a best answer. Its version waits on the answer's page to be compared; nothing is replaced. */
export async function improveAnswerAction(entryId: string, kind: ProposalKind): Promise<void> {
  const ctx = await requireUnlocked();
  const href = `/library/${entryId}`;
  const what = z.enum(PROPOSAL_KINDS).parse(kind);
  const client = await claudeClient();
  if (!client) redirect(withError(href, "NO_API_KEY"));
  const { db } = ctx.database;
  startBackgroundRun(
    ctx,
    {
      feature: what === "clean" ? "clean-best-answer" : "write-best-answer",
      key: improveRunKey(entryId),
      label: what === "clean" ? "Clean up my answer" : "Write the best answer",
      href,
    },
    async () => {
      const gaps = await runProposal(db, client, entryId, what);
      return { message: `The AI version is ready to compare${gaps ? `, with ${gaps} still missing` : ""}.`, href: `${href}?compare=1` };
    },
  );
  redirect(href);
}

export async function acceptProposalAction(entryId: string): Promise<void> {
  const ctx = await requireUnlocked();
  let gaps = 0;
  try {
    gaps = acceptProposal(ctx.database.db, entryId);
  } catch (err) {
    redirect(withError(`/library/${entryId}`, err));
  }
  redirect(`/library/${entryId}?replaced=1&left=${gaps}`);
}

export async function discardProposalAction(entryId: string): Promise<void> {
  const ctx = await requireUnlocked();
  discardProposal(ctx.database.db, entryId);
  redirect(`/library/${entryId}?kept=1`);
}
