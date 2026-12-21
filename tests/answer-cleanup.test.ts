import type Anthropic from "@anthropic-ai/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClaudeClient } from "@/lib/ai/client";
import { cleanAnswerSentences, numbersIn, UNQUOTED_NOTE, UNSOURCED_NUMBER_NOTE, type CleanOutput } from "@/lib/ai/clean-answer";
import type { ExtractionResult } from "@/lib/ai/extract-questions";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { attempts } from "@/lib/db/schema";
import { getRubric, loadRubrics } from "@/lib/rubrics";
import {
  cleanupStats,
  CleanupError,
  FROM_YOUR_ANSWER_GAP,
  getCleanup,
  runCleanup,
  saveCleanupToLibrary,
  toLibrarySentences,
} from "@/lib/services/answer-cleanup";
import { runExtraction } from "@/lib/services/extraction";
import { slotFor } from "@/lib/services/library";
import { addFact, updateFact } from "@/lib/services/profile";
import { prepareReview, saveReview } from "@/lib/services/review";
import { listReviewable, scoreAllUnscored } from "@/lib/services/score-review";
import { importSource } from "@/lib/services/sources";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: no real companies, people or interviews.
const ANSWER =
  "So um our three regional teams at Halcyon Freight each ran demos their own way and nobody wanted to switch. I met each lead separately and listed what their setup did that the others did not. " +
  "Then I built one shared lab that kept those features and let each team try it on two live deals first. Setup time dropped a lot and every team moved within the quarter.";

const FACTS = [{ id: "fact-1", type: "metric", text: "Cut demo setup time from 40 minutes to 12 minutes at Halcyon Freight" }];

const output = (sentences: CleanOutput["sentences"]): CleanOutput => ({ sentences, keyPoints: [], changes: [] });
const sentence = (s: Partial<CleanOutput["sentences"][number]> & { text: string }): CleanOutput["sentences"][number] => ({
  source: "answer",
  part: "action",
  quote: null,
  factRefs: [],
  note: null,
  ...s,
});

describe("checking a cleaned-up answer's sources", () => {
  it("keeps a sentence whose quote is in the answer", () => {
    const { sentences, downgraded } = cleanAnswerSentences(
      output([sentence({ text: "I met each team lead on their own.", quote: "I met each lead separately" })]),
      ANSWER,
      FACTS,
      "classic",
    );
    expect(downgraded).toBe(0);
    expect(sentences[0]).toMatchObject({ source: "answer", part: "action", quote: "I met each lead separately", note: null });
  });

  it("marks a sentence said to be yours as added when the words are not in the answer", () => {
    const { sentences, downgraded } = cleanAnswerSentences(output([sentence({ text: "I ran a survey of all reps.", quote: "I ran a survey of all reps" })]), ANSWER, FACTS, "classic");
    expect(downgraded).toBe(1);
    expect(sentences[0]).toMatchObject({ source: "added", quote: null, note: UNQUOTED_NOTE });
  });

  it("turns a fact sentence with no valid fact into a gap and keeps a valid one", () => {
    const { sentences } = cleanAnswerSentences(
      output([
        sentence({ text: "Setup fell from 40 to 12 minutes.", source: "fact", part: "result", factRefs: ["f1"] }),
        sentence({ text: "Revenue grew a lot.", source: "fact", part: "result", factRefs: ["F9"] }),
      ]),
      ANSWER,
      FACTS,
      "classic",
    );
    expect(sentences[0]).toMatchObject({ source: "fact", factIds: ["fact-1"] });
    expect(sentences[1]!.source).toBe("gap");
  });

  it("makes any figure that is not in the quote or a cited fact a gap", () => {
    const { sentences } = cleanAnswerSentences(
      output([sentence({ text: "Setup time dropped by 70%.", part: "result", quote: "Setup time dropped a lot" })]),
      ANSWER,
      FACTS,
      "classic",
    );
    expect(sentences[0]).toMatchObject({ source: "gap", note: UNSOURCED_NUMBER_NOTE });
    expect(numbersIn("We cut $2M and 30% in 2 weeks")).toEqual(expect.arrayContaining(["2", "30"]));
  });

  it("lets a sentence from your answer use a figure you said elsewhere in it", () => {
    const answer = `${ANSWER} We went from 9 to 17 people.`;
    const { sentences } = cleanAnswerSentences(output([sentence({ text: "The team grew from 9 to 17.", part: "result", quote: "every team moved within the quarter" })]), answer, FACTS, "classic");
    expect(sentences[0]!.source).toBe("answer");
  });

  it("drops a part that does not belong to the methodology", () => {
    const { sentences } = cleanAnswerSentences(output([sentence({ text: "Every team moved within the quarter.", part: "headline", quote: "every team moved within the quarter" })]), ANSWER, FACTS, "classic");
    expect(sentences[0]!.part).toBeNull();
  });
});

