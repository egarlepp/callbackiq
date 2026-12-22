import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { inlineFile } from "@/lib/app/inline-file";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { hiringSteps, jobFiles, jobLinks, roles, sourceDocuments } from "@/lib/db/schema";
import { ADD_FILE, ATTACH_SHEET, CV_ITEM, defaultItem, itemFromParams, JD_ITEM } from "@/lib/jobs/artifact-item";
import { fileTypeOf, importTypeOf } from "@/lib/jobs/file-type";
import { addJobLink, deleteJobLink, linkTitle, listJobLinks, updateJobLink, type LinkProbe } from "@/lib/services/job-links";
import { addJobFile, createJob, getJob, JobError, jobFileText, jobImportText } from "@/lib/services/jobs";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Made-up companies, people and pages only.
const framed: LinkProbe = async () => ({ frameable: true });
const offline: LinkProbe = async () => {
  throw new Error("offline");
};

describe("a job's links and what its Artifacts tab reads", () => {
  let runtime: AppRuntime;
  let cleanup: () => void;
  let ctx: UnlockedContext;
  let jobId: string;
  let otherJobId: string;
  const db = () => ctx.database.db;
  const addStep = (roleId: string, name: string) => db().insert(hiringSteps).values({ roleId, name, position: 1 }).returning({ id: hiringSteps.id }).get().id;

  beforeEach(async () => {
    let dir: string;
    ({ dir, cleanup } = makeTempDir());
    runtime = new AppRuntime(loadConfig({ CALLBACKIQ_DATA_DIR: dir }));
    await runtime.setup(PASSPHRASE, FAST_KDF);
    ctx = runtime.require();
    jobId = await createJob(ctx, { role: "Platform Lead", company: "Fernbrook" });
    otherJobId = await createJob(ctx, { role: "Data Lead", company: "Alderway" });
  });
  afterEach(() => {
    runtime.lock();
    cleanup();
  });

  it("saves a link with its note and round, and asks the site once whether it may be framed", async () => {
    const step = addStep(jobId, "Panel");
    const asked: string[] = [];
    const probe: LinkProbe = async (url) => {
      asked.push(url);
      return { frameable: false };
    };
    const { id, title } = await addJobLink(db(), jobId, { url: "https://www.fernbrook.example/blog/", note: " Read before the panel ", hiringStepId: step }, probe);
    expect(title).toBe("fernbrook.example/blog");
    expect(listJobLinks(db(), jobId)).toMatchObject([{ id, title, note: "Read before the panel", stepId: step, frameable: false }]);

    const { url } = listJobLinks(db(), jobId)[0]!;
    await updateJobLink(db(), jobId, id, { url, title: "Team blog" }, probe);
    expect(asked).toHaveLength(1);
    expect(listJobLinks(db(), jobId)[0]).toMatchObject({ title: "Team blog", note: null, stepId: null, frameable: false });
    await updateJobLink(db(), jobId, id, { url: "https://fernbrook.example/docs", title: "Docs" }, framed);
    expect(listJobLinks(db(), jobId)[0]).toMatchObject({ frameable: true });
  });

  it("saves a link even when its site can't be asked", async () => {
    await addJobLink(db(), jobId, { url: "https://fernbrook.example" }, offline);
    expect(listJobLinks(db(), jobId)[0]).toMatchObject({ frameable: null });
  });

  it("refuses an address that isn't a web page, and another job's round or link", async () => {
    for (const url of ["", "javascript:alert(1)", "file:///etc/hosts"]) await expect(addJobLink(db(), jobId, { url }, framed)).rejects.toThrow();
    const step = addStep(otherJobId, "Screen");
    await expect(addJobLink(db(), jobId, { url: "https://fernbrook.example", hiringStepId: step }, framed)).rejects.toThrow(JobError);
    const { id } = await addJobLink(db(), otherJobId, { url: "https://alderway.example" }, framed);
    await expect(updateJobLink(db(), jobId, id, { url: "https://alderway.example" }, framed)).rejects.toThrow(JobError);
    expect(() => deleteJobLink(db(), jobId, id)).toThrow(JobError);
    expect(deleteJobLink(db(), otherJobId, id)).toBe("alderway.example");
    expect(listJobLinks(db(), otherJobId)).toEqual([]);
  });

  it("keeps the link when its round is removed, and drops it with the job", async () => {
    const step = addStep(jobId, "Panel");
    await addJobLink(db(), jobId, { url: "https://fernbrook.example", hiringStepId: step }, framed);
    db().delete(hiringSteps).where(eq(hiringSteps.id, step)).run();
    expect(listJobLinks(db(), jobId)).toMatchObject([{ stepId: null }]);
    db().delete(roles).where(eq(roles.id, jobId)).run();
    expect(db().select().from(jobLinks).all()).toEqual([]);
  });

  it("reads a file's text only through its own job", async () => {
    const id = await addJobFile(ctx, jobId, { kind: "other", title: "Notes", text: "# Bring a laptop", fileName: "notes.md", mimeType: "text/markdown" });
    const fileId = db().select({ fileId: jobFiles.fileId }).from(jobFiles).where(eq(jobFiles.id, id)).get()!.fileId!;
    expect(jobFileText(db(), jobId, fileId)).toBe("# Bring a laptop");
    expect(jobFileText(db(), otherJobId, fileId)).toBeNull();
    expect(getJob(db(), jobId)?.files[0]).toMatchObject({ fileName: "notes.md" });
  });

  it("reads an import's words only through its own job, naming the speakers", () => {
    const add = (values: Partial<typeof sourceDocuments.$inferInsert>) =>
      db()
        .insert(sourceDocuments)
        .values({ kind: "transcript", format: "text", title: "Panel", roleId: jobId, parsedText: "Tell me about a launch.", ...values })
        .returning({ id: sourceDocuments.id })
        .get().id;
    const plain = add({});
    const empty = add({ parsedText: null, format: "audio", title: "Recording" });
    const cv = add({ kind: "cv" });
    expect(jobImportText(db(), jobId, plain)).toBe("Tell me about a launch.");
    expect(jobImportText(db(), otherJobId, plain)).toBeNull();
    expect(jobImportText(db(), jobId, empty)).toBeNull();
    expect(jobImportText(db(), jobId, cv)).toBeNull();
    const sources = getJob(db(), jobId)!.sources;
    expect(sources.find((s) => s.id === plain)).toMatchObject({ hasText: true, hasSpeakers: false, fileName: null });
    expect(sources.find((s) => s.id === empty)).toMatchObject({ hasText: false });
  });
});

