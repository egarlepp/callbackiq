import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { cheatSheets, companyPackItems, encryptedFiles, jobFiles, questions, questionSources, roles, sourceDocuments } from "@/lib/db/schema";
import { attachSheet, deleteAnySheet, getSheetById, moveSheetToRound, replaceSheet, undoAnySheet } from "@/lib/services/cheat-sheets";
import { addToPack, companyPack, PackError, packText, replacePackItem, type PackFetcher } from "@/lib/services/company-pack";
import { addJobFile, createJob, getJob, JobError, jobRef, replaceJobFile, setJobAddress } from "@/lib/services/jobs";
import { SourceLinkError } from "@/lib/services/source-delete";
import { replaceSource } from "@/lib/services/source-replace";
import { importSource } from "@/lib/services/sources";
import { attachJobDescription, removeJobDescription } from "@/lib/services/targeting";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Made-up companies, people and documents only.
const POSTING = "Fernbrook is hiring a platform lead to run its internal tooling team and mentor four engineers.";
const md = (q: string) => `## Questions to ask\n- ${q}\n`;

describe("replacing and deleting what is kept with a job", () => {
  let runtime: AppRuntime;
  let cleanup: () => void;
  let ctx: UnlockedContext;
  let jobId: string;
  let roundId: string;
  const db = () => ctx.database.db;
  /** Names of every stored file, after checking each still has its bytes. */
  const stored = async () => {
    const rows = db().select().from(encryptedFiles).all();
    for (const r of rows) expect((await ctx.files.read(r.id)).length).toBe(r.sizeBytes);
    return rows.map((r) => r.originalName).sort();
  };
  const isGone = (fileId: string) => expect(ctx.files.read(fileId)).rejects.toThrow();
  const asks = (id: string) => getSheetById(db(), id)?.content.sections.ask?.map((i) => i.text);
  const file = (fileName: string, text: string) => ({ file: { fileName, data: Buffer.from(text) } });

  beforeEach(async () => {
    let dir: string;
    ({ dir, cleanup } = makeTempDir());
    runtime = new AppRuntime(loadConfig({ CALLBACKIQ_DATA_DIR: dir }));
    await runtime.setup(PASSPHRASE, FAST_KDF);
    ctx = runtime.require();
    jobId = await createJob(ctx, { role: "Platform Lead", company: "Fernbrook", round: { name: "Panel", date: "2027-02-01", time: null, interviewers: [], notes: null } });
    roundId = getJob(db(), jobId)!.rounds[0]!.id;
  });
  afterEach(() => {
    runtime.lock();
    cleanup();
  });

  it("replaces an attached cheat sheet and its file in place, and undo swaps both back", async () => {
    const { id } = await attachSheet(ctx, { roleId: jobId, title: "Panel notes" }, file("v1.md", md("First?")), null);
    await replaceSheet(ctx, id, file("v2.md", md("Second?")), null);
    expect(getSheetById(db(), id)).toMatchObject({ canUndo: true, original: { name: "v2.md" } });
    expect(db().select().from(cheatSheets).all()).toHaveLength(1);
    expect(asks(id)).toEqual(["Second?"]);
    expect(db().select({ t: cheatSheets.title }).from(cheatSheets).get()?.t).toBe("Panel notes");
    // The version before stays for undo, and only that one.
    expect(await stored()).toEqual(["v1.md", "v2.md"]);
    await replaceSheet(ctx, id, file("v3.md", md("Third?")), null);
    expect(await stored()).toEqual(["v2.md", "v3.md"]);

    await undoAnySheet(ctx, id);
    expect(asks(id)).toEqual(["Second?"]);
    expect(getSheetById(db(), id)?.original?.name).toBe("v2.md");

    // Pasted text has no file, so the old one must not stay on show.
    await replaceSheet(ctx, id, { text: md("Pasted?") }, null);
    expect(getSheetById(db(), id)?.original).toBeNull();
    await undoAnySheet(ctx, id);
    expect(getSheetById(db(), id)?.original?.name).toBe("v2.md");

    await deleteAnySheet(ctx, id);
    expect(getSheetById(db(), id)).toBeNull();
    expect(await stored()).toEqual([]);
  });

  it("replaces and deletes an interview's own cheat sheet, leaving the interview", async () => {
    const { id } = await attachSheet(ctx, { roleId: jobId }, file("v1.md", md("First?")), null);
    moveSheetToRound(db(), id, roundId);
    await replaceSheet(ctx, id, file("v2.md", md("Second?")), null);
    expect(asks(id)).toEqual(["Second?"]);
    expect(db().select().from(cheatSheets).get()?.roundId).toBe(roundId);
    await deleteAnySheet(ctx, id);
    expect(await stored()).toEqual([]);
    expect(getJob(db(), jobId)?.rounds).toHaveLength(1);
  });

  it("replaces a job file, keeping its place on the job", async () => {
    await addJobFile(ctx, jobId, { kind: "other", title: "agenda-v1.txt", text: "Old agenda", fileName: "agenda-v1.txt", mimeType: "text/plain" }, Buffer.from("Old agenda"));
    const before = db().select().from(jobFiles).get()!;
    const next = { text: "New agenda", fileName: "agenda-v2.txt", original: Buffer.from("New agenda") };
    expect(await replaceJobFile(ctx, jobId, before.id, next)).toBe("agenda-v2.txt");
    const after = db().select().from(jobFiles).get()!;
    expect(after).toMatchObject({ id: before.id, kind: "other", text: "New agenda" });
    expect(await stored()).toEqual(["agenda-v2.txt"]);
    await isGone(before.fileId!);

    // A title you typed stays.
    db().update(jobFiles).set({ title: "Panel agenda" }).run();
    expect(await replaceJobFile(ctx, jobId, before.id, { ...next, fileName: "agenda-v3.txt" })).toBe("Panel agenda");
    // Nothing given, or another job's page, changes nothing.
    await expect(replaceJobFile(ctx, jobId, before.id, { text: "", fileName: null })).rejects.toThrow();
    const other = await createJob(ctx, { role: "Data Lead", company: "Alderway" });
    await expect(replaceJobFile(ctx, other, before.id, next)).rejects.toThrow(JobError);
    expect(await stored()).toEqual(["agenda-v3.txt"]);
  });

  it("deletes the replaced job description unless another job uses it", async () => {
    await attachJobDescription(ctx, jobId, { text: POSTING, fileName: "jd-v1.txt" });
    const first = db().select({ id: roles.jobDescriptionDocId }).from(roles).where(eq(roles.id, jobId)).get()!.id!;
    db().update(roles).set({ analyzedAt: new Date(Date.now() - 60_000) }).where(eq(roles.id, jobId)).run();
    await attachJobDescription(ctx, jobId, { text: `${POSTING} Hybrid.`, fileName: "jd-v2.txt" });
    expect(await stored()).toEqual(["jd-v2.txt"]);
    expect(db().select().from(sourceDocuments).where(eq(sourceDocuments.id, first)).get()).toBeUndefined();
    expect(getJob(db(), jobId)?.jobDescription).toMatchObject({ fileName: "jd-v2.txt", analysisOutdated: true });

    const other = await createJob(ctx, { role: "Platform Lead, West", company: "Fernbrook" });
    const shared = db().select({ id: roles.jobDescriptionDocId }).from(roles).where(eq(roles.id, jobId)).get()!.id!;
    db().update(roles).set({ jobDescriptionDocId: shared }).where(eq(roles.id, other)).run();
    await removeJobDescription(ctx, jobId);
    expect(getJob(db(), jobId)?.jobDescription).toBeNull();
    expect(getJob(db(), other)?.jobDescription?.fileName).toBe("jd-v2.txt");
    await removeJobDescription(ctx, other);
    expect(await stored()).toEqual([]);
  });

  it("changes and clears the posting and company links alone", () => {
    setJobAddress(db(), jobId, "roleUrl", "https://fernbrook.example/jobs/2");
    expect(getJob(db(), jobId)).toMatchObject({ roleUrl: "https://fernbrook.example/jobs/2", title: "Platform Lead" });
    expect(() => setJobAddress(db(), jobId, "roleUrl", "javascript:alert(1)")).toThrow();
    setJobAddress(db(), jobId, "roleUrl", null);
    expect(getJob(db(), jobId)?.roleUrl).toBeNull();
  });

  it("replaces an interview pack item in place, and refuses what is already there", async () => {
    const companyId = jobRef(db(), jobId).companyId!;
    const guide = (name: string, text: string) => ({ name, data: Buffer.from(text) });
    const page: PackFetcher = async (url) => ({
      url: String(url),
      status: 200,
      contentType: "text/html",
      frameable: true,
      body: Buffer.from(`<html><head><title>New page</title></head><body><p>${"We look for curious people who write things down. ".repeat(3)}</p></body></html>`),
    });
    await addToPack(ctx, companyId, { title: "", files: [guide("guide.md", "Old guide text"), guide("other.md", "Other text")], links: ["fernbrook.example/hiring"], text: "" }, page);
    const items = () => companyPack(db(), companyId).items;
    const [g, , link] = items();
    const oldFile = db().select({ f: companyPackItems.fileId }).from(companyPackItems).where(eq(companyPackItems.id, g!.id)).get()!.f!;
    await expect(replacePackItem(ctx, companyId, g!.id, { file: guide("copy.md", "Other text") }, page)).rejects.toThrow(PackError);
    await replacePackItem(ctx, companyId, g!.id, { file: guide("guide-2027.md", "New guide text") }, page);
    expect(items().find((i) => i.id === g!.id)?.title).toBe("guide-2027");
    expect(packText(db(), companyId, g!.id)).toContain("New guide text");
    await isGone(oldFile);

    await replacePackItem(ctx, companyId, link!.id, { url: "https://fernbrook.example/new" }, page);
    expect(items().find((i) => i.id === link!.id)).toMatchObject({ url: "https://fernbrook.example/new", title: "New page" });
    await expect(replacePackItem(ctx, companyId, link!.id, {}, page)).rejects.toThrow(PackError);
    expect(items()).toHaveLength(3);
  });

  it("replaces an import, keeping its interview and the questions already in the bank", async () => {
    const id = await importSource(ctx, {
      title: "Panel transcript",
      kind: "transcript",
      text: "Priya: How do you plan a migration?\nSam: In small steps.",
      fileName: "panel-v1.md",
      roleId: jobId,
      roundId,
      interviewDate: "2027-02-01",
      interviewers: ["Priya Okafor"],
      consentConfirmed: true,
    });
    const questionId = db().insert(questions).values({ text: "How do you plan a migration?", category: "technical" }).returning().get().id;
    db().insert(questionSources).values({ questionId, sourceDocId: id }).run();

    const other = await createJob(ctx, { role: "Data Lead", company: "Alderway" });
    const next = { text: "Priya: How do you plan a large migration?\nSam: In small, tested steps.", fileName: "panel-v2.md" };
    await expect(replaceSource(ctx, id, other, next)).rejects.toThrow(SourceLinkError);

    const newId = await replaceSource(ctx, id, jobId, next);
    const docs = db().select().from(sourceDocuments).all();
    expect(docs).toHaveLength(1);
    expect(docs[0]).toMatchObject({ id: newId, title: "Panel transcript", kind: "transcript", roleId: jobId, roundId, interviewDate: "2027-02-01", status: "pending" });
    expect(await stored()).toEqual(["panel-v2.md"]);
    expect(db().select().from(questions).where(eq(questions.id, questionId)).get()).toBeDefined();
  });
});
