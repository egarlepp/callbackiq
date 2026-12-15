import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { answerLibrary, encryptedFiles, facts, questions, roles, sourceDocuments } from "@/lib/db/schema";
import { PREP_TEMPLATE } from "@/lib/jobs/prep";
import { addImportedFacts } from "@/lib/services/fact-import";
import { roundPrep } from "@/lib/services/job-prep";
import { addRound, createJob, getJob, jobDownload } from "@/lib/services/jobs";
import {
  addCv,
  deleteProfileImport,
  importDownload,
  listCvOptions,
  renameCv,
  replaceCv,
  sameCv,
  setJobCv,
} from "@/lib/services/profile-imports";
import { profileImports } from "@/lib/services/user-profile";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic people, companies and CVs only.
const CV_V1 = "Jordan Avery\nDirector of Solutions Engineering at Halcyon Freight, 2021-2026.\nGrew the team from 4 to 14.";
const CV_V2 = `${CV_V1}\nCut onboarding time by 30%.`;

const file = (text: string, fileName = "jordan-avery-cv.md") => ({ fileName, original: Buffer.from(text, "utf8"), text });

describe("profile imports: delete, replace and job CVs", () => {
  let runtime: AppRuntime;
  let cleanup: () => void;
  let ctx: UnlockedContext;

  beforeEach(async () => {
    let dir: string;
    ({ dir, cleanup } = makeTempDir());
    runtime = new AppRuntime(loadConfig({ CALLBACKIQ_DATA_DIR: dir }));
    await runtime.setup(PASSPHRASE, FAST_KDF);
    ctx = runtime.require();
  });
  afterEach(() => {
    runtime.lock();
    cleanup();
  });

  /** A CV with one verified and one unverified fact, and a library answer citing the verified one. */
  async function cvWithFacts(text = CV_V1) {
    const { db } = ctx.database;
    const docId = await addCv(ctx, file(text));
    addImportedFacts(db, docId, [
      { type: "role", text: "Director of Solutions Engineering at Halcyon Freight, 2021-2026", sourceQuote: null },
      { type: "achievement", text: "Grew the team from 4 to 14", sourceQuote: null },
    ]);
    const [kept, loose] = db.select().from(facts).where(eq(facts.sourceDocId, docId)).all();
    db.update(facts).set({ verified: true }).where(eq(facts.id, kept!.id)).run();
    const questionId = db.insert(questions).values({ text: "Tell me about your team.", category: "behavioral" }).returning({ id: questions.id }).get().id;
    const answerId = db
      .insert(answerLibrary)
      .values({ questionId, methodology: "classic", answer: [{ text: "I grew it.", factIds: [kept!.id, loose!.id], gap: null, framing: false }], status: "verified", origin: "manual" })
      .returning({ id: answerLibrary.id })
      .get().id;
    return { docId, verifiedId: kept!.id, unverifiedId: loose!.id, answerId };
  }

  it("names CVs, lists them with their facts and jobs, and refuses the same file twice", async () => {
    const { db } = ctx.database;
    const { docId } = await cvWithFacts();
    expect(listCvOptions(db).map((c) => c.title)).toEqual(["jordan-avery-cv"]);
    renameCv(db, docId, "  CV for SE leader roles ");
    const roleId = await createJob(ctx, { company: "Larkspur Data", role: "Director of SE", stage: "applied" });
    setJobCv(db, roleId, docId);

    const [row] = profileImports(db);
    expect(row).toMatchObject({ kind: "cv", title: "CV for SE leader roles", facts: 2, verifiedFacts: 1, fileName: "jordan-avery-cv.md" });
    expect(row!.jobs).toEqual([{ id: roleId, title: "Director of SE", company: "Larkspur Data" }]);

    expect(sameCv(db, Buffer.from(CV_V1))).toMatchObject({ id: docId });
    await expect(addCv(ctx, file(CV_V1, "renamed.md"))).rejects.toMatchObject({ code: "SAME_FILE" });
    const second = await addCv(ctx, { ...file(CV_V2, "other.md"), title: "CV for enterprise roles" });
    expect(listCvOptions(db).map((c) => c.id).sort()).toEqual([docId, second].sort());
    expect(() => renameCv(db, docId, "   ")).toThrow();
  });

  it("deletes an import, keeping verified facts and flagging answers that cited the deleted ones", async () => {
    const { db } = ctx.database;
    const { docId, verifiedId, unverifiedId, answerId } = await cvWithFacts();
    const fileId = db.select().from(sourceDocuments).where(eq(sourceDocuments.id, docId)).get()!.fileId!;
    const roleId = await createJob(ctx, { company: "Larkspur Data", role: "Director of SE", stage: "applied" });
    setJobCv(db, roleId, docId);

    const r = await deleteProfileImport(ctx, docId, "drop_unverified");
    expect(r).toEqual({ deletedFacts: 1, keptFacts: 1 });
    expect(db.select().from(facts).all().map((f) => f.id)).toEqual([verifiedId]);
    expect(db.select().from(facts).where(eq(facts.id, verifiedId)).get()).toMatchObject({ verified: true, sourceDocId: null });
    expect(db.select().from(facts).where(eq(facts.id, unverifiedId)).get()).toBeUndefined();
    expect(db.select().from(answerLibrary).where(eq(answerLibrary.id, answerId)).get()!.stale).toBe(true);
    expect(db.select().from(sourceDocuments).all()).toEqual([]);
    expect(db.select().from(encryptedFiles).where(eq(encryptedFiles.id, fileId)).get()).toBeUndefined();
    await expect(ctx.files.read(fileId)).rejects.toThrow();
    expect(getJob(db, roleId)!.cv).toBeNull();
  });

  it("keeps or deletes every fact when asked", async () => {
    const { db } = ctx.database;
    const a = await cvWithFacts();
    expect(await deleteProfileImport(ctx, a.docId, "keep_all")).toEqual({ deletedFacts: 0, keptFacts: 2 });
    expect(db.select().from(facts).all()).toHaveLength(2);

    const b = await addCv(ctx, file(CV_V2, "second.md"));
    addImportedFacts(db, b, [{ type: "achievement", text: "Cut onboarding time by 30%", sourceQuote: null }]);
    expect(await deleteProfileImport(ctx, b, "drop_all")).toEqual({ deletedFacts: 1, keptFacts: 0 });
    expect(db.select().from(facts).all()).toHaveLength(2);
  });

  it("only deletes Profile imports", async () => {
    const { db } = ctx.database;
    const transcript = db.insert(sourceDocuments).values({ kind: "transcript", format: "text", title: "Screen", parsedText: "Q?" }).returning({ id: sourceDocuments.id }).get().id;
    await expect(deleteProfileImport(ctx, transcript, "keep_all")).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(importDownload(db, transcript)).toBeNull();
    await expect(deleteProfileImport(ctx, (await cvWithFacts()).docId, "wipe" as never)).rejects.toThrow();
  });

  it("replaces a CV: same name, jobs move over, old file gone, facts handled as chosen", async () => {
    const { db } = ctx.database;
    const { docId, verifiedId } = await cvWithFacts();
    renameCv(db, docId, "CV for SE leader roles");
    const oldFileId = db.select().from(sourceDocuments).where(eq(sourceDocuments.id, docId)).get()!.fileId!;
    const roleA = await createJob(ctx, { company: "Larkspur Data", role: "Director of SE", stage: "applied" });
    const roleB = await createJob(ctx, { company: "Quillon Labs", role: "VP Solutions", stage: "applied" });
    setJobCv(db, roleA, docId);
    setJobCv(db, roleB, docId);

    await expect(replaceCv(ctx, docId, file(CV_V1, "again.md"), "drop_unverified")).rejects.toMatchObject({ code: "SAME_FILE" });
    const r = await replaceCv(ctx, docId, file(CV_V2, "jordan-avery-cv-2027.docx.md"), "drop_unverified");
    expect(r).toMatchObject({ deletedFacts: 1, keptFacts: 1, movedJobs: 2 });

    const docs = db.select().from(sourceDocuments).all();
    expect(docs).toHaveLength(1);
    expect(docs[0]).toMatchObject({ id: r.newDocId, kind: "cv", title: "CV for SE leader roles", status: "pending", parsedText: CV_V2 });
    expect(getJob(db, roleA)!.cv).toMatchObject({ docId: r.newDocId, title: "CV for SE leader roles" });
    expect(getJob(db, roleB)!.cv?.docId).toBe(r.newDocId);
    expect(db.select().from(facts).all().map((f) => f.id)).toEqual([verifiedId]);
    await expect(ctx.files.read(oldFileId)).rejects.toThrow();
    expect((await ctx.files.read(docs[0]!.fileId!)).toString("utf8")).toBe(CV_V2);
  });

  it("picks a job's CV: only CVs, downloadable from the job, and the prep step ticks itself", async () => {
    const { db } = ctx.database;
    const cv = await addCv(ctx, file(CV_V1));
    const roleId = await createJob(ctx, { company: "Larkspur Data", role: "Director of SE", stage: "screen" });
    const roundId = addRound(db, roleId, { name: "Panel", date: "2026-12-20", time: null, interviewers: [], notes: null });

    expect(PREP_TEMPLATE.map((s) => s.key)).toContain("cv");
    const step = () => roundPrep(db, roundId, "2026-12-14").find((s) => s.id === "cv")!;
    expect(step()).toMatchObject({ done: false, autoDone: false, dueDate: "2026-12-13", overdue: false, dueNow: true });

    setJobCv(db, roleId, cv);
    expect(step()).toMatchObject({ done: true, autoDone: true });
    const fileId = getJob(db, roleId)!.cv!.fileId!;
    expect(jobDownload(db, roleId, fileId)).toMatchObject({ fileId, name: "jordan-avery-cv.md" });
    expect(importDownload(db, cv)).toMatchObject({ fileId });

    // Another job can't download it, and a transcript can't be picked as a CV.
    const other = await createJob(ctx, { company: "Quillon Labs", role: "VP Solutions", stage: "applied" });
    expect(jobDownload(db, other, fileId)).toBeNull();
    const transcript = db.insert(sourceDocuments).values({ kind: "transcript", format: "text", title: "Screen", parsedText: "Q?" }).returning({ id: sourceDocuments.id }).get().id;
    expect(() => setJobCv(db, roleId, transcript)).toThrow(/no longer there/);
    expect(() => setJobCv(db, "no-such-job", cv)).toThrow();

    setJobCv(db, roleId, null);
    expect(db.select({ cv: roles.cvDocId }).from(roles).where(eq(roles.id, roleId)).get()!.cv).toBeNull();
    expect(step().done).toBe(false);
  });
});