describe("file types and which item opens", () => {
  it("names a file's type from its name, then its MIME type", () => {
    expect(fileTypeOf("guide.PDF").label).toBe("PDF");
    expect(fileTypeOf("prep.markdown", "text/plain").label).toBe("MD");
    expect(fileTypeOf("sheet.htm").label).toBe("HTML");
    expect(fileTypeOf("offer", "application/pdf").label).toBe("PDF");
    expect(fileTypeOf("data.parquet").label).toBe("PARQU");
    expect(fileTypeOf(null).label).toBe("TEXT");
    expect(importTypeOf("pasted", null).label).toBe("TEXT");
    expect(importTypeOf("audio", "panel.m4a")).toEqual({ label: "M4A", tone: "audio" });
  });

  it("only shows known safe types inside the page", () => {
    expect(inlineFile("a.pdf")?.view).toBe("pdf");
    expect(inlineFile("a.html")?.view).toBe("html");
    for (const name of ["a.svg", "a.xhtml", "a.xml", "a.js", "a", "a.pdf.exe"]) expect(inlineFile(name)).toBeNull();
  });

  it("opens what the address names, else the first item with something in it", () => {
    expect(itemFromParams({ attach: "1", item: "cv" })).toBe(ATTACH_SHEET);
    expect(itemFromParams({ item: ADD_FILE })).toBe(ADD_FILE);
    expect(itemFromParams({ docs: "1" })).toBe(CV_ITEM);
    expect(itemFromParams({ organized: "1" })).toBe(JD_ITEM);
    expect(itemFromParams({})).toBeNull();
    expect(defaultItem([{ key: "cv", missing: true }, { key: "jd" }])).toBe("jd");
    expect(defaultItem([{ key: "cv", missing: true }])).toBe("cv");
    expect(defaultItem([])).toBeNull();
  });

  it("titles a link by its address", () => {
    expect(linkTitle("https://www.fernbrook.example/")).toBe("fernbrook.example");
  });
});
