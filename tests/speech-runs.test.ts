import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppRuntime } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import type { SpeechTranscriber, Transcription } from "@/lib/speech/adapter";
import { loggedTranscriber, SPEECH_RUN_KINDS, speechRunKindLabel, type SpeechRunEvent } from "@/lib/speech/run-log";
import { SPEECH_USES } from "@/lib/speech/uses";
import { monthKey } from "@/lib/services/claude-usage";
import {
  latestSpeechRun,
  listSpeechRuns,
  parseSpeechRunFilter,
  recordSpeechRun,
  SPEECH_RUNS_PAGE_SIZE,
  speechRunMonths,
  speechRunsByModel,
  speechRunTotals,
} from "@/lib/services/speech-runs";
import { formatDuration } from "@/app/settings/speech/speech-runs";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

const heard: Transcription = { text: "hello there", words: [], audioSeconds: 30, delivery: null, timing: "none" };

function fakeTranscriber(behave: () => Promise<Transcription>): SpeechTranscriber {
  return { name: "transcribe.cpp parakeet-tdt-0.6b-v2", label: "Parakeet TDT 0.6B v2", transcribe: behave };
}

describe("loggedTranscriber", () => {
  it("reports a finished run with the model, the audio length and the time it took", async () => {
    const events: SpeechRunEvent[] = [];
    let clock = 1_000;
    const t = loggedTranscriber(
      fakeTranscriber(async () => {
        clock += 2_500;
        return heard;
      }),
      "practice",
      (e) => events.push(e),
      () => clock,
    );
    const result = await t.transcribe("/a.wav", "/work");
    expect(result).toBe(heard);
    expect(t.name).toBe("transcribe.cpp parakeet-tdt-0.6b-v2");
    expect(events).toEqual([
      {
        kind: "practice",
        startedAt: new Date(1_000),
        engine: "transcribe.cpp parakeet-tdt-0.6b-v2",
        model: "Parakeet TDT 0.6B v2",
        status: "ok",
        audioSeconds: 30,
        durationMs: 2_500,
        error: null,
      },
    ]);
  });

  it("reports a failed run and still throws the error", async () => {
    const events: SpeechRunEvent[] = [];
    const t = loggedTranscriber(
      fakeTranscriber(async () => {
        throw new Error("model file is damaged");
      }),
      "recording-import",
      (e) => events.push(e),
    );
    await expect(t.transcribe("/a.wav", "/work")).rejects.toThrow("model file is damaged");
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ kind: "recording-import", status: "failed", audioSeconds: null, error: "Error: model file is damaged" });
  });

  it("never fails a transcription because the log could not be written", async () => {
    const t = loggedTranscriber(fakeTranscriber(async () => heard), "compare", () => {
      throw new Error("vault locked");
    });
    await expect(t.transcribe("/a.wav", "/work")).resolves.toBe(heard);
  });

  it("names every speech use as a kind of run", () => {
    for (const use of SPEECH_USES) expect(SPEECH_RUN_KINDS).toContain(use);
    expect(speechRunKindLabel("self-test")).toBe("Test the speech model");
    expect(speechRunKindLabel("something-old")).toBe("something-old");
  });
});

describe("formatDuration", () => {
  it("reads naturally from milliseconds to hours", () => {
    expect(formatDuration(0)).toBe("0 s");
    expect(formatDuration(0.85)).toBe("850 ms");
    expect(formatDuration(12.44)).toBe("12.4 s");
    expect(formatDuration(185)).toBe("3 min 05 s");
    expect(formatDuration(3_725)).toBe("1 h 02 min");
  });
});

