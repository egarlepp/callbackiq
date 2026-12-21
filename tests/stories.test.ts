import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ClaudeClient } from "@/lib/ai/client";
import { cleanDraftOutcome, draftStoriesInput, MIN_STORY_WORDS } from "@/lib/ai/draft-stories";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { answerLibrary, facts, questions, stories, storyDrafts, type CitedSentence } from "@/lib/db/schema";
import { addFact } from "@/lib/services/profile";
import {
  applyDraftFit,
  createStory,
  deleteStory,
  draftableAnswers,
  linkAnswerToStory,
  listStoryDrafts,
  listStoryLibrary,
  runStoryDrafts,
  saveDraftAsStory,
  storyFromFact,
  storyHealth,
  updateStory,
} from "@/lib/services/stories";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

describe("story health", () => {
  const star = (o: Partial<Record<"situation" | "task" | "action" | "result", string>>) => ({ situation: "", task: "", action: "", result: "", ...o });
  it("reads complete, no number, missing parts and only a title", () => {
    expect(storyHealth(star({ situation: "s", task: "t", action: "a", result: "Win rate up 17 points" })).health).toBe("complete");
    expect(storyHealth(star({ situation: "s", task: "t", action: "a", result: "The team was happier" }))).toMatchObject({ health: "no-number", label: "No number in the result" });
    expect(storyHealth(star({ situation: "s", result: "3x" }))).toMatchObject({ health: "missing", missing: ["Task", "Action"], label: "No task, action yet" });
    expect(storyHealth(star({}))).toMatchObject({ health: "thin", label: "Only a title so far" });
  });
});

describe("draft stories prompt", () => {
  const ctx = {
    answers: [
      { question: "Tell me about a pilot you saved.", text: "At Fernbrook a pilot stalled…" },
      { question: "How do you coach?", text: "I coached an SE…" },
    ],
    stories: [{ title: "Coached an SE to top quartile", headline: null }],
    achievements: ["Rescued a stalled pilot in three weeks"],
    competencies: ["Coaching", "Pilot execution"],
  };

  it("numbers answers, stories and achievements", () => {
    const input = draftStoriesInput(ctx);
    expect(input).toContain('<answer number="1">');
    expect(input).toContain("0. Coached an SE to top quartile");
    expect(input).toContain("0. Rescued a stalled pilot in three weeks");
  });

  it("drops out-of-range numbers, answers used twice, and unknown competencies", () => {
    const out = cleanDraftOutcome(
      {
        fitsExisting: [{ answer: 1, story: 0 }, { answer: 1, story: 0 }, { answer: 5, story: 0 }],
        stories: [
          { title: "Saved the stalled pilot", headline: "I saved it.", situation: "s", task: "t", action: "a", result: "Signed in 3 weeks", answers: [0, 1, 9], achievements: [0, 4], newAchievement: "", competencies: ["pilot EXECUTION", "Hiring"] },
          { title: "Uses only a taken answer", headline: "", situation: "", task: "", action: "", result: "", answers: [1], achievements: [], newAchievement: "x", competencies: [] },
        ],
      },
      ctx,
    );
    expect(out.fits).toEqual([{ answerIndex: 1, storyIndex: 0 }]);
    expect(out.stories).toHaveLength(1);
    expect(out.stories[0]).toMatchObject({ answerIndexes: [0], achievementIndexes: [0], newAchievement: null, competencies: ["Pilot execution"] });
  });
});

