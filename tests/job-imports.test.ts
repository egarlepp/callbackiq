import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { questions, questionSources, sourceDocuments } from "@/lib/db/schema";
import { importStatusLabel, importTypeLabel } from "@/components/import-status";
import { createJob, getJob } from "@/lib/services/jobs";
import { importSource } from "@/lib/services/sources";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: no real companies, people or interviews.
const TRANSCRIPT = `Ana: Tell me about a launch you led.
Me: At Ostrava Labs I led the billing migration.`;

describe("a job's imports, as the job page shows them", () => {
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

  it("lists each import with its format and how many questions it put in the bank", async () => {
    const { db } = ctx.database;
    const roleId = await createJob(ctx, {
      company: "Larkspur Data",
      role: "Director",
      round: {
        name: "Panel",
        date: "2026-12-04",
        time: "14:00",
        interviewers: [{ name: "Ana Ruiz", role: "Recruiter" }],
        notes: "",
      },
    });
    const roundId = getJob(db, roleId)!.rounds[0]!.id;
    const base = {
      kind: "transcript" as const,
      text: TRANSCRIPT,
      fileName: null,
      interviewDate: null,
      consentConfirmed: true as const,
      roleId,
    };
    const withQuestions = await importSource(ctx, {
      ...base,
      title: "Panel transcript",
      roundId,
    });
    const loose = await importSource(ctx, {
      ...base,
      title: "Loose notes",
      kind: "notes",
      roundId: null,
    });

    const doc = db
      .select()
      .from(sourceDocuments)
      .where(eq(sourceDocuments.id, withQuestions))
      .get()!;
    for (const text of ["Tell me about a launch you led.", "Why this role?"]) {
      const questionId = db
        .insert(questions)
        .values({ text, category: "behavioral" })
        .returning({ id: questions.id })
        .get().id;
      db.insert(questionSources)
        .values({
          questionId,
          sourceDocId: withQuestions,
          roleId,
          roundId,
          companyId: doc.companyId,
        })
        .run();
    }

    const sources = getJob(db, roleId)!.sources;
    const byId = new Map(sources.map((s) => [s.id, s]));
    expect(byId.get(withQuestions)).toMatchObject({
      roundId,
      questions: 2,
      format: "pasted",
    });
    expect(byId.get(loose)).toMatchObject({
      roundId: null,
      questions: 0,
      kind: "notes",
    });
  });

  it("labels the status and type the way both views show them", () => {
    expect(importStatusLabel("reviewed", 6)).toBe("In the bank · 6 questions");
    expect(importStatusLabel("reviewed", 1)).toBe("In the bank · 1 question");
    expect(importStatusLabel("pending", 0)).toBe("Not extracted");
    expect(importTypeLabel("transcript", "audio")).toBe("Recording");
    expect(importTypeLabel("notes", "text")).toBe("Notes");
    expect(importTypeLabel("transcript", "text")).toBe("Transcript");
  });
});
