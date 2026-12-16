import type Anthropic from "@anthropic-ai/sdk";
import { existsSync, promises as fs, readdirSync } from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiError, ClaudeClient } from "@/lib/ai/client";
import { DEFAULT_GAP, enforceCitations, suggestionSystemPrompt, type SuggestionOutput } from "@/lib/ai/suggest-answer";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { attempts, calibrationRuns, encryptedFiles, facts, practiceSessions, questions, questionSources, questionStats } from "@/lib/db/schema";
import { getRubric, loadRubrics } from "@/lib/rubrics";
import {
  attachRecording,
  audioExtension,
  endSession,
  ensureCurrentAttempt,
  getAttemptView,
  isCalibrated,
  nextQuestionStats,
  pickWeight,
  pickWeighted,
  PracticeError,
  rerecordAttempt,
  saveAnswerForScoring,
  retryQuestion,
  scorePracticeAttempt,
  sessionAttempts,
  skipAttempt,
  startSession,
  type PickCandidate,
} from "@/lib/services/practice";
import { addFact } from "@/lib/services/profile";
import type { SpeechTranscriber } from "@/lib/speech/adapter";
import { transcriberStatus } from "@/lib/speech/adapter";
import { tempDir, withTempDir } from "@/lib/vault/temp";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

const rubrics = loadRubrics();
const usage = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0 };
const NOW = new Date("2026-12-10T12:00:00Z");

// ── Citation enforcement ────────────────────────────────────────────────────

describe("suggested-answer citations", () => {
  const verified = [
    { id: "fact-a", type: "metric", text: "At Halcyon Freight, cut dispute resolution time from 9 to 4 days." },
    { id: "fact-b", type: "role", text: "Operations Lead at Halcyon Freight, 2021-2024." },
  ];
  const s = (over: Partial<SuggestionOutput["sentences"][number]>): SuggestionOutput["sentences"][number] => ({
    text: "Sentence.",
    factRefs: [],
    gap: null,
    framing: false,
    part: null,
    ...over,
  });

  it("maps aliases to fact ids and keeps cited claims", () => {
    const out = enforceCitations({ sentences: [s({ text: "I cut resolution time from 9 to 4 days.", factRefs: ["F1", "f2", "F1"] })] }, verified, "classic");
    expect(out.sentences[0]).toEqual({ text: "I cut resolution time from 9 to 4 days.", factIds: ["fact-a", "fact-b"], gap: null, framing: false });
    expect(out.gaps).toBe(0);
  });

  it("turns a claim citing an unknown fact into a gap", () => {
    const out = enforceCitations({ sentences: [s({ text: "I grew revenue 40%.", factRefs: ["F9"] })] }, verified, "classic");
    expect(out.sentences[0]?.factIds).toEqual([]);
    expect(out.sentences[0]?.gap).toBe(DEFAULT_GAP);
    expect(out.droppedRefs).toBe(1);
  });

  it("keeps the model's own gap note for an uncited claim", () => {
    const out = enforceCitations({ sentences: [s({ text: "My team of twelve shipped it.", gap: "the team size" })] }, verified, "classic");
    expect(out.sentences[0]?.gap).toBe("the team size");
  });

  it("refuses framing that carries a number or runs long", () => {
    const out = enforceCitations(
      {
        sentences: [
          s({ text: "Here's how I'd approach it.", framing: true }),
          s({ text: "I saved 3 million dollars.", framing: true }),
          s({ text: Array.from({ length: 25 }, () => "word").join(" "), framing: true }),
        ],
      },
      verified,
      "classic",
    );
    expect(out.sentences.map((x) => x.framing)).toEqual([true, false, false]);
    expect(out.sentences.map((x) => x.gap !== null)).toEqual([false, true, true]);
  });

  it("keeps answer parts for Demo only, and drops empty sentences", () => {
    const output = { sentences: [s({ text: "Cut it to 4 days.", factRefs: ["F1"], part: "headline" }), s({ text: "  " })] };
    expect(enforceCitations(output, verified, "demo").sentences).toEqual([
      { text: "Cut it to 4 days.", factIds: ["fact-a"], gap: null, framing: false, part: "headline" },
    ]);
    expect(enforceCitations(output, verified, "classic").sentences[0]).not.toHaveProperty("part");
  });

  it("lists only the given facts in the prompt, by alias", () => {
    const prompt = suggestionSystemPrompt("demo", verified);
    expect(prompt).toContain("F1 [metric] At Halcyon Freight");
    expect(prompt).toContain("F2 [role]");
    expect(prompt).not.toContain("fact-a");
    expect(prompt).toContain("headline");
    expect(suggestionSystemPrompt("classic", [])).toContain("(none verified yet)");
  });
});