describe("a cleanup as a best answer", () => {
  it("keeps facts cited and turns your words and Claude's additions into gaps or framing", () => {
    const lib = toLibrarySentences(
      [
        { text: "I met each lead.", source: "answer", part: "action", quote: "I met each lead separately", factIds: [], note: null },
        { text: "Setup fell from 40 to 12 minutes.", source: "fact", part: "result", quote: null, factIds: ["fact-1"], note: null },
        { text: "That mattered for every new hire.", source: "added", part: "situation", quote: null, factIds: [], note: "Links the parts." },
        { text: "Setup dropped by ___.", source: "gap", part: "result", quote: null, factIds: [], note: "Add the real figure." },
      ],
      "classic",
    );
    expect(lib[0]).toMatchObject({ factIds: [], gap: FROM_YOUR_ANSWER_GAP, framing: false });
    expect(lib[1]).toMatchObject({ factIds: ["fact-1"], gap: null });
    expect(lib[2]).toMatchObject({ framing: true, gap: "Links the parts." });
    expect(lib[3]).toMatchObject({ gap: "Add the real figure." });
    expect(lib.every((s) => s.part === undefined)).toBe(true);
  });

  it("counts words, fillers and sources before and after", () => {
    const stats = cleanupStats(ANSWER, [
      { text: "I met each lead on their own.", source: "answer", part: "action", quote: "x", factIds: [], note: null },
      { text: "Setup dropped by ___.", source: "gap", part: "result", quote: null, factIds: [], note: "n" },
    ]);
    expect(stats.fillersBefore).toBeGreaterThan(0);
    expect(stats.fillersAfter).toBe(0);
    expect(stats.wordsAfter).toBeLessThan(stats.wordsBefore);
    expect(stats).toMatchObject({ fromAnswer: 1, gaps: 1, added: 0, total: 2 });
  });
});

// ── Running it on a scored interview answer ──────────────────────────────────

const usage = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0 };
const behavioral = getRubric(loadRubrics(), "behavioral");

function fakeClient(answer: (feature: string, body: unknown) => unknown) {
  const parse = vi.fn(async (body: { system: { text: string }[] }) => {
    const text = JSON.stringify(body);
    const feature = text.includes("Rebuild") || text.includes("rebuild") ? "clean" : "score";
    return { stop_reason: "end_turn", parsed_output: answer(feature, body), model: "claude-opus-5-5", usage };
  });
  return { client: new ClaudeClient({ sdk: { beta: { messages: { parse } } } as unknown as Anthropic }), parse };
}

const question: ExtractionResult["questions"][number] = {
  question: "Tell me about a time you got several teams to agree on a decision.",
  verbatim: "Tell me about a time you got teams to agree?",
  answer: ANSWER,
  askedBy: "Priya Okafor",
  category: "behavioral",
  competencies: [],
  followUpOf: null,
  difficulty: 3,
  context: "We merged two regions last year.",
};

