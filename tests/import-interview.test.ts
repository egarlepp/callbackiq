import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { interviewers, interviewRounds, roundInterviewers, sourceDocuments } from "@/lib/db/schema";
import { importInterviewChoices, InterviewLinkError, interviewLinkFromForm } from "@/lib/services/interview-link";
import { createJob, getJob } from "@/lib/services/jobs";
import { importRecording } from "@/lib/services/recording-import";
import { importSource } from "@/lib/services/sources";
import type { SpeechTranscriber } from "@/lib/speech/adapter";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: no real companies, people or interviews.
const TRANSCRIPT = `Ana: Tell me about a deal you turned around.
Me: At Halcyon Freight I cut dispute resolution time from 9 to 4 days.
Ben: Why do you want this role?
Me: I want to lead a larger team.`;

const SPEECH =
  "So tell me about a time you coached someone through a hard quarter please and then Sure I had an engineer who was missing every demo deadline so I sat with them weekly";

function fakeTranscriber(): SpeechTranscriber & { calls: number } {
  const t = {
    name: "fake transcriber",
    calls: 0,
    async transcribe() {
      t.calls += 1;
      const words = SPEECH.split(" ").map((word, i) => ({ word, startMs: i * 400, endMs: i * 400 + 300 }));
      return {
        text: SPEECH,
        words,
        audioSeconds: 30,
        timing: "word" as const,
        delivery: null,
      };
    },
  };
  return t;
}

describe("importing for one of a job's interviews", () => {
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

  async function jobWithPanel() {
    const roleId = await createJob(ctx, {
      company: "Larkspur Data",
      role: "Director",
      round: { name: "Panel", date: "2026-12-04", time: "14:00", interviewers: [{ name: "Ana Ruiz", role: "Recruiter" }], notes: null },
    });
    const roundId = getJob(ctx.database.db, roleId)!.rounds[0]!.id;
    return { roleId, roundId };
  }

  const panelOf = (roundId: string) =>
    ctx.database.db
      .select({ name: interviewers.name, role: interviewers.interviewRole })
      .from(roundInterviewers)
      .innerJoin(interviewers, eq(roundInterviewers.interviewerId, interviewers.id))
      .where(eq(roundInterviewers.roundId, roundId))
      .all()
      .sort((a, b) => a.name.localeCompare(b.name));

  const base = { title: "Panel notes", kind: "transcript" as const, text: TRANSCRIPT, fileName: null, interviewDate: null, consentConfirmed: true as const };

  it("files the transcript under the picked interview, takes its date, and adds new people to its panel", async () => {
    const { db } = ctx.database;
    const { roleId, roundId } = await jobWithPanel();
    const docId = await importSource(ctx, {
      ...base,
      roleId,
      roundId,
      panel: [
        { name: "Ana Ruiz", role: "Recruiter" },
        { name: "Ben Ko", role: "Hiring manager" },
      ],
    });
    const doc = db.select().from(sourceDocuments).where(eq(sourceDocuments.id, docId)).get()!;
    expect(doc).toMatchObject({ roleId, roundId, interviewDate: "2026-12-04" });
    expect(doc.interviewerHints).toEqual(["Ana Ruiz", "Ben Ko"]);
    expect(panelOf(roundId)).toEqual([
      { name: "Ana Ruiz", role: "Recruiter" },
      { name: "Ben Ko", role: "Hiring manager" },
    ]);
    // Ben joins the company's people, so later imports offer him by name.
    const companyId = getJob(db, roleId)!.companyId!;
    expect(importInterviewChoices(db).people[companyId]?.map((p) => p.name)).toEqual(["Ana Ruiz", "Ben Ko"]);
  });

  it("never takes anyone off a panel, and a typed date wins over the interview's", async () => {
    const { roleId, roundId } = await jobWithPanel();
    const docId = await importSource(ctx, { ...base, roleId, roundId, interviewDate: "2026-12-05", panel: [{ name: "Cy Moss", role: null }] });
    expect(panelOf(roundId).map((p) => p.name)).toEqual(["Ana Ruiz", "Cy Moss"]);
    const doc = ctx.database.db.select().from(sourceDocuments).where(eq(sourceDocuments.id, docId)).get()!;
    expect(doc.interviewDate).toBe("2026-12-05");
  });

  it("adds a new interview to the job and files the notes under it", async () => {
    const { db } = ctx.database;
    const { roleId } = await jobWithPanel();
    const docId = await importSource(ctx, {
      ...base,
      kind: "notes",
      roleId,
      newRound: { name: "Final", date: "2026-12-11", time: "09:30" },
      panel: [{ name: "Dee Park", role: "VP" }],
    });
    const doc = db.select().from(sourceDocuments).where(eq(sourceDocuments.id, docId)).get()!;
    const round = db.select().from(interviewRounds).where(eq(interviewRounds.id, doc.roundId!)).get()!;
    expect(round).toMatchObject({ roleId, name: "Final", date: "2026-12-11", time: "09:30" });
    expect(doc.interviewDate).toBe("2026-12-11");
    expect(panelOf(round.id)).toEqual([{ name: "Dee Park", role: "VP" }]);
    expect(getJob(db, roleId)!.rounds.map((r) => r.name)).toEqual(["Panel", "Final"]);
  });

  it("with no interview picked, names are hints only and nobody is added to a panel or a company", async () => {
    const { db } = ctx.database;
    const { roleId, roundId } = await jobWithPanel();
    const docId = await importSource(ctx, { ...base, roleId, interviewers: ["Priya"], panel: [{ name: "Ben Ko", role: null }, { name: "priya", role: null }] });
    const doc = db.select().from(sourceDocuments).where(eq(sourceDocuments.id, docId)).get()!;
    expect(doc.roundId).toBeNull();
    expect(doc.interviewerHints).toEqual(["Priya", "Ben Ko"]);
    expect(panelOf(roundId).map((p) => p.name)).toEqual(["Ana Ruiz"]);
    expect(db.select().from(interviewers).all().map((p) => p.name)).toEqual(["Ana Ruiz"]);
  });

  it("refuses a new interview without a job, an interview of another job, or both choices at once, storing nothing", async () => {
    const { db } = ctx.database;
    const { roleId, roundId } = await jobWithPanel();
    const other = await createJob(ctx, { company: "Other Co", role: "Director" });
    const newRound = { name: "Final", date: "2026-12-11", time: null };
    await expect(importSource(ctx, { ...base, newRound })).rejects.toBeInstanceOf(InterviewLinkError);
    await expect(importSource(ctx, { ...base, roleId: other, roundId })).rejects.toBeInstanceOf(InterviewLinkError);
    await expect(importSource(ctx, { ...base, roleId, roundId, newRound })).rejects.toBeInstanceOf(InterviewLinkError);
    expect(db.select().from(sourceDocuments).all()).toHaveLength(0);
    expect(db.select().from(interviewRounds).all()).toHaveLength(1);
    const filesDir = path.join(dir, "files");
    expect(existsSync(filesDir) ? readdirSync(filesDir) : []).toEqual([]);
  });

  it("files a recording under the picked interview, and checks the pick before transcribing", async () => {
    const { db } = ctx.database;
    const { roleId, roundId } = await jobWithPanel();
    const meta = { title: "Panel recording", roleId, interviewDate: null, consentConfirmed: true as const };
    const audio = { audio: Buffer.from("FAKE-AUDIO-RECORDING"), mimeType: "audio/mp4", fileName: "panel.m4a" };

    const transcriber = fakeTranscriber();
    const { docId } = await importRecording(ctx, dir, transcriber, { ...audio, meta: { ...meta, roundId, panel: [{ name: "Ben Ko", role: "Hiring manager" }] } });
    const doc = db.select().from(sourceDocuments).where(eq(sourceDocuments.id, docId)).get()!;
    expect(doc).toMatchObject({ kind: "transcript", format: "audio", roundId, interviewDate: "2026-12-04", interviewerHints: ["Ben Ko"] });
    expect(panelOf(roundId).map((p) => p.name)).toEqual(["Ana Ruiz", "Ben Ko"]);

    const other = await createJob(ctx, { company: "Other Co", role: "Director" });
    const stale = fakeTranscriber();
    await expect(importRecording(ctx, dir, stale, { ...audio, meta: { ...meta, roleId: other, roundId } })).rejects.toBeInstanceOf(InterviewLinkError);
    expect(stale.calls).toBe(0);
  });

  it("lists each job's interviews newest first, with their panels", async () => {
    const { db } = ctx.database;
    const { roleId, roundId } = await jobWithPanel();
    await importSource(ctx, { ...base, roleId, newRound: { name: "Final", date: "2026-12-11", time: null }, panel: [] });
    const choices = importInterviewChoices(db);
    expect(choices.interviews[roleId]?.map((i) => [i.name, i.date])).toEqual([
      ["Final", "2026-12-11"],
      ["Panel", "2026-12-04"],
    ]);
    expect(choices.interviews[roleId]?.find((i) => i.id === roundId)).toMatchObject({
      label: expect.stringContaining("Panel, "),
      people: [{ name: "Ana Ruiz", role: "Recruiter" }],
    });
    expect(choices.companyOfJob[roleId]).toMatchObject({ company: "Larkspur Data" });
  });
});

