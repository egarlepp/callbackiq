import { existsSync } from "node:fs";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import {
  answerLibrary,
  attempts,
  encryptedFiles,
  facts,
  interviewers,
  interviewRounds,
  practiceSessions,
  questions,
  questionSources,
  sourceDocuments,
} from "@/lib/db/schema";
import { createJob, getJob } from "@/lib/services/jobs";
import {
  deletePreview,
  deleteSource,
  relinkSource,
  SourceLinkError,
} from "@/lib/services/source-delete";
import { importSource } from "@/lib/services/sources";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: no real companies, people or interviews.
const TRANSCRIPT = `Ana: Tell me about a launch you led.
Me: At Ostrava Labs I led the billing migration for forty customers.
Ana: What would you do differently?
Me: I would bring finance in earlier.`;

describe("unlinking, moving and deleting an import", () => {
  let cleanup: () => void;
  let dir: string;
  let runtime: AppRuntime;
  let ctx: UnlockedContext;

  beforeEach(async () => {
    ({ dir, cleanup } = makeTempDir());
    runtime = new AppRuntime(loadConfig({ CALLBACKIQ_DATA_DIR: dir }));
    await runtime.setup(PASSPHRASE, FAST_KDF);
    ctx = runtime.require();
  });
  afterEach(() => {
    runtime.lock();
    cleanup();
  });

  async function job(company: string) {
    const roleId = await createJob(ctx, {
      company,
      role: "Director",
      round: {
        name: "Panel",
        date: "2026-12-04",
        time: "14:00",
        interviewers: [{ name: "Ana Ruiz", role: "Recruiter" }],
        notes: "Bring the deck",
      },
    });
    return { roleId, roundId: getJob(ctx.database.db, roleId)!.rounds[0]!.id };
  }

  /** An import that was reviewed: three questions, with interview answers, plus things seeded from it. */
  async function reviewedImport() {
    const { db } = ctx.database;
    const { roleId, roundId } = await job("Larkspur Data");
    const docId = await importSource(ctx, {
      title: "Panel transcript",
      kind: "transcript",
      text: TRANSCRIPT,
      fileName: null,
      interviewDate: null,
      consentConfirmed: true,
      roleId,
      roundId,
    });
    const doc = db
      .select()
      .from(sourceDocuments)
      .where(eq(sourceDocuments.id, docId))
      .get()!;
    const ana = db
      .select({ id: interviewers.id })
      .from(interviewers)
      .where(eq(interviewers.name, "Ana Ruiz"))
      .get()!;
    const q = (text: string) =>
      db
        .insert(questions)
        .values({ text, category: "behavioral" })
        .returning({ id: questions.id })
        .get().id;
    const only = q("Tell me about a launch you led.");
    const practiced = q("What would you do differently?");
    const elsewhere = q("Why this role?");
    for (const questionId of [only, practiced, elsewhere]) {
      db.insert(questionSources)
        .values({
          questionId,
          sourceDocId: docId,
          roleId,
          roundId,
          companyId: doc.companyId,
          interviewerId: ana.id,
        })
        .run();
    }
    db.insert(questionSources)
      .values({ questionId: elsewhere, sourceDocId: null })
      .run();
    const session = db
      .insert(practiceSessions)
      .values({ mode: "import", roleId, filters: { sourceDocId: docId } })
      .returning({ id: practiceSessions.id })
      .get().id;
    for (const questionId of [only, practiced]) {
      db.insert(attempts)
        .values({
          questionId,
          sessionId: session,
          attemptNo: 1,
          transcript: "As said.",
          transcriptSource: "imported",
        })
        .run();
    }
    const practice = db
      .insert(practiceSessions)
      .values({ mode: "practice" })
      .returning({ id: practiceSessions.id })
      .get().id;
    db.insert(attempts)
      .values({
        questionId: practiced,
        sessionId: practice,
        attemptNo: 2,
        transcript: "Practice run.",
        transcriptSource: "typed",
      })
      .run();
    db.insert(answerLibrary)
      .values({
        questionId: only,
        answer: [],
        origin: "imported",
        sourceDocId: docId,
      })
      .run();
    db.insert(facts)
      .values({
        type: "achievement",
        text: "Led the billing migration",
        sourceDocId: docId,
      })
      .run();
    db.insert(facts)
      .values({
        type: "achievement",
        text: "Cut failed invoices by half",
        sourceDocId: docId,
        verified: true,
      })
      .run();
    return {
      docId,
      roleId,
      roundId,
      fileId: doc.fileId!,
      only,
      practiced,
      elsewhere,
    };
  }

  const questionIds = () =>
    ctx.database.db
      .select({ id: questions.id })
      .from(questions)
      .all()
      .map((r) => r.id);

  it("previews what deleting everything would take, and what it keeps", async () => {
    const { docId } = await reviewedImport();
    expect(deletePreview(ctx.database.db, docId)).toEqual({
      questions: 1,
      keptQuestions: 2,
      interviewAnswers: 2,
      libraryAnswers: 1,
      lessons: 0,
      unverifiedFacts: 1,
      jobsUsingIt: 0,
    });
  });

  it("deletes the import only: its file goes, everything from it stays", async () => {
    const { db } = ctx.database;
    const { docId, roundId, fileId, only } = await reviewedImport();
    expect(existsSync(ctx.files.pathFor(fileId))).toBe(true);
    const where = await deleteSource(ctx, docId, "import");
    expect(where.roundId).toBe(roundId);
    expect(
      db
        .select()
        .from(sourceDocuments)
        .where(eq(sourceDocuments.id, docId))
        .get(),
    ).toBeUndefined();
    expect(
      db
        .select()
        .from(encryptedFiles)
        .where(eq(encryptedFiles.id, fileId))
        .get(),
    ).toBeUndefined();
    expect(existsSync(ctx.files.pathFor(fileId))).toBe(false);
    expect(questionIds()).toHaveLength(3);
    expect(db.select().from(attempts).all()).toHaveLength(3);
    const source = db
      .select()
      .from(questionSources)
      .where(eq(questionSources.questionId, only))
      .get()!;
    expect(source.sourceDocId).toBeNull();
    expect(source.roundId).toBe(roundId);
  });

  it("deletes it and what came only from it, never practice answers, verified facts or the interview", async () => {
    const { db } = ctx.database;
    const { docId, roundId, only, practiced, elsewhere } =
      await reviewedImport();
    await deleteSource(ctx, docId, "everything");
    expect(questionIds().sort()).toEqual([practiced, elsewhere].sort());
    expect(
      db.select({ source: attempts.transcriptSource }).from(attempts).all(),
    ).toEqual([{ source: "typed" }]);
    expect(
      db
        .select()
        .from(practiceSessions)
        .all()
        .map((s) => s.mode),
    ).toEqual(["practice"]);
    expect(db.select().from(answerLibrary).all()).toHaveLength(0);
    expect(db.select({ text: facts.text }).from(facts).all()).toEqual([
      { text: "Cut failed invoices by half" },
    ]);
    // The kept questions lose this import's links, but keep their other sources.
    expect(
      db
        .select()
        .from(questionSources)
        .where(eq(questionSources.questionId, elsewhere))
        .all(),
    ).toHaveLength(1);
    expect(
      db
        .select()
        .from(questionSources)
        .where(eq(questionSources.questionId, practiced))
        .all(),
    ).toHaveLength(0);
    expect(questionIds()).not.toContain(only);
    expect(
      db
        .select({ notes: interviewRounds.notes })
        .from(interviewRounds)
        .where(eq(interviewRounds.id, roundId))
        .get()?.notes,
    ).toBe("Bring the deck");
  });

  it("moves the import and its questions to another job, and unlinks it", async () => {
    const { db } = ctx.database;
    const { docId, roundId: oldRound, only } = await reviewedImport();
    const other = await job("Brightwater Systems");
    expect(() =>
      relinkSource(db, docId, { roleId: other.roleId, roundId: oldRound }),
    ).toThrow(SourceLinkError);

    relinkSource(db, docId, other);
    const moved = db
      .select()
      .from(sourceDocuments)
      .where(eq(sourceDocuments.id, docId))
      .get()!;
    expect([moved.roleId, moved.roundId]).toEqual([
      other.roleId,
      other.roundId,
    ]);
    const source = db
      .select()
      .from(questionSources)
      .where(eq(questionSources.questionId, only))
      .get()!;
    expect([source.roleId, source.roundId, source.companyId]).toEqual([
      other.roleId,
      other.roundId,
      moved.companyId,
    ]);
    // A new company: the old company's interviewer no longer fits.
    expect(source.interviewerId).toBeNull();
    const session = db
      .select()
      .from(practiceSessions)
      .where(eq(practiceSessions.mode, "import"))
      .get()!;
    expect(session.roleId).toBe(other.roleId);

    relinkSource(db, docId, null);
    const loose = db
      .select()
      .from(sourceDocuments)
      .where(eq(sourceDocuments.id, docId))
      .get()!;
    expect([loose.roleId, loose.roundId, loose.companyId]).toEqual([
      null,
      null,
      null,
    ]);
    expect(questionIds()).toHaveLength(3);
  });
});
