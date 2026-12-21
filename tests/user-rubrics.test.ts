import type Anthropic from "@anthropic-ai/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClaudeClient } from "@/lib/ai/client";
import type { ExtractionResult } from "@/lib/ai/extract-questions";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { gateDimensionsOf, getRubric, loadRubrics, type Rubric } from "@/lib/rubrics";
import { runExtraction } from "@/lib/services/extraction";
import { prepareReview, saveReview } from "@/lib/services/review";
import { listReviewable, saveScoreReview, scoreAllUnscored } from "@/lib/services/score-review";
import { importSource } from "@/lib/services/sources";
import {
  createUserRubric,
  deleteUserRubric,
  editFromRubric,
  isUserVersion,
  listUserRubrics,
  reviewHints,
  rubricUsage,
  userRubricInfo,
  USER_VERSION_START,
  type RubricEdit,
} from "@/lib/services/user-rubrics";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

const usage = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0 };
const files = loadRubrics();
const behavioral = getRubric(files, "behavioral");

function fakeClient(score: number) {
  const parse = vi.fn(async () => ({
    stop_reason: "end_turn",
    parsed_output: {
      dimensions: behavioral.dimensions.map((d) => ({ key: d.key, score, rationale: "Clear example.", fix: "Add a number." })),
      redFlags: [],
    },
    model: "claude-opus-5-5",
    usage,
  }));
  return new ClaudeClient({ sdk: { beta: { messages: { parse } } } as unknown as Anthropic });
}

function extractionClient(): ClaudeClient {
  const q: ExtractionResult["questions"][number] = {
    question: "Tell me about a time you aligned three teams on one plan?",
    verbatim: "Tell me about a time you aligned teams?",
    answer: "At Halcyon Freight I pulled dispute data per region and got three leads to agree.",
    askedBy: "Priya Okafor",
    category: "behavioral",
    competencies: [],
    followUpOf: null,
    difficulty: 3,
    context: "",
  };
  const parse = vi.fn(async () => ({ stop_reason: "end_turn", parsed_output: { interviewers: [], questions: [q] }, model: "claude-opus-5-5", usage }));
  return new ClaudeClient({ sdk: { beta: { messages: { parse } } } as unknown as Anthropic });
}

async function importOneAnswer(ctx: UnlockedContext) {
  const id = await importSource(ctx, {
    title: "Fictional round with Fernbrook",
    kind: "transcript",
    text: "Priya: Tell me about a time you aligned teams.\nSam: At Halcyon Freight I pulled dispute data...",
    fileName: "round.md",
    company: "Fernbrook Logistics",
    role: "Operations Lead",
    interviewDate: "2026-10-01",
    interviewers: ["Priya Okafor"],
    consentConfirmed: true,
  });
  await runExtraction(ctx, extractionClient(), id);
  saveReview(
    ctx,
    id,
    prepareReview(ctx.database.db, id)!.map((r) => ({ include: true, text: r.extracted.question, category: r.extracted.category, askedBy: r.extracted.askedBy, mergeInto: null })),
  );
}

/** Behavioral with delivery out of the check and its weight moved to the first dimension. */
function deliveryOutEdit(r: Rubric): RubricEdit {
  const edit = editFromRubric(r);
  const delivery = edit.dimensions.find((d) => d.key === "delivery")!;
  edit.dimensions[0]!.weightPercent += delivery.weightPercent - 5;
  delivery.weightPercent = 5;
  delivery.gate = false;
  edit.dimensions[0]!.name = "Situation and stakes";
  edit.note = "Delivery can't be judged from imported text";
  return edit;
}

describe("your rubric versions", () => {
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

  it("round-trips a rubric through the edit form unchanged apart from the version", () => {
    const { db } = ctx.database;
    const saved = createUserRubric(db, files, behavioral, editFromRubric(behavioral));
    expect(saved.version).toBe(USER_VERSION_START);
    expect(isUserVersion(saved.version)).toBe(true);
    expect({ ...saved, version: behavioral.version }).toEqual(behavioral);
  });

  it("saves as the next version, which new scores then pick", () => {
    const { db } = ctx.database;
    const saved = createUserRubric(db, files, behavioral, deliveryOutEdit(behavioral));
    expect(saved.id).toBe(behavioral.id);
    expect(saved.dimensions.map((d) => d.key)).toEqual(behavioral.dimensions.map((d) => d.key));
    expect(saved.dimensions[0]!.name).toBe("Situation and stakes");
    expect(saved.dimensions.reduce((n, d) => n + d.weight, 0)).toBeCloseTo(1);
    expect(gateDimensionsOf(saved)).not.toContain("delivery");

    const installed = [...files, ...listUserRubrics(db)];
    expect(getRubric(installed, "behavioral").version).toBe(101);
    expect(userRubricInfo(db)[0]).toMatchObject({ rubricId: behavioral.id, version: 101, basedOnVersion: behavioral.version, note: "Delivery can't be judged from imported text" });

    const next = createUserRubric(db, installed, saved, editFromRubric(saved));
    expect(next.version).toBe(102);
  });

  it("refuses weights that don't add to 100, changed keys and an empty check", () => {
    const { db } = ctx.database;
    const off = editFromRubric(behavioral);
    off.dimensions[0]!.weightPercent += 1;
    expect(() => createUserRubric(db, files, behavioral, off)).toThrow(/add up to 101%/);

    const renamed = editFromRubric(behavioral);
    renamed.dimensions[0]!.key = "something_else";
    expect(() => createUserRubric(db, files, behavioral, renamed)).toThrow(/not added or removed/);

    const noGate = editFromRubric(behavioral);
    for (const d of noGate.dimensions) d.gate = false;
    expect(() => createUserRubric(db, files, behavioral, noGate)).toThrow(/at least one dimension/);

    const pace = editFromRubric(behavioral);
    pace.target.wordsPerMinute = { min: 200, max: 100 };
    expect(() => createUserRubric(db, files, behavioral, pace)).toThrow(/slowest pace/);
    expect(listUserRubrics(db)).toHaveLength(0);
  });

  it("keeps a version once it was used and shows where you changed Claude", async () => {
    const { db } = ctx.database;
    const saved = createUserRubric(db, files, behavioral, deliveryOutEdit(behavioral));
    await importOneAnswer(ctx);
    await scoreAllUnscored(ctx, fakeClient(4), [...files, ...listUserRubrics(db)]);
    expect(rubricUsage(db, saved.id, saved.version)).toEqual({ scores: 1, grades: 0, reviews: 0 });
    expect(() => deleteUserRubric(db, saved.id, saved.version)).toThrow(/stays/);
    expect(() => deleteUserRubric(db, behavioral.id, behavioral.version)).toThrow(/Only your own/);

    const [answer] = listReviewable(db);
    const key = behavioral.dimensions[0]!.key;
    saveScoreReview(db, answer!.attemptId, { scores: { [key]: 2 }, notes: { [key]: "No numbers at all" } });
    const hint = reviewHints(db, saved.id, saved.version).find((h) => h.key === key);
    expect(hint).toMatchObject({ reviews: 1, changed: 1, meanChange: -2, notes: ["No numbers at all"] });
  });

  it("deletes an unused version, so scores go back to the one before", () => {
    const { db } = ctx.database;
    const saved = createUserRubric(db, files, behavioral, deliveryOutEdit(behavioral));
    deleteUserRubric(db, saved.id, saved.version);
    expect(listUserRubrics(db)).toHaveLength(0);
    expect(getRubric([...files, ...listUserRubrics(db)], "behavioral").version).toBe(behavioral.version);
  });
});