// ── Picker and spaced repetition ────────────────────────────────────────────

describe("question picker", () => {
  const c = (over: Partial<PickCandidate>): PickCandidate => ({ questionId: "q", seenCount: 3, rollingScore: 70, dueAt: null, ...over });

  it("favors unseen, due, low-scoring and rarely seen questions", () => {
    const later = new Date(NOW.getTime() + 86_400_000);
    expect(pickWeight(c({ seenCount: 0 }), NOW)).toBeGreaterThan(pickWeight(c({}), NOW));
    expect(pickWeight(c({ dueAt: NOW }), NOW)).toBeGreaterThan(pickWeight(c({ dueAt: later }), NOW));
    expect(pickWeight(c({ rollingScore: 30 }), NOW)).toBeGreaterThan(pickWeight(c({ rollingScore: 90 }), NOW));
    expect(pickWeight(c({ seenCount: 1 }), NOW)).toBeGreaterThan(pickWeight(c({ seenCount: 10 }), NOW));
  });

  it("picks in proportion to weight, deterministically for a given random number", () => {
    const pool = [c({ questionId: "seen", dueAt: new Date(NOW.getTime() + 86_400_000), rollingScore: 95 }), c({ questionId: "new", seenCount: 0 })];
    expect(pickWeighted(pool, NOW, () => 0)?.questionId).toBe("seen");
    expect(pickWeighted(pool, NOW, () => 0.5)?.questionId).toBe("new");
    expect(pickWeighted(pool, NOW, () => 0.999)?.questionId).toBe("new");
    expect(pickWeighted([], NOW)).toBeNull();
  });

  it("brings a weak answer back now and spaces out strong ones", () => {
    const weak = nextQuestionStats(null, 40, NOW);
    expect(weak.dueAt).toEqual(NOW);
    expect(weak.seenCount).toBe(1);
    const first = nextQuestionStats(null, 90, NOW);
    expect(first.dueAt.getTime() - NOW.getTime()).toBe(86_400_000);
    const later = new Date(first.dueAt);
    const second = nextQuestionStats(first, 90, later);
    expect(second.dueAt.getTime() - later.getTime()).toBeGreaterThan(86_400_000);
    expect(second.rollingScore).toBe(90);
    expect(nextQuestionStats(second, 50, later).rollingScore).toBe(70);
    expect(nextQuestionStats(second, 0, later).ease).toBeGreaterThanOrEqual(1.3);
  });
});

describe("audio uploads", () => {
  it("accepts audio types by MIME type or extension and rejects others", () => {
    expect(audioExtension("audio/webm;codecs=opus", "answer.webm")).toBe(".webm");
    expect(audioExtension("", "Interview.M4A")).toBe(".m4a");
    expect(audioExtension("audio/mpeg", "x")).toBe(".mp3");
    expect(audioExtension("application/pdf", "notes.pdf")).toBeNull();
    expect(audioExtension("text/plain", "evil.sh")).toBeNull();
  });

  it("reports transcription as off until a model file exists", async () => {
    const base = { dataDir: "/nonexistent", extraModelDirs: [], whisperBinary: "whisper-cli", whisperThreads: 4, ffmpeg: "ffmpeg" };
    expect(await transcriberStatus({ ...base, whisperModel: null }, null, [])).toEqual({ ready: false, reason: "NOT_CONFIGURED", pickedMissing: false });
    expect(await transcriberStatus({ ...base, whisperModel: "/nonexistent/ggml-small.en.bin" }, null, [])).toEqual({
      ready: false,
      reason: "MODEL_MISSING",
      pickedMissing: false,
    });
  });
});

// ── The loop end to end, against an encrypted vault ─────────────────────────

const demoBehavioral = getRubric(rubrics, "behavioral", { methodology: "demo" });