describe("speech run log", () => {
  let runtime: AppRuntime;
  let cleanup: () => void;

  beforeEach(async () => {
    let dir: string;
    ({ dir, cleanup } = makeTempDir());
    runtime = new AppRuntime(loadConfig({ CALLBACKIQ_DATA_DIR: dir }));
    await runtime.setup(PASSPHRASE, FAST_KDF);
  });
  afterEach(() => {
    runtime.lock();
    cleanup();
  });

  const run = (over: Partial<SpeechRunEvent>): SpeechRunEvent => ({
    kind: "practice",
    startedAt: new Date(),
    engine: "transcribe.cpp parakeet-tdt-0.6b-v2",
    model: "Parakeet TDT 0.6B v2",
    status: "ok",
    audioSeconds: 60,
    durationMs: 4_000,
    error: null,
    ...over,
  });

  it("totals runs per model, with speed over finished runs only", () => {
    const db = runtime.require().database.db;
    recordSpeechRun(db, run({}));
    recordSpeechRun(db, run({ audioSeconds: 120, durationMs: 8_000 }));
    recordSpeechRun(db, run({ status: "failed", audioSeconds: null, durationMs: 1_000, error: "Error: boom" }));
    recordSpeechRun(db, run({ kind: "recording-import", engine: "whisper.cpp small.en", model: "small.en", audioSeconds: 3_600, durationMs: 600_000 }));

    const filter = { month: null, kind: null };
    const totals = speechRunTotals(db, filter);
    expect(totals.runs).toBe(4);
    expect(totals.failed).toBe(1);
    expect(totals.audioSeconds).toBe(3_780);
    expect(totals.durationMs).toBe(613_000);
    expect(totals.speed).toBeCloseTo(3_780 / 612, 5);

    const byModel = speechRunsByModel(db, filter);
    expect(byModel.map((m) => m.model)).toEqual(["Parakeet TDT 0.6B v2", "small.en"]);
    expect(byModel[0]).toMatchObject({ runs: 3, failed: 1, audioSeconds: 180, durationMs: 13_000, kinds: ["Spoken practice answers"] });
    expect(byModel[0]!.speed).toBeCloseTo(180 / 12, 5);
    expect(byModel[1]!.kinds).toEqual(["Recorded interviews (Import)"]);

    expect(speechRunTotals(db, { month: null, kind: "recording-import" }).runs).toBe(1);
  });

  it("finds the newest run of one kind, for the Check it works step", () => {
    const db = runtime.require().database.db;
    expect(latestSpeechRun(db, "self-test")).toBeNull();
    const now = Date.now();
    recordSpeechRun(db, run({ kind: "self-test", startedAt: new Date(now - 60_000), status: "failed", error: "Error: no ffmpeg" }));
    recordSpeechRun(db, run({ kind: "self-test", startedAt: new Date(now - 1_000) }));
    recordSpeechRun(db, run({ kind: "practice", startedAt: new Date(now), status: "failed" }));
    expect(latestSpeechRun(db, "self-test")).toMatchObject({ status: "ok", model: "Parakeet TDT 0.6B v2" });
  });

  it("lists runs newest first, a page at a time, within the month", () => {
    const db = runtime.require().database.db;
    const now = new Date();
    for (let i = 0; i < SPEECH_RUNS_PAGE_SIZE + 2; i++) recordSpeechRun(db, run({ startedAt: new Date(now.getTime() - i * 1_000), durationMs: i }));
    const lastYear = new Date(now.getFullYear() - 1, now.getMonth(), 15);
    recordSpeechRun(db, run({ startedAt: lastYear }));

    const thisMonth = parseSpeechRunFilter({}, now);
    expect(thisMonth).toEqual({ month: monthKey(now), kind: null });
    const first = listSpeechRuns(db, thisMonth, 1);
    expect(first.total).toBe(SPEECH_RUNS_PAGE_SIZE + 2);
    expect(first.pages).toBe(2);
    expect(first.rows[0]!.durationMs).toBe(0);
    expect(first.rows[0]!.kindLabel).toBe("Spoken practice answers");
    expect(listSpeechRuns(db, thisMonth, 99).rows).toHaveLength(2);
    expect(listSpeechRuns(db, thisMonth, 1, 25)).toMatchObject({ pages: 1, size: 25 });

    expect(listSpeechRuns(db, parseSpeechRunFilter({ runsMonth: "all" }, now), 1).total).toBe(SPEECH_RUNS_PAGE_SIZE + 3);
    expect(speechRunMonths(db, now)).toHaveLength(13);
    expect(parseSpeechRunFilter({ runsKind: "nonsense", runsMonth: "2026-13" }, now)).toEqual({ month: monthKey(now), kind: null });
  });
});
