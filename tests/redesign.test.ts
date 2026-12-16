import { promises as fs, statSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { attempts, questions, questionStats } from "@/lib/db/schema";
import { bankWithProgress, lastScoredAnswer, questionProgress, recentAverage, upNext } from "@/lib/services/overview";
import { listQuestions } from "@/lib/services/bank";
import { endSession, ensureCurrentAttempt, startSession } from "@/lib/services/practice";
import { ClaudeSettingsStore, maskApiKey } from "@/lib/settings/claude-settings";
import { VaultError } from "@/lib/vault/errors";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

const NOW = new Date("2026-12-10T12:00:00Z");
const FAKE_KEY = "sk-ant-api03-SYNTHETIC-TEST-KEY-0000-a1B2";

describe("Claude settings store", () => {
  let dir: string;
  let cleanup: () => void;
  const fileKey = randomBytes(32);

  beforeEach(() => {
    ({ dir, cleanup } = makeTempDir());
  });
  afterEach(() => cleanup());

  it("reads empty settings when nothing is saved", async () => {
    const store = new ClaudeSettingsStore(dir, fileKey);
    expect(await store.read()).toEqual({ apiKey: null, model: null, connections: [] });
  });

  it("round-trips the key and model, sealed on disk with owner-only permissions", async () => {
    const store = new ClaudeSettingsStore(dir, fileKey);
    await store.write({ apiKey: FAKE_KEY, model: "claude-sonnet-5-5" });
    const raw = await fs.readFile(store.file, "utf8");
    expect(raw).not.toContain(FAKE_KEY);
    expect(raw).not.toContain("claude-sonnet");
    if (process.platform !== "win32") expect(statSync(store.file).mode & 0o777).toBe(0o600);

    const again = new ClaudeSettingsStore(dir, fileKey);
    expect(await again.read()).toEqual({ apiKey: FAKE_KEY, model: "claude-sonnet-5-5", connections: [] });
    expect(await again.update({ model: null })).toEqual({ apiKey: FAKE_KEY, model: null, connections: [] });
    expect(await again.read()).toEqual({ apiKey: FAKE_KEY, model: null, connections: [] });
  });

  it("refuses to open the file under another vault's key", async () => {
    await new ClaudeSettingsStore(dir, fileKey).write({ apiKey: FAKE_KEY, model: null });
    await expect(new ClaudeSettingsStore(dir, randomBytes(32)).read()).rejects.toBeInstanceOf(VaultError);
  });

  it("reports a tampered file as corrupt", async () => {
    const store = new ClaudeSettingsStore(dir, fileKey);
    await store.write({ apiKey: FAKE_KEY, model: null });
    await fs.writeFile(store.file, "{not json");
    await expect(store.read()).rejects.toMatchObject({ code: "CORRUPT" });
  });

  it("masks all but the end of a key", () => {
    expect(maskApiKey(FAKE_KEY)).toBe("sk-ant-…a1B2");
    expect(maskApiKey(FAKE_KEY)).not.toContain("SYNTHETIC");
  });

  it("treats a blank ANTHROPIC_API_KEY line as unset instead of failing to start", () => {
    expect(loadConfig({ CALLBACKIQ_DATA_DIR: dir, ANTHROPIC_API_KEY: "" }).hasAnthropicKey).toBe(false);
    expect(loadConfig({ CALLBACKIQ_DATA_DIR: dir, ANTHROPIC_API_KEY: "  " }).hasAnthropicKey).toBe(false);
    expect(loadConfig({ CALLBACKIQ_DATA_DIR: dir, ANTHROPIC_API_KEY: FAKE_KEY }).hasAnthropicKey).toBe(true);
  });

  it("is created with the vault and survives lock and unlock", async () => {
    const runtime = new AppRuntime(loadConfig({ CALLBACKIQ_DATA_DIR: dir }));
    await runtime.setup(PASSPHRASE, FAST_KDF);
    await runtime.require().settings.update({ apiKey: FAKE_KEY });
    runtime.lock();
    await runtime.unlock(PASSPHRASE);
    expect((await runtime.require().settings.read()).apiKey).toBe(FAKE_KEY);
    runtime.lock();
  });
});

describe("home and question bank summaries", () => {
  let cleanup: () => void;
  let runtime: AppRuntime;
  let ctx: UnlockedContext;
  let ids: [string, string, string];

  beforeEach(async () => {
    let dir: string;
    ({ dir, cleanup } = makeTempDir());
    runtime = new AppRuntime(loadConfig({ CALLBACKIQ_DATA_DIR: dir }));
    await runtime.setup(PASSPHRASE, FAST_KDF);
    ctx = runtime.require();
    const { db } = ctx.database;
    const add = (text: string) => db.insert(questions).values({ text, category: "behavioral" }).returning({ id: questions.id }).get().id;
    ids = [add("Why this company?"), add("Tell me about a launch that slipped."), add("How do you run a demo?")];
  });
  afterEach(() => {
    runtime.lock();
    cleanup();
  });

  function scoreAttempt(questionId: string, score: number, at: Date, sessionId: string | null) {
    ctx.database.db
      .insert(attempts)
      .values({
        questionId,
        sessionId,
        attemptNo: 1,
        status: "scored",
        overallScore: score,
        transcript: "A synthetic answer.",
        createdAt: at,
        dimensionScores: [
          { key: "structure", score: 4, rationale: "ok" },
          { key: "impact", score: 2, rationale: "thin" },
        ],
      })
      .run();
  }

  it("marks unseen questions new and counts only practice scores", () => {
    const { db } = ctx.database;
    const sessionId = startSession(db, {});
    endSession(db, sessionId);
    scoreAttempt(ids[0], 60, new Date(NOW.getTime() - 3_600_000), sessionId);
    scoreAttempt(ids[0], 82, new Date(NOW.getTime() - 60_000), sessionId);
    scoreAttempt(ids[1], 95, NOW, null); // imported from a transcript: not practice
    db.insert(questionStats).values({ questionId: ids[0], seenCount: 2, rollingScore: 71, dueAt: new Date(NOW.getTime() + 86_400_000) }).run();

    const progress = questionProgress(db, NOW);
    expect(progress.get(ids[0])).toMatchObject({ status: "practiced", bestScore: 82, lastScore: 82, seenCount: 2 });
    expect(progress.get(ids[1])).toMatchObject({ status: "new", bestScore: null });
    expect(recentAverage(db, 7, NOW)).toEqual({ average: 71, count: 2 });

    const last = lastScoredAnswer(db);
    expect(last).toMatchObject({ questionText: "Why this company?", score: 82, best: { key: "structure", score: 4 }, weakest: { key: "impact", score: 2 } });

    const next = upNext(db, 2, NOW);
    expect(next).toHaveLength(2);
    expect(next.map((q) => q.id)).not.toContain(ids[0]);
    expect(bankWithProgress(db, listQuestions(db), NOW).find((q) => q.id === ids[0])?.progress.status).toBe("practiced");
  });

  it("practices one chosen question when the session is started from the bank", () => {
    const { db } = ctx.database;
    const sessionId = startSession(db, { filters: { questionId: ids[2] } });
    const current = ensureCurrentAttempt(db, sessionId, { now: NOW });
    expect(current.kind).toBe("attempt");
    if (current.kind !== "attempt") return;
    const row = db.select().from(attempts).all().find((a) => a.id === current.attemptId);
    expect(row?.questionId).toBe(ids[2]);
  });
});