function fakeClient(opts: { failSuggestion?: boolean; suggestion?: SuggestionOutput } = {}) {
  const systems: string[] = [];
  const parse = vi.fn(async (body: { system: { text: string }[]; messages: { content: string }[] }) => {
    const system = body.system[0]?.text ?? "";
    systems.push(system);
    if (system.includes("Rubric: ")) {
      const rubric = rubrics.find((r) => system.includes(`Rubric: ${r.id} v${r.version}.`))!;
      return {
        stop_reason: "end_turn",
        model: "claude-opus-5-5",
        usage,
        parsed_output: { dimensions: rubric.dimensions.map((d) => ({ key: d.key, score: 2, rationale: "Thin.", fix: "Add a number." })), redFlags: [] },
      };
    }
    if (opts.failSuggestion) throw new Error("boom");
    return {
      stop_reason: "end_turn",
      model: "claude-opus-5-5",
      usage,
      parsed_output: opts.suggestion ?? {
        sentences: [
          { text: "I cut dispute resolution from 9 to 4 days.", factRefs: ["F1"], gap: null, framing: false, part: "headline" },
          { text: "I also doubled NPS.", factRefs: ["F2"], gap: null, framing: false, part: "proof" },
        ],
      },
    };
  });
  return { client: new ClaudeClient({ sdk: { beta: { messages: { parse } } } as unknown as Anthropic }), parse, systems };
}

/** A stand-in for whisper.cpp that checks it is handed plaintext inside the vault's temp folder. */
function fakeTranscriber(dataDir: string, seen: { paths: string[] }): SpeechTranscriber {
  return {
    name: "fake-whisper test",
    async transcribe(audioPath, workDir) {
      expect(audioPath.startsWith(tempDir(dataDir))).toBe(true);
      expect(workDir.startsWith(tempDir(dataDir))).toBe(true);
      expect(await fs.readFile(audioPath, "utf8")).toBe("FAKE-AUDIO-BYTES");
      await fs.writeFile(path.join(workDir, "input-16k.wav"), "intermediate");
      seen.paths.push(audioPath, workDir);
      const words = ["Um", "so", "I", "cut", "dispute", "resolution", "time", "you", "know"].map((word, i) => ({
        word,
        startMs: i * 400,
        endMs: i * 400 + 300,
      }));
      return {
        text: words.map((w) => w.word).join(" "),
        words,
        audioSeconds: 60,
        timing: "word",
        delivery: { wordCount: 9, durationSeconds: 60, wordsPerMinute: 9, hesitationCount: 1, phraseFillerCount: 1, fillersPerMinute: 2, longPauses: 0 },
      };
    },
  };
}

