import { eq } from "drizzle-orm";
import type { ClaudeClient } from "../ai/client";
import { cleanBestAnswer, writeBestAnswer } from "../ai/improve-answer";
import { enforceStoredAnswer } from "../ai/suggest-answer";
import type { AppDatabase } from "../db/client";
import { answerLibrary, companies, facts, libraryProposals, questions, roles, type CitedSentence, type ProposalKind } from "../db/schema";
import { answersOf, latestJobOf, MAX_OWN_ANSWER_CHARS, ownAnswerFor, questionAnswers, type MyAnswerKind } from "./bank-answers";
import { jobBriefText } from "./job-prep";
import { LibraryError, listVerifiedFacts, saveAiAnswerAsDraft, verifiedFactIds } from "./library";

/*
 * "Clean up my answer" and "Write the best answer" on a best answer. The AI's
 * version is kept beside the answer until the user picks one; nothing is
 * replaced before that.
 */

/** One AI run at a time per best answer, whichever button started it. */
export const improveRunKey = (entryId: string) => `improve-answer:${entryId}`;

/** Runs the AI on a best answer and keeps its version for comparing, in place of an earlier one. Returns the gaps in it. */
export async function runProposal(db: AppDatabase, client: ClaudeClient, entryId: string, kind: ProposalKind): Promise<number> {
  const row = db
    .select({ entry: answerLibrary, question: questions.text, category: questions.category })
    .from(answerLibrary)
    .innerJoin(questions, eq(answerLibrary.questionId, questions.id))
    .where(eq(answerLibrary.id, entryId))
    .get();
  if (!row) throw new LibraryError("ENTRY_NOT_FOUND");
  const { entry, question, category } = row;
  const factList = listVerifiedFacts(db);
  if (!factList.length) throw new LibraryError("NO_FACTS");
  const { methodology } = entry;
  const own = kind === "best" ? ownAnswerFor(answersOf(questionAnswers(db), entry.questionId).mine) : null;
  const roleId = kind === "best" ? latestJobOf(db, entry.questionId) : null;
  const result =
    kind === "clean"
      ? await cleanBestAnswer(client, { methodology, question, answer: entry.answer, facts: factList })
      : await writeBestAnswer(client, {
          methodology,
          category,
          question,
          answer: own?.text.slice(0, MAX_OWN_ANSWER_CHARS) ?? "",
          fixes: [],
          facts: factList,
          jobBrief: roleId ? jobBriefText(db, roleId) : null,
        });
  if (!result.sentences.length) throw new LibraryError("EMPTY_ANSWER");
  const values = {
    kind,
    sentences: result.sentences,
    factCount: factList.length,
    basedOnAttemptId: own?.attemptId ?? null,
    roleId,
    model: result.model,
    createdAt: new Date(),
  };
  db.insert(libraryProposals).values({ entryId, ...values }).onConflictDoUpdate({ target: libraryProposals.entryId, set: values }).run();
  return result.sentences.filter((s) => s.gap).length;
}

/** Where a line of the AI's version came from. "you": a fact the user typed in the hour before the run. */
export type ProposalSource = "fact" | "you" | "link" | "gap";

export interface ProposalView {
  kind: ProposalKind;
  createdAt: Date;
  lines: { text: string; source: ProposalSource; from: string }[];
  gaps: number;
  read: { facts: number; own: MyAnswerKind | null; job: string | null };
}

const RECENT_MS = 60 * 60 * 1000;

function current(db: AppDatabase, entryId: string) {
  const row = db
    .select({ proposal: libraryProposals, methodology: answerLibrary.methodology, questionId: answerLibrary.questionId })
    .from(libraryProposals)
    .innerJoin(answerLibrary, eq(libraryProposals.entryId, answerLibrary.id))
    .where(eq(libraryProposals.entryId, entryId))
    .get();
  if (!row) return null;
  // Facts can change while a version waits, so it is checked again each time it is shown or used.
  const checked = enforceStoredAnswer(row.proposal.sentences, verifiedFactIds(db), row.methodology);
  return { ...row, sentences: checked.sentences, gaps: checked.gaps };
}

export function getProposal(db: AppDatabase, entryId: string): ProposalView | null {
  const found = current(db, entryId);
  if (!found) return null;
  const { proposal, sentences, gaps, questionId } = found;
  const cited = new Map(db.select().from(facts).all().map((f) => [f.id, f]));
  const since = proposal.createdAt.getTime() - RECENT_MS;
  const line = (s: CitedSentence): ProposalView["lines"][number] => {
    if (s.gap) return { text: s.text, source: "gap", from: s.gap };
    if (!s.factIds.length) return { text: s.text, source: "link", from: "" };
    const used = s.factIds.flatMap((id) => cited.get(id) ?? []);
    const typedNow = used.some((f) => !f.sourceDocId && f.createdAt.getTime() >= since);
    return { text: s.text, source: typedNow ? "you" : "fact", from: used.map((f) => f.text).join(" · ") };
  };
  const own = proposal.basedOnAttemptId
    ? answersOf(questionAnswers(db), questionId).mine.find((a) => a.attemptId === proposal.basedOnAttemptId)
    : undefined;
  const job = proposal.roleId
    ? db.select({ title: roles.title, company: companies.name }).from(roles).leftJoin(companies, eq(roles.companyId, companies.id)).where(eq(roles.id, proposal.roleId)).get()
    : undefined;
  return {
    kind: proposal.kind,
    createdAt: proposal.createdAt,
    lines: sentences.map(line),
    gaps,
    read: { facts: proposal.factCount, own: own?.kind ?? null, job: job ? [job.company, job.title].filter(Boolean).join(", ") : null },
  };
}

/** Replaces the best answer with the AI's version. It becomes a draft, even when the old one was verified. */
export function acceptProposal(db: AppDatabase, entryId: string): number {
  return db.transaction((tx) => {
    const found = current(db, entryId);
    if (!found) throw new LibraryError("NO_PROPOSAL");
    saveAiAnswerAsDraft(tx, { questionId: found.questionId, methodology: found.methodology }, found.sentences, { replace: true });
    tx.delete(libraryProposals).where(eq(libraryProposals.entryId, entryId)).run();
    return found.gaps;
  });
}

export function discardProposal(db: AppDatabase, entryId: string): void {
  db.delete(libraryProposals).where(eq(libraryProposals.entryId, entryId)).run();
}
