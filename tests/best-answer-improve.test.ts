import type Anthropic from "@anthropic-ai/sdk";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClaudeClient } from "@/lib/ai/client";
import { flagUnbackedNumbers, UNBACKED_NUMBER_GAP } from "@/lib/ai/improve-answer";
import { AppRuntime } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import type { AppDatabase } from "@/lib/db/client";
import { answerLibrary, facts, libraryProposals, questions, type CitedSentence } from "@/lib/db/schema";
import { confirmSentence, dropSentence, fillGapWithFact, fillGapWithNewFact, listGaps } from "@/lib/services/best-answer-gaps";
import { acceptProposal, discardProposal, getProposal, runProposal } from "@/lib/services/best-answer-proposals";
import { updateLibraryAnswer } from "@/lib/services/library";
import { addFact } from "@/lib/services/profile";
import { canBeFraming } from "@/lib/text/framing";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: no real companies, people or interviews.
const usage = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0 };
const s = (text: string, over: Partial<CitedSentence> = {}): CitedSentence => ({ text, factIds: [], gap: null, framing: false, ...over });

type Body = { system: { text: string }[]; messages: { content: string }[] };

function fakeClient(sentences: unknown[]) {
  const bodies: Body[] = [];
  const parse = vi.fn(async (body: Body) => {
    bodies.push(body);
    return { stop_reason: "end_turn", model: "synthetic", usage, parsed_output: { sentences } };
  });
  return { client: new ClaudeClient({ sdk: { beta: { messages: { parse } } } as unknown as Anthropic }), bodies };
}

