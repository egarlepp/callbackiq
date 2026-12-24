import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ClaudeClient } from "@/lib/ai/client";
import { cvCheckInput, type CvCheckOutput, type CvCheckRequest, resolveCvCheck } from "@/lib/ai/cv-check";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { cvChecks, facts, jobEvents, roles, sourceDocuments } from "@/lib/db/schema";
import { type CvRequirementView, groupRequirements } from "@/lib/jobs/cv-check";
import { cvChecksForJob, runCvCheck } from "@/lib/services/cv-check";
import { fileUnderInterview } from "@/lib/services/interview-link";
import { focusJobs } from "@/lib/services/home-focus";
import { addRound, createJob, listJobs, updateJobStatus } from "@/lib/services/jobs";
import { pipelineSummary } from "@/lib/services/pipeline";
import { addCv, deleteProfileImport } from "@/lib/services/profile-imports";
import { profileStats } from "@/lib/services/user-profile";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: fictional people and companies.

const POSTING = "We need 5+ years leading sales engineers. You must know JavaScript. Kubernetes experience is a plus. You will build a demo program.";
const CV = "Robin Vale\nrobin@example.com\n+1 555 010 0199\nLed 8 sales engineers at Larkspur for 6 years. Wrote demos in Java.";

type Req = CvCheckOutput["requirements"][number];
const item = (over: Partial<Req>): Req => ({ text: "Lead sales engineers", priority: "must", posting: "leading sales engineers", status: "met", cv: "Led 8 sales engineers", fact: "", suggestion: "", ...over });

describe("resolveCvCheck", () => {
  const req: CvCheckRequest = { title: "Director", company: "Quill Labs", posting: POSTING, cv: CV, facts: [{ id: "f1", text: "Built a demo program used by 40 sellers" }] };
  const one = (over: Partial<Req>) => resolveCvCheck({ summary: "", requirements: [item(over)], terms: [] }, req).requirements[0];

  it("drops a requirement whose quote is not in the posting, and repeats", () => {
    const { requirements } = resolveCvCheck({ summary: "", requirements: [item({}), item({ text: "Lead sales engineers." }), item({ text: "Speak French", posting: "fluent French" })], terms: [] }, req);
    expect(requirements.map((r) => r.text)).toEqual(["Lead sales engineers"]);
  });

  it("does not count a match whose words are not in the CV", () => {
    expect(one({ cv: "Led 20 sales engineers" })).toMatchObject({ status: "check", cv: "" });
    expect(one({ cv: "" })).toMatchObject({ status: "check" });
    expect(one({})).toMatchObject({ status: "met", cv: "Led 8 sales engineers" });
  });

  it("keeps a suggestion only when it rests on the CV or a sent fact, with their numbers", () => {
    const missing = { text: "Build a demo program", posting: "build a demo program", status: "missing" as const, cv: "" };
    expect(one({ ...missing, fact: "F1", suggestion: "Add: built a demo program used by 40 sellers." })).toMatchObject({ factId: "f1", suggestion: "Add: built a demo program used by 40 sellers." });
    expect(one({ ...missing, fact: "F1", suggestion: "Add: used by 400 sellers." })).toMatchObject({ factId: "f1", suggestion: "" });
    expect(one({ ...missing, fact: "F9", suggestion: "Say you built one." })).toMatchObject({ factId: null, suggestion: "" });
    expect(one({ status: "partly", suggestion: "Say you led 8 people for 6 years." })?.suggestion).toBe("Say you led 8 people for 6 years.");
  });

  it("lists only whole words that are in the posting and not in the CV", () => {
    const { terms } = resolveCvCheck({ summary: "", requirements: [], terms: ["JavaScript", "Java", "Kubernetes", "kubernetes", "Terraform", "sales engineers"] }, req);
    expect(terms).toEqual(["JavaScript", "Kubernetes"]);
  });

  it("groups by what to do, must-haves first", () => {
    const base = { posting: "", cv: "", suggestion: "" };
    const fact = { id: "f", text: "t" };
    const g = groupRequirements([
      { ...base, text: "a", priority: "nice", status: "partly", fact: null },
      { ...base, text: "b", priority: "must", status: "missing", fact },
      { ...base, text: "c", priority: "must", status: "missing", fact: null },
      { ...base, text: "d", priority: "must", status: "met", fact: null },
      { ...base, text: "e", priority: "must", status: "check", fact },
    ]);
    expect(Object.fromEntries(Object.entries(g).map(([k, v]) => [k, (v as CvRequirementView[]).map((r) => r.text)]))).toEqual({ fix: ["b", "a"], gaps: ["c"], check: ["e"], covered: ["d"] });
  });
});