describe("reading the import form's interview fields", () => {
  const form = (entries: [string, string][]) => {
    const f = new FormData();
    for (const [k, v] of entries) f.append(k, v);
    return f;
  };

  it("reads a picked interview and the interviewer rows, dropping empty rows", () => {
    expect(
      interviewLinkFromForm(
        form([
          ["roundId", "r1"],
          ["interviewerName", "Ana Ruiz"],
          ["interviewerRole", "Recruiter"],
          ["interviewerName", " "],
          ["interviewerRole", ""],
          ["interviewerName", "Ben Ko"],
          ["interviewerRole", ""],
        ]),
      ),
    ).toEqual({ roundId: "r1", newRound: null, panel: [{ name: "Ana Ruiz", role: "Recruiter" }, { name: "Ben Ko", role: null }] });
  });

  it("reads a new interview, and the older comma-separated box", () => {
    expect(
      interviewLinkFromForm(
        form([
          ["roundId", "new"],
          ["newRoundName", "Final"],
          ["newRoundDate", "2026-12-11"],
          ["newRoundTime", ""],
          ["interviewers", "Priya, Dan"],
        ]),
      ),
    ).toEqual({
      roundId: null,
      newRound: { name: "Final", date: "2026-12-11", time: null },
      panel: [{ name: "Priya", role: null }, { name: "Dan", role: null }],
    });
    expect(interviewLinkFromForm(form([]))).toEqual({ roundId: null, newRound: null, panel: [] });
  });
});