describe("practice loop", () => {
  let cleanup: () => void;
  let dir: string;
  let runtime: AppRuntime;
  let ctx: UnlockedContext;

  beforeEach(async () => {
    ({ dir, cleanup } = makeTempDir());
    runtime = new AppRuntime(loadConfig({ CALLBACKIQ_DATA_DIR: dir }));
    await runtime.setup(PASSPHRASE, FAST_KDF);
    ctx = runtime.require();
    const { db } = ctx.database;
    ["Tell me about a time you aligned several teams.", "Describe a process you fixed."].forEach((text) => {
      const id = db.insert(questions).values({ text, category: "behavioral" }).returning({ id: questions.id }).get().id;
      db.insert(questionSources).values({ questionId: id, context: "We merged two regions last year." }).run();
    });
    addFact(db, { type: "metric", text: "At Halcyon Freight, cut dispute resolution time from 9 to 4 days." });
    db.insert(facts).values({ type: "metric", text: "UNVERIFIED-CLAIM doubled NPS", verified: false }).run();
  });
  afterEach(() => {
    runtime.lock();
    cleanup();
  });

  it("records, transcribes, scores and suggests an answer with only verified facts", async () => {
    const { db } = ctx.database;
    const sessionId = startSession(db, { methodology: "demo" });
    const first = ensureCurrentAttempt(db, sessionId, { rng: () => 0 });
    expect(first.kind).toBe("attempt");
    const attemptId = first.kind === "attempt" ? first.attemptId : "";
    expect(ensureCurrentAttempt(db, sessionId)).toEqual(first); // the open attempt is reused, not re-picked

    const seen = { paths: [] as string[] };
    const rec = await attachRecording(ctx, dir, fakeTranscriber(dir, seen), attemptId, {
      audio: Buffer.from("FAKE-AUDIO-BYTES"),
      mimeType: "audio/webm;codecs=opus",
      fileName: "answer.webm",
      clientDurationSeconds: 58,
      captions: "ignored when whisper runs",
    });
    expect(rec).toMatchObject({ source: "whisper", durationSeconds: 60, fillerCount: 2 });
    // Plaintext audio and whisper's work files are gone once transcription returns.
    for (const p of seen.paths) expect(existsSync(p)).toBe(false);
    expect(readdirSync(tempDir(dir))).toEqual([]);
    // The recording is stored encrypted.
    const stored = db.select().from(attempts).where(eq(attempts.id, attemptId)).get()!;
    expect(stored.transcriber).toBe("fake-whisper test");
    const raw = await fs.readFile(ctx.files.pathFor(stored.audioFileId!));
    expect(raw.includes(Buffer.from("FAKE-AUDIO-BYTES"))).toBe(false);
    expect((await ctx.files.read(stored.audioFileId!)).toString()).toBe("FAKE-AUDIO-BYTES");

    const { client, systems } = fakeClient();
    const outcome = await scorePracticeAttempt(ctx, client, rubrics, attemptId, `${rec.transcript} with an edit`, { now: NOW });
    expect(outcome.suggestionError).toBeNull();
    expect(systems[0]).toContain(`Rubric: ${demoBehavioral.id} v${demoBehavioral.version}.`);
    // Unverified facts never reach the model.
    expect(systems[1]).toContain("F1 [metric] At Halcyon Freight");
    expect(systems.join("\n")).not.toContain("UNVERIFIED-CLAIM");

    const view = getAttemptView(db, attemptId)!;
    expect(view.attempt).toMatchObject({
      status: "scored",
      methodology: "demo",
      rubricId: "behavioral_demo",
      rubricVersion: demoBehavioral.version,
      scoredModel: "claude-opus-5-5",
      transcriptSource: "edited",
      overallScore: 25,
    });
    expect(view.attempt.improvedAnswer).toEqual([
      expect.objectContaining({ part: "headline", gap: null, factIds: [expect.any(String)] }),
      // F2 is not a verified fact, so the claim becomes a gap.
      expect.objectContaining({ text: "I also doubled NPS.", factIds: [], gap: DEFAULT_GAP }),
    ]);
    expect(view.citedFacts.size).toBe(1);
    expect(view.context).toBe("We merged two regions last year.");
    expect(view.calibrated).toBe(false);

    const stats = db.select().from(questionStats).where(eq(questionStats.questionId, view.question.id)).get();
    expect(stats).toMatchObject({ seenCount: 1, rollingScore: 25 });
    expect(stats?.dueAt).toEqual(NOW);

    // Scored answers can't be re-recorded or re-scored.
    await expect(scorePracticeAttempt(ctx, client, rubrics, attemptId, "a b c d")).rejects.toThrow(PracticeError);

    // A passed check for the same methodology, rubric version and model makes it calibrated; another model doesn't.
    const provenance = { methodology: "demo" as const, rubricId: "behavioral_demo", rubricVersion: demoBehavioral.version, model: "claude-opus-5-5" };
    const run = { answerCount: 10, answerAgreement: 0.9, dimensionAgreement: 0.9, perDimension: {}, disagreements: [] };
    db.insert(calibrationRuns).values({ ...run, methodology: "classic", rubricVersions: { behavioral_demo: 1 }, passed: true, model: "claude-opus-5-5" }).run();
    expect(isCalibrated(db, provenance)).toBe(false);
    db.insert(calibrationRuns).values({ ...run, methodology: "demo", rubricVersions: { behavioral_demo: demoBehavioral.version }, passed: true, model: "other-model" }).run();
    expect(isCalibrated(db, provenance)).toBe(false);
    db.insert(calibrationRuns).values({ ...run, methodology: "demo", rubricVersions: { behavioral_demo: demoBehavioral.version }, passed: true, model: "claude-opus-5-5" }).run();
    expect(getAttemptView(db, attemptId)?.calibrated).toBe(true);
  });

  it("falls back to live captions without a transcriber, and scores without delivery metrics", async () => {
    const { db } = ctx.database;
    const sessionId = startSession(db, {});
    const cur = ensureCurrentAttempt(db, sessionId);
    const attemptId = cur.kind === "attempt" ? cur.attemptId : "";
    const rec = await attachRecording(ctx, dir, null, attemptId, {
      audio: Buffer.from("x"),
      mimeType: "audio/webm",
      fileName: "a.webm",
      clientDurationSeconds: 30,
      captions: "I led the regional merger review",
    });
    expect(rec).toEqual({ transcript: "I led the regional merger review", source: "captions", durationSeconds: 30, wordsPerMinute: 12, fillerCount: null });
    const { client, parse } = fakeClient({ failSuggestion: true });
    const outcome = await scorePracticeAttempt(ctx, client, rubrics, attemptId, rec.transcript);
    // The score is kept when the suggestion fails.
    expect(outcome.suggestionError).toBe("API_ERROR");
    const first = (parse.mock.calls[0] as unknown as [{ messages: { content: string }[] }])[0];
    expect(first.messages[0]?.content).not.toContain("Delivery metrics");
    expect(getAttemptView(db, attemptId)?.attempt).toMatchObject({ status: "scored", methodology: "classic", rubricId: "behavioral", improvedAnswer: null, transcriptSource: "captions" });
  });

  it("rejects bad uploads and empty answers", async () => {
    const { db } = ctx.database;
    const sessionId = startSession(db, {});
    const cur = ensureCurrentAttempt(db, sessionId);
    const attemptId = cur.kind === "attempt" ? cur.attemptId : "";
    const base = { mimeType: "audio/webm", fileName: "a.webm", clientDurationSeconds: null, captions: null };
    await expect(attachRecording(ctx, dir, null, attemptId, { ...base, audio: Buffer.alloc(0) })).rejects.toMatchObject({ code: "AUDIO_EMPTY" });
    await expect(attachRecording(ctx, dir, null, attemptId, { ...base, audio: Buffer.from("x"), mimeType: "text/html", fileName: "a.html" })).rejects.toMatchObject({ code: "AUDIO_TYPE" });
    await expect(scorePracticeAttempt(ctx, fakeClient().client, rubrics, attemptId, "  hi  ")).rejects.toMatchObject({ code: "EMPTY_TRANSCRIPT" });
    expect(db.select().from(encryptedFiles).all()).toHaveLength(0);
  });

  it("keeps a typed answer on the attempt before background scoring, so a failed run never loses it", async () => {
    const { db } = ctx.database;
    const sessionId = startSession(db, {});
    const cur = ensureCurrentAttempt(db, sessionId);
    const attemptId = cur.kind === "attempt" ? cur.attemptId : "";
    expect(() => saveAnswerForScoring(db, attemptId, "  hi  ")).toThrow(expect.objectContaining({ code: "EMPTY_TRANSCRIPT" }));
    saveAnswerForScoring(db, attemptId, "I led the migration\r\nand shipped it on time.");
    expect(getAttemptView(db, attemptId)?.attempt).toMatchObject({ status: "pending", transcript: "I led the migration\nand shipped it on time.", transcriptSource: "typed" });
    // Retrying after a failed run with an edit stays "typed": it was never spoken.
    saveAnswerForScoring(db, attemptId, "I led the migration and shipped it early.");
    expect(getAttemptView(db, attemptId)?.attempt.transcriptSource).toBe("typed");
    expect(ensureCurrentAttempt(db, sessionId)).toEqual({ kind: "attempt", attemptId });
  });

  it("reports a transcription failure without leaving plaintext behind", async () => {
    const { db } = ctx.database;
    const sessionId = startSession(db, {});
    const cur = ensureCurrentAttempt(db, sessionId);
    const attemptId = cur.kind === "attempt" ? cur.attemptId : "";
    const broken: SpeechTranscriber = {
      name: "broken",
      transcribe: async () => {
        throw new Error("whisper crashed");
      },
    };
    await expect(
      attachRecording(ctx, dir, broken, attemptId, { audio: Buffer.from("x"), mimeType: "audio/wav", fileName: "a.wav", clientDurationSeconds: 5, captions: null }),
    ).rejects.toMatchObject({ code: "TRANSCRIPTION_FAILED" });
    expect(readdirSync(tempDir(dir))).toEqual([]);
    // The audio is kept, so the user can retry once whisper works.
    expect(db.select().from(attempts).where(eq(attempts.id, attemptId)).get()?.audioFileId).toBeTruthy();
  });

  it("skips, re-records and retries without re-asking finished questions, then ends cleanly", async () => {
    const { db } = ctx.database;
    const sessionId = startSession(db, {});
    const a1 = ensureCurrentAttempt(db, sessionId, { rng: () => 0 });
    const id1 = a1.kind === "attempt" ? a1.attemptId : "";
    await skipAttempt(ctx, id1);
    await expect(skipAttempt(ctx, id1)).rejects.toMatchObject({ code: "NOT_PENDING" });

    const a2 = ensureCurrentAttempt(db, sessionId, { rng: () => 0 });
    const id2 = a2.kind === "attempt" ? a2.attemptId : "";
    const row1 = db.select().from(attempts).where(eq(attempts.id, id1)).get()!;
    const row2 = db.select().from(attempts).where(eq(attempts.id, id2)).get()!;
    expect(row2.questionId).not.toBe(row1.questionId);

    // Re-record: the take's audio is deleted and a fresh attempt opens at the same question.
    await attachRecording(ctx, dir, null, id2, { audio: Buffer.from("x"), mimeType: "audio/webm", fileName: "a.webm", clientDurationSeconds: 3, captions: "one two three" });
    const audioId = db.select().from(attempts).where(eq(attempts.id, id2)).get()!.audioFileId!;
    const id3 = await rerecordAttempt(ctx, id2);
    expect(id3).not.toBe(id2);
    expect(db.select().from(attempts).where(eq(attempts.id, id2)).get()).toMatchObject({ status: "restarted", audioFileId: null });
    expect(existsSync(ctx.files.pathFor(audioId))).toBe(false);
    expect(db.select().from(encryptedFiles).all()).toHaveLength(0);
    expect(ensureCurrentAttempt(db, sessionId)).toEqual({ kind: "attempt", attemptId: id3 });

    expect(() => retryQuestion(db, id3)).toThrow(PracticeError);
    await scorePracticeAttempt(ctx, fakeClient().client, rubrics, id3, "I fixed the intake process.");
    const id4 = retryQuestion(db, id3);
    expect(db.select().from(attempts).where(eq(attempts.id, id4)).get()).toMatchObject({ questionId: row2.questionId, attemptNo: 3, status: "pending" });
    await scorePracticeAttempt(ctx, fakeClient().client, rubrics, id4, "I fixed the intake process again.");

    // Both questions are done (one skipped, one scored): nothing left to pick.
    expect(ensureCurrentAttempt(db, sessionId)).toEqual({ kind: "exhausted" });
    expect(sessionAttempts(db, sessionId).map((r) => r.status)).toEqual(["skipped", "scored", "scored"]);

    endSession(db, sessionId);
    expect(db.select().from(practiceSessions).where(eq(practiceSessions.id, sessionId)).get()?.endedAt).toBeInstanceOf(Date);
    expect(() => ensureCurrentAttempt(db, sessionId)).toThrow(/ended/);
  });

  it("drops an untouched pick when the session ends, and filters by category", async () => {
    const { db } = ctx.database;
    expect(ensureCurrentAttempt(db, startSession(db, { filters: { category: "motivation" } }))).toEqual({ kind: "exhausted" });
    const sessionId = startSession(db, {});
    ensureCurrentAttempt(db, sessionId);
    endSession(db, sessionId);
    expect(db.select().from(attempts).where(eq(attempts.sessionId, sessionId)).all()).toHaveLength(0);
  });

  it("refuses scoring without an API key error leaking content", async () => {
    const { db } = ctx.database;
    const sessionId = startSession(db, {});
    const cur = ensureCurrentAttempt(db, sessionId);
    const attemptId = cur.kind === "attempt" ? cur.attemptId : "";
    const parse = vi.fn(async () => {
      throw new AiError("RATE_LIMITED", "Rate limited");
    });
    const client = new ClaudeClient({ sdk: { beta: { messages: { parse } } } as unknown as Anthropic });
    await expect(scorePracticeAttempt(ctx, client, rubrics, attemptId, "my secret answer text here")).rejects.toThrow(AiError);
    expect(db.select().from(attempts).where(eq(attempts.id, attemptId)).get()?.status).toBe("pending");
  });
});

describe("vault temp folders", () => {
  it("deletes the work folder even when the tool throws", async () => {
    const { dir, cleanup } = makeTempDir();
    try {
      let work = "";
      await expect(
        withTempDir(dir, async (d) => {
          work = d;
          await fs.writeFile(path.join(d, "plain.wav"), "x");
          throw new Error("tool failed");
        }),
      ).rejects.toThrow("tool failed");
      expect(existsSync(work)).toBe(false);
      expect((await fs.stat(tempDir(dir))).mode & 0o777).toBe(0o700);
    } finally {
      cleanup();
    }
  });
});