describe("Clean up with AI on a scored answer", () => {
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

  async function scoredAnswer(): Promise<string> {
    const id = await importSource(ctx, {
      title: "Fictional round with Fernbrook",
      kind: "transcript",
      text: `Priya: Tell me about a time you got teams to agree?\nSam: ${ANSWER}`,
      fileName: "round.md",
      company: "Fernbrook Logistics",
      role: "Operations Lead",
      interviewDate: "2026-10-01",
      interviewers: ["Priya Okafor"],
      consentConfirmed: true,
    });
    const extract = fakeClient(() => ({ interviewers: [], questions: [question] }));
    await runExtraction(ctx, extract.client, id);
    saveReview(
      ctx,
      id,
      prepareReview(ctx.database.db, id)!.map((r) => ({ include: true, text: r.extracted.question, category: r.extracted.category, askedBy: r.extracted.askedBy, mergeInto: null })),
    );
    const scorer = fakeClient(() => ({
      dimensions: behavioral.dimensions.map((d, i) => ({ key: d.key, score: i === 0 ? 2 : 4, rationale: i === 0 ? "Result needs a measure." : "Fine.", fix: "" })),
      redFlags: [],
    }));
    await scoreAllUnscored(ctx, scorer.client, loadRubrics());
    return listReviewable(ctx.database.db)[0]!.attemptId;
  }

  it("sends the answer, the scorer's fixes and verified facts only, stores the checked result and saves a draft", async () => {
    const { db } = ctx.database;
    const verified = addFact(db, { text: FACTS[0]!.text, type: "metric" });
    const unverified = addFact(db, { text: "An unverified claim about Quillon Analytics", type: "achievement" });
    updateFact(db, unverified, { text: "An unverified claim about Quillon Analytics", type: "achievement", verified: false });
    const attemptId = await scoredAnswer();

    const { client, parse } = fakeClient(() => ({
      sentences: [
        { text: "Our three regional teams each ran demos their own way.", source: "answer", part: "situation", quote: "three regional teams at Halcyon Freight each ran demos", factRefs: [], note: null },
        { text: "I met each lead on their own.", source: "answer", part: "action", quote: "I met each lead separately", factRefs: [], note: null },
        { text: "Setup fell from 40 to 12 minutes.", source: "fact", part: "result", quote: null, factRefs: ["F1"], note: null },
        { text: "Win rates rose 25%.", source: "added", part: "result", quote: null, factRefs: [], note: "A closing line." },
      ],
      keyPoints: [{ point: "Three teams, three setups", used: true, detail: "Situation" }],
      changes: ["Put it in STAR order."],
    }));
    const stored = await runCleanup(db, client, loadRubrics(), attemptId, "classic");
    const sent = JSON.stringify(parse.mock.calls[0]![0]);
    expect(sent).toContain("Result needs a measure.");
    expect(sent).toContain("40 minutes to 12 minutes");
    expect(sent).not.toContain("Quillon");
    expect(stored.sentences.map((s) => s.source)).toEqual(["answer", "answer", "fact", "gap"]);
    expect(stored.sentences[2]!.factIds).toEqual([verified]);
    expect(getCleanup(db, attemptId, "classic")?.changes).toEqual(["Put it in STAR order."]);
    expect(getCleanup(db, attemptId, "demo")).toBeNull();

    // A second run replaces the first: one stored cleanup per answer and method.
    await runCleanup(db, client, loadRubrics(), attemptId, "classic");
    expect(listReviewable(db)[0]!.answer).toBe(ANSWER);

    const entryId = saveCleanupToLibrary(db, attemptId, "classic");
    const questionId = db.select().from(attempts).all().find((a) => a.id === attemptId)!.questionId;
    expect(slotFor(db, questionId, "classic")).toEqual({ id: entryId, status: "draft" });
  });

  it("refuses a short answer and saving before a cleanup exists", async () => {
    const { db } = ctx.database;
    const attemptId = await scoredAnswer();
    expect(() => saveCleanupToLibrary(db, attemptId, "demo")).toThrow(CleanupError);
    await expect(runCleanup(db, fakeClient(() => ({})).client, loadRubrics(), "missing", "classic")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