describe("with a vault", () => {
  const TODAY = "2026-12-14";
  let cleanup: () => void;
  let runtime: AppRuntime;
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

  const cvFile = (text = CV, name = "robin.txt") => addCv(ctx, { fileName: name, original: Buffer.from(text), text });
  const saveJob = (company = "Quill Labs", posting: string | null = POSTING) =>
    createJob(ctx, { company, role: "Director", stage: "saved", pay: "$1 secret pay" }, { jobDescription: posting ? { text: posting, fileName: null } : null });

  function fakeClient(output: CvCheckOutput, during?: () => void) {
    const inputs: string[] = [];
    const client = {
      generateStructured: (args: { feature: string; input: string }) => {
        inputs.push(args.input);
        during?.();
        return Promise.resolve({ data: output, model: "test-model" });
      },
    } as unknown as ClaudeClient;
    return { client, inputs };
  }
  const answer: CvCheckOutput = {
    summary: "Close.",
    requirements: [item({}), item({ text: "Build a demo program", posting: "build a demo program", status: "missing", cv: "", fact: "F1", suggestion: "Add the demo program." })],
    terms: ["Kubernetes"],
  };

  it("sends the CV without contact details, the posting and verified facts only, and never pay", async () => {
    const { db } = ctx.database;
    db.insert(facts)
      .values([
        { type: "achievement", text: "Built a demo program", verified: true },
        { type: "achievement", text: "An unchecked claim" },
        { type: "recommendation", text: "A kind quote", verified: true },
      ])
      .run();
    const roleId = await saveJob();
    const { client, inputs } = fakeClient(answer);
    expect(await runCvCheck(db, client, roleId, await cvFile())).toBe(2);
    const sent = inputs.join("\n");
    expect(sent).toContain("Led 8 sales engineers at Larkspur");
    expect(sent).toContain("F1: Built a demo program");
    for (const left of ["robin@example.com", "555 010 0199", "An unchecked claim", "A kind quote", "secret pay"]) expect(sent).not.toContain(left);
    expect(cvCheckInput({ title: "T", company: null, posting: "p", cv: "c", facts: [] })).toContain("None yet.");
  });

  it("keeps one result per CV, hides a fact that is no longer verified, and flags a new posting", async () => {
    const { db } = ctx.database;
    const fact = db.insert(facts).values({ type: "achievement", text: "Built a demo program", verified: true }).returning().get();
    const roleId = await saveJob();
    const [first, second] = [await cvFile(), await cvFile(`${CV} v2`, "robin2.txt")];
    const { client } = fakeClient(answer);
    await runCvCheck(db, client, roleId, first);
    await runCvCheck(db, client, roleId, first);
    await runCvCheck(db, client, roleId, second);
    expect(db.select().from(cvChecks).all()).toHaveLength(2);
    expect(cvChecksForJob(db, roleId).get(first)).toMatchObject({ outdated: false, model: "test-model", requirements: [{ fact: null }, { fact: { id: fact.id }, suggestion: "Add the demo program." }] });

    db.update(facts).set({ verified: false }).where(eq(facts.id, fact.id)).run();
    expect(cvChecksForJob(db, roleId).get(first)?.requirements[1]).toMatchObject({ fact: null, suggestion: "" });

    const other = db.insert(sourceDocuments).values({ kind: "job_description", title: "New", format: "text", parsedText: "Other" }).returning().get();
    db.update(roles).set({ jobDescriptionDocId: other.id }).where(eq(roles.id, roleId)).run();
    expect(cvChecksForJob(db, roleId).get(first)?.outdated).toBe(true);

    await deleteProfileImport(ctx, first, "drop_unverified");
    expect([...cvChecksForJob(db, roleId).keys()]).toEqual([second]);
  });

  it("says what is missing without calling the AI, and drops a result for a posting that changed meanwhile", async () => {
    const { db } = ctx.database;
    const { client, inputs } = fakeClient(answer);
    const cv = await cvFile();
    await expect(runCvCheck(db, client, "gone", cv)).rejects.toMatchObject({ code: "JOB_NOT_FOUND" });
    await expect(runCvCheck(db, client, await saveJob("Fernbrook", null), cv)).rejects.toMatchObject({ code: "NO_POSTING" });
    const roleId = await saveJob();
    await expect(runCvCheck(db, client, roleId, "gone")).rejects.toMatchObject({ code: "CV_NOT_FOUND" });
    expect(inputs).toHaveLength(0);

    const swap = fakeClient(answer, () => db.update(roles).set({ jobDescriptionDocId: null }).where(eq(roles.id, roleId)).run());
    await expect(runCvCheck(db, swap.client, roleId, cv)).rejects.toMatchObject({ code: "CHANGED" });
    expect(db.select().from(cvChecks).all()).toHaveLength(0);
  });

  it("keeps saved jobs out of the pipeline numbers and the loops", async () => {
    const { db } = ctx.database;
    const applied = await createJob(ctx, { company: "Larkspur Data", role: "VP", stage: "screen" });
    const saved = await saveJob();
    const skipped = await saveJob("Fernbrook");
    updateJobStatus(db, skipped, { stage: "closed", outcome: null }, TODAY);
    const p = pipelineSummary(db, TODAY);
    expect(p).toMatchObject({ saved: 1, total: 2, active: 1, medianDaysBetweenStages: null });
    expect(p.stages.map((s) => [s.stage, s.jobs.length, s.reachedPct])).toEqual([
      ["saved", 1, null],
      ["screen", 1, 100],
      ["closed", 1, null],
    ]);
    const jobs = listJobs(db, TODAY);
    expect(focusJobs(jobs).map((f) => f.roleId)).toEqual([applied]);
    expect(jobs.find((j) => j.id === saved)?.stage).toBe("saved");
    expect(profileStats(db, TODAY).jobsApplied).toBe(2);
  });

  it("moves a saved job on to Applied when it gets an interview, and leaves other stages alone", async () => {
    const { db } = ctx.database;
    const stage = (id: string) => db.select({ s: roles.stage }).from(roles).where(eq(roles.id, id)).get()?.s;
    const booked = await saveJob();
    addRound(db, booked, { name: "Recruiter", date: "2099-01-05", time: null, interviewers: [], notes: null });
    expect(stage(booked)).toBe("applied");
    expect(db.select({ t: jobEvents.title }).from(jobEvents).where(eq(jobEvents.roleId, booked)).all().map((e) => e.t)).toEqual(["Stage: Saved", "Stage: Applied"]);

    const imported = await saveJob("Fernbrook");
    db.transaction((tx) => fileUnderInterview(tx, { roleId: imported, companyId: null }, { roundId: null, newRound: { name: "Screen", date: "2026-12-01", time: null }, panel: [] }));
    expect(stage(imported)).toBe("applied");

    const onsite = await createJob(ctx, { company: "Tidewater", role: "VP", stage: "onsite" });
    addRound(db, onsite, { name: "Panel", date: "2099-01-05", time: null, interviewers: [], notes: null });
    expect(stage(onsite)).toBe("onsite");
  });
});