describe("improving a best answer", () => {
  let cleanup: () => void;
  let runtime: AppRuntime;
  let db: AppDatabase;
  let verified: string;
  let unverified: string;
  let entryId: string;

  const answer = () => db.select().from(answerLibrary).where(eq(answerLibrary.id, entryId)).get()!;

  beforeEach(async () => {
    let dir: string;
    ({ dir, cleanup } = makeTempDir());
    runtime = new AppRuntime(loadConfig({ CALLBACKIQ_DATA_DIR: dir }));
    await runtime.setup(PASSPHRASE, FAST_KDF);
    db = runtime.require().database.db;
    verified = addFact(db, { type: "metric", text: "Cut dispute time from 9 to 4 days at Halcyon Freight" });
    unverified = db.insert(facts).values({ type: "achievement", text: "Ran weekly win reviews with product and sales", verified: false }).returning({ id: facts.id }).get().id;
    const questionId = db.insert(questions).values({ text: "Tell me about a deal you turned around.", category: "behavioral" }).returning({ id: questions.id }).get().id;
    entryId = db
      .insert(answerLibrary)
      .values({
        questionId,
        methodology: "classic",
        status: "draft",
        answer: [
          s("I cut dispute time from 9 to 4 days.", { factIds: [verified] }),
          s("I ran weekly win reviews with product and sales.", { gap: "who took part" }),
          s("We won ___ of the deals.", { gap: "the win rate" }),
        ],
      })
      .returning({ id: answerLibrary.id })
      .get().id;
  });
  afterEach(() => {
    runtime.lock();
    cleanup();
  });

  it("lists each gap with a plain ask and the profile facts that may back it", () => {
    const gaps = listGaps(db, answer().answer);
    expect(gaps.map((g) => [g.n, g.index, g.ask])).toEqual([[1, 1, "Who took part"], [2, 2, "The win rate"]]);
    expect(gaps[0]!.suggestions).toEqual([{ id: unverified, text: "Ran weekly win reviews with product and sales", verified: false }]);
  });

  it("asks again when a cited fact is no longer verified", () => {
    db.update(facts).set({ verified: false }).where(eq(facts.id, verified)).run();
    expect(listGaps(db, answer().answer)[0]).toMatchObject({ index: 0, ask: expect.stringContaining("no longer verified"), suggestions: [expect.objectContaining({ id: verified })] });
  });

  it("verifies and cites a profile fact, and saves a typed one", () => {
    expect(fillGapWithFact(db, { entryId, index: 1, sentence: "I ran weekly win reviews with product and sales." }, unverified)).toBe(1);
    expect(db.select().from(facts).where(eq(facts.id, unverified)).get()?.verified).toBe(true);
    const last = { entryId, index: 2, sentence: "We won ___ of the deals." };
    const before = db.select().from(facts).all().length;
    expect(() => fillGapWithNewFact(db, last, "Won 60% of late-stage deals")).toThrow(/___/);
    // A refused fix leaves no fact behind.
    expect(db.select().from(facts).all()).toHaveLength(before);
    expect(fillGapWithNewFact(db, last, "Won 60% of late-stage deals", "We won 60% of the deals.")).toBe(0);
    expect(answer().answer[2]).toMatchObject({ text: "We won 60% of the deals.", gap: null });
    expect(answer().status).toBe("draft");
  });

  it("saves the sentence itself as the fact, corrected or not, and never twice", () => {
    const review = { entryId, index: 1, sentence: "I ran weekly win reviews with product and sales." };
    expect(() => confirmSentence(db, review, "  ")).toThrow();
    expect(answer().answer[1]!.gap).toBe("who took part");
    expect(confirmSentence(db, review, "I ran weekly win reviews\r\nwith sales.")).toBe(1);
    const saved = db.select().from(facts).where(eq(facts.text, "I ran weekly win reviews with sales.")).all();
    expect(saved).toMatchObject([{ verified: true, type: "other" }]);
    expect(answer().answer[1]).toMatchObject({ text: "I ran weekly win reviews with sales.", factIds: [saved[0]!.id], gap: null });

    const rate = { entryId, index: 2, sentence: "We won ___ of the deals." };
    const before = db.select().from(facts).all().length;
    expect(() => confirmSentence(db, rate, rate.sentence)).toThrow(/___/);
    expect(db.select().from(facts).all()).toHaveLength(before);
    addFact(db, { type: "metric", text: "We won 60% of the deals." });
    expect(confirmSentence(db, rate, "We won 60% of the deals.")).toBe(0);
    expect(db.select().from(facts).all()).toHaveLength(before + 1);
  });

  it("drops a sentence, and refuses a fix aimed at one that moved", () => {
    expect(dropSentence(db, { entryId, index: 1, sentence: "I ran weekly win reviews with product and sales." })).toBe(1);
    expect(() => dropSentence(db, { entryId, index: 1, sentence: "I ran weekly win reviews with product and sales." })).toThrow(/changed/);
    expect(answer().answer).toHaveLength(2);
  });

  it("keeps a gap on a cited sentence the edit didn't touch, and clears it when the facts change", () => {
    const flagged = s("I cut it to 3 days.", { factIds: [verified], gap: UNBACKED_NUMBER_GAP });
    db.update(answerLibrary).set({ answer: [flagged] }).where(eq(answerLibrary.id, entryId)).run();
    const edit = { text: flagged.text, factIds: [verified], gap: flagged.gap, framing: false, part: null };
    expect(updateLibraryAnswer(db, entryId, [edit]).gaps).toBe(1);
    expect(updateLibraryAnswer(db, entryId, [{ ...edit, text: "I cut it to 4 days." }]).gaps).toBe(0);
  });

  it("flags a figure the cited fact doesn't have, in digits or words", () => {
    const list = [{ id: "a", type: "metric" as const, text: "Led twelve engineers across 3 regions" }];
    const said = (text: string) => flagUnbackedNumbers([s(text, { factIds: ["a"] })], list)[0]!.gap;
    expect(said("I led 12 engineers.")).toBeNull();
    expect(said("I led twenty engineers.")).toBe(UNBACKED_NUMBER_GAP);
    expect(said("I led 15 engineers.")).toBe(UNBACKED_NUMBER_GAP);
    expect(said("One team, three regions.")).toBeNull();
  });

  it("cleans up into a version to compare, and replaces nothing until it is used", async () => {
    const was = answer().answer;
    const { client, bodies } = fakeClient([
      { text: "I cut dispute time from 9 to 4 days.", factRefs: ["F1"], gap: null, framing: false, part: null },
      { text: "We won 70% of the deals.", factRefs: ["F1"], gap: null, framing: false, part: null },
    ]);
    expect(await runProposal(db, client, entryId, "clean")).toBe(1);
    const sent = JSON.stringify(bodies[0]);
    expect(sent).toContain("still missing: the win rate");
    expect(sent).not.toContain("Ran weekly win reviews");
    expect(answer().answer).toEqual(was);
    expect(getProposal(db, entryId)).toMatchObject({ kind: "clean", gaps: 1, read: { facts: 1, own: null, job: null }, lines: [{ source: "you" }, { source: "gap" }] });
    db.update(answerLibrary).set({ status: "verified" }).where(eq(answerLibrary.id, entryId)).run();
    expect(acceptProposal(db, entryId)).toBe(1);
    expect(answer()).toMatchObject({ id: entryId, status: "draft" });
    expect(answer().answer).toHaveLength(2);
    expect(getProposal(db, entryId)).toBeNull();
    expect(() => acceptProposal(db, entryId)).toThrow(/Run it again/);
  });

  it("keeps one waiting version per answer, and removes it with Keep mine or with the answer", async () => {
    const { client } = fakeClient([{ text: "I cut dispute time from 9 to 4 days.", factRefs: ["F1"], gap: null, framing: false, part: null }]);
    await runProposal(db, client, entryId, "clean");
    await runProposal(db, client, entryId, "best");
    expect(db.select().from(libraryProposals).all()).toMatchObject([{ kind: "best" }]);
    discardProposal(db, entryId);
    expect(getProposal(db, entryId)).toBeNull();
    await runProposal(db, client, entryId, "best");
    db.delete(answerLibrary).where(eq(answerLibrary.id, entryId)).run();
    expect(db.select().from(libraryProposals).all()).toEqual([]);
  });

  it("runs only with verified facts", async () => {
    db.update(facts).set({ verified: false }).run();
    const { client, bodies } = fakeClient([]);
    await expect(runProposal(db, client, entryId, "best")).rejects.toThrow(/no verified facts/);
    expect(bodies).toHaveLength(0);
  });

  it("knows which sentences can go without proof", () => {
    expect(canBeFraming("Here is how I did it.")).toBe(true);
    expect(canBeFraming("I led 12 people.")).toBe(false);
  });
});