describe("stories", () => {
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

  const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(" ");
  const addAnswer = (question: string, text: string) => {
    const { db } = ctx.database;
    const qid = db.insert(questions).values({ text: question, category: "behavioral" }).returning({ id: questions.id }).get().id;
    const answer: CitedSentence[] = [{ text, factIds: [], gap: null, framing: false }];
    return db.insert(answerLibrary).values({ questionId: qid, answer }).returning({ id: answerLibrary.id }).get().id;
  };

  it("creates, edits, links and deletes a story without touching the answers", () => {
    const { db } = ctx.database;
    const fact = addFact(db, { type: "achievement", text: "Grew the team from 9 to 17 engineers." });
    const entry = addAnswer("Tell me about hiring.", "I grew the team.");
    const id = storyFromFact(db, fact);
    expect(db.select().from(stories).where(eq(stories.id, id)).get()).toMatchObject({ title: "Grew the team from 9 to 17 engineers", factIds: [fact] });
    updateStory(db, id, { title: "Grew the team", result: "9 to 17", competencies: ["Hiring", "hiring "], factIds: [fact, "gone"] });
    linkAnswerToStory(db, entry, id);
    const lib = listStoryLibrary(db);
    expect(lib.stories[0]).toMatchObject({ title: "Grew the team", competencies: ["Hiring"], facts: [{ id: fact }], answers: [{ entryId: entry }] });
    expect(lib.achievements[0]).toMatchObject({ id: fact, inStory: true });
    deleteStory(db, id);
    expect(db.select().from(answerLibrary).where(eq(answerLibrary.id, entry)).get()).toMatchObject({ storyId: null });
    expect(() => linkAnswerToStory(db, entry, id)).toThrow("Story not found");
    expect(() => createStory(db, { title: "x" })).toThrow();
  });

  it("drafts from long answers only, then saves, points and discards proposals", async () => {
    const { db } = ctx.database;
    const known = addFact(db, { type: "achievement", text: "Rescued a stalled pilot in three weeks." });
    const existing = createStory(db, { title: "Coached an SE to top quartile" });
    const long1 = addAnswer("Tell me about a pilot you saved.", words(MIN_STORY_WORDS));
    const long2 = addAnswer("How do you coach?", words(MIN_STORY_WORDS + 5));
    addAnswer("What's your style?", "Servant leadership.");
    expect(draftableAnswers(db)).toMatchObject({ tooShort: 1, linked: 0 });

    let seen = "";
    const client = {
      async generateStructured(req: { input: string; feature: string }) {
        expect(req.feature).toBe("draft-stories");
        seen = req.input;
        const pilot = req.input.indexOf("pilot you saved") < req.input.indexOf("How do you coach") ? 0 : 1;
        return {
          data: {
            stories: [{ title: "Saved the stalled pilot", headline: "", situation: "s", task: "t", action: "a", result: "Signed in 3 weeks", answers: [pilot], achievements: [0], newAchievement: "Signed a top-10 carrier", competencies: [] }],
            fitsExisting: [{ answer: 1 - pilot, story: 0 }],
          },
          model: "test",
          usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0 },
        };
      },
    } as unknown as ClaudeClient;

    expect(await runStoryDrafts(db, client)).toEqual({ sent: 2, proposed: 1, fits: 1 });
    expect(seen).not.toContain("Servant leadership");
    const drafts = listStoryDrafts(db);
    const proposal = drafts.find((d) => !d.fitsStory)!;
    const fit = drafts.find((d) => d.fitsStory)!;
    expect(proposal).toMatchObject({ facts: [{ id: known }], answers: [{ entryId: long1 }] });
    expect(fit).toMatchObject({ fitsStory: { id: existing }, answers: [{ entryId: long2 }] });

    const storyId = saveDraftAsStory(db, proposal.id);
    const saved = db.select().from(stories).where(eq(stories.id, storyId)).get()!;
    expect(saved.factIds).toHaveLength(2);
    const added = db.select().from(facts).where(eq(facts.text, "Signed a top-10 carrier")).get();
    expect(added).toMatchObject({ type: "achievement", verified: false });
    expect(db.select().from(answerLibrary).where(eq(answerLibrary.id, long1)).get()?.storyId).toBe(storyId);

    expect(applyDraftFit(db, fit.id)).toBe(existing);
    expect(db.select().from(answerLibrary).where(eq(answerLibrary.id, long2)).get()?.storyId).toBe(existing);
    expect(db.select().from(storyDrafts).all()).toHaveLength(0);
    expect(draftableAnswers(db)).toMatchObject({ sendable: [], linked: 2 });
    await expect(runStoryDrafts(db, client)).rejects.toThrow("No best answer");
  });
});
