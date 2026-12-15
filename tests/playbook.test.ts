import type Anthropic from "@anthropic-ai/sdk";
import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClaudeClient } from "@/lib/ai/client";
import { applyLinks, resolveLinks, type LinkOutput } from "@/lib/ai/link-facts";
import { DEFAULT_GAP } from "@/lib/ai/suggest-answer";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { answerLibrary, facts, questions, sourceDocuments } from "@/lib/db/schema";
import { LiteralSyntaxError, readLiteral } from "@/lib/ingest/js-literal";
import {
  guessCategory,
  isPlaybookHtml,
  matchUpgradeQuestion,
  needsDetail,
  needsTailoring,
  parsePlaybookHtml,
  PlaybookFormatError,
  splitRounds,
  splitSentences,
  splitSpoken,
} from "@/lib/ingest/playbook";
import { filterOptions, listQuestions, setQuestionTags } from "@/lib/services/bank";
import { addLesson, deleteLesson, listLessons, updateLesson } from "@/lib/services/lessons";
import {
  getAnswerImport,
  linkImportedAnswers,
  listLibrary,
  saveAnswerImport,
  storePlaybookDocument,
  updateLibraryAnswer,
  verifyLibraryAnswer,
} from "@/lib/services/library";
import { pickRandomQuestion, type BankRow } from "@/lib/services/overview";
import { addFact } from "@/lib/services/profile";
import { getPracticeTimer, setPracticeTimer } from "@/lib/services/settings";
import { candidatesFor } from "@/lib/services/practice";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

const FIXTURE = readFileSync("fixtures/playbook/fictional-playbook.html", "utf8");

describe("JavaScript literal reader", () => {
  it("reads objects, arrays, all three quote styles, numbers, comments and trailing commas", () => {
    const src = "{a:`x \\` y`, 'b': \"q\\\"\", c:[1, -2.5, true, null,], /* note */ d:{e:'\\u0041'}, // end\n}";
    expect(readLiteral(src).value).toEqual({ a: "x ` y", b: 'q"', c: [1, -2.5, true, null], d: { e: "A" } });
  });

  it("stops after the literal and reports where", () => {
    const { value, end } = readLiteral("  [1,2];\nconst x = 1;");
    expect(value).toEqual([1, 2]);
    expect(end).toBe(7);
  });

  it.each([
    ["template expressions", "{a:`${process.exit()}`}"],
    ["function calls", "{a:fetch('x')}"],
    ["bare names", "{a:window}"],
    ["arrow functions", "{a:()=>1}"],
    ["unclosed strings", "{a:'open}"],
  ])("never runs code: rejects %s", (_, src) => {
    expect(() => readLiteral(src)).toThrow(LiteralSyntaxError);
  });

  it("ignores __proto__ keys", () => {
    const v = readLiteral('{"__proto__":{"polluted":true},ok:1}').value as Record<string, unknown>;
    expect(v).toEqual({ ok: 1 });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("caps nesting", () => {
    expect(() => readLiteral("[".repeat(100) + "]".repeat(100))).toThrow(/deeply/);
  });
});

describe("playbook text helpers", () => {
  it("separates the spoken answer from the coaching note after it", () => {
    expect(splitSpoken(`"I did it. Then more." Keep it short.`)).toEqual({ spoken: "I did it. Then more.", note: "Keep it short." });
    expect(splitSpoken("Always have three.")).toEqual({ spoken: "Always have three.", note: "" });
  });

  it("splits sentences but never inside a placeholder", () => {
    expect(splitSentences("I grew it from 6 to 14. [Tailor: one line. Two lines.] Done 'here.' Then $5M.")).toEqual([
      "I grew it from 6 to 14.",
      "[Tailor: one line. Two lines.]",
      "Done 'here.'",
      "Then $5M.",
    ]);
  });

  it("splits joint rounds and keeps the rest as written", () => {
    expect(splitRounds("Hiring manager and executive rounds")).toEqual(["Hiring manager round", "Executive round"]);
    expect(splitRounds("SE team panel")).toEqual(["SE team panel"]);
    expect(splitRounds(undefined)).toEqual([]);
  });

  it("guesses a question type from the wording and the theme", () => {
    expect(guessCategory("What questions do you have for me?", "Motivation and fit")).toBe("closing");
    expect(guessCategory("Why this company?", "Motivation and fit")).toBe("motivation");
    expect(guessCategory("Tell me about a time you failed.", "Leadership")).toBe("behavioral");
    expect(guessCategory("What would you prioritize in your first 90 days?", "Strategy")).toBe("situational");
    expect(guessCategory("How deep should a VP go?", "Technical depth and product")).toBe("technical");
  });

  it("tells detail placeholders from tailoring placeholders", () => {
    expect(needsDetail(["We cut it by [Your detail: X%]."])).toBe(true);
    expect(needsTailoring(["We cut it by [Your detail: X%]."])).toBe(false);
    expect(needsTailoring(["[Tailor: why them.]"])).toBe(true);
    expect(needsTailoring(["Three reasons: [the product]."])).toBe(true);
    expect(needsDetail(["All filled in."])).toBe(false);
  });
});

describe("playbook HTML reader", () => {
  it("reads the fictional playbook's themes, rounds, answers and coaching notes", () => {
    expect(isPlaybookHtml(FIXTURE)).toBe(true);
    const pb = parsePlaybookHtml(FIXTURE);
    expect(pb.title).toBe("Fictional SE Leader Playbook");
    expect(pb.questions.map((q) => [q.question, q.theme, q.askedIn, q.category])).toEqual([
      ["Tell me about yourself.", "Motivation and fit", ["Every round"], "motivation"],
      ["Why this company, and why this role now?", "Motivation and fit", ["Executive round", "Sales round"], "motivation"],
      ["What questions do you have for me?", "Motivation and fit", ["Every interviewer"], "closing"],
      ["How do you know when someone isn't working out?", "Leadership and hiring", ["Leadership round"], "behavioral"],
      ["What would you prioritize in your first 30, 60 and 90 days?", "Leadership and hiring", ["Final round"], "situational"],
      ["Tell me about a deal you lost, where the lesson became a rule.", "Stories to tell", ["Behavioral"], "behavioral"],
    ]);

    const about = pb.questions[0]!;
    expect(about.classic.map((s) => s.text)).toEqual([
      "I build solutions engineering teams that win technical deals.",
      "At Halcyon Freight I grew the team from 6 to 14 engineers.",
      "[Tailor: one line on why this company.]",
    ]);
    // Nothing arrives linked to a fact: claims are gaps, placeholders say what to fill in.
    expect(about.classic[0]).toMatchObject({ factIds: [], gap: DEFAULT_GAP, framing: false });
    expect(about.classic[2]?.gap).toBe("Tailor for each company: one line on why this company.");
    expect(about.demo?.map((s) => s.part)).toEqual(["headline", "proof", "handoff"]);
    expect(about.tips).toEqual(["Stop at 60 seconds.", "Skip the early-career history unless they ask."]);
    expect(pb.questions[1]!.demo).toBeNull();

    const story = pb.questions[5]!;
    expect(story.classic.map((s) => s.text)).toContain("I own that one.");
    expect(story.classic.at(-1)?.text).toBe("[Callback: tie it to their own loss reasons.]");
    expect(story.classic.find((s) => s.text.includes("Trial win rate"))?.gap).toBe("Your detail: X%");
    expect(story.tips).toContain("My part: Say \"I,\" not \"the rep\"");
    // The Demo version leads with the headline, checks in after the lesson, skips the result and ends on the callback.
    const demo = story.demo!;
    expect(demo[0]).toMatchObject({ part: "headline" });
    expect(demo.map((s) => s.text)).not.toContain("Trial win rate rose from [Your detail: X%] to [Your detail: Y%].");
    const lesson = demo.findIndex((s) => s.text === "A technical win does not create budget.");
    expect(demo[lesson + 1]).toMatchObject({ part: "handoff", text: "I can walk through the rule, or what it changed." });
    expect(demo.at(-1)).toMatchObject({ part: "handoff", text: "[Callback: tie it to their own loss reasons.]" });
    expect(demo.find((s) => s.text.startsWith("So every trial"))?.part).toBe("proof");
  });

  it("rejects pages without playbook data, or with code where the data should be", () => {
    expect(isPlaybookHtml("<html><body>Hi</body></html>")).toBe(false);
    expect(() => parsePlaybookHtml("<html><body>Hi</body></html>")).toThrow(PlaybookFormatError);
    expect(() => parsePlaybookHtml("<script>const DATA = loadEverything();</script>")).toThrow(PlaybookFormatError);
    expect(() => parsePlaybookHtml("<script>const DATA = {sections:[{title:`x`, qs:[{q:`${alert(1)}`}]}]};</script>")).toThrow(PlaybookFormatError);
    expect(() => parsePlaybookHtml("<script>const DATA = {sections:[]};</script>")).toThrow(PlaybookFormatError);
  });
});

describe("playbook import", () => {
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

  const importAll = async (html = FIXTURE) => {
    const docId = await storePlaybookDocument(ctx, { title: "", fileName: "playbook.html" }, Buffer.from(html, "utf8"));
    const review = getAnswerImport(ctx.database.db, docId)!;
    const decisions = review.items.map((i) => ({ index: i.index, include: true, target: "matched" as const, category: i.category, replace: false }));
    return { docId, review, result: saveAnswerImport(ctx.database.db, docId, decisions) };
  };

  it("stores the page encrypted, goes straight to review and saves Classic and Demo drafts with tags", async () => {
    const { db } = ctx.database;
    const { docId, review, result } = await importAll();
    const doc = db.select().from(sourceDocuments).where(eq(sourceDocuments.id, docId)).get()!;
    expect(doc).toMatchObject({ kind: "answers", format: "html", title: "Fictional SE Leader Playbook", status: "reviewed" });
    expect(review.reader).toBe("playbook");
    expect(review.items).toHaveLength(6);
    expect(review.items[0]).toMatchObject({ theme: "Motivation and fit", askedIn: ["Every round"], existing: null });
    // 6 Classic answers + 2 Demo answers.
    expect(result).toMatchObject({ saved: 8, skipped: 0, facts: 0, lessons: 0, upgrades: 0 });

    const about = db.select().from(questions).where(eq(questions.text, "Tell me about yourself.")).get()!;
    expect(about).toMatchObject({ isSynthetic: true, theme: "Motivation and fit", askedIn: ["Every round"], category: "motivation" });
    expect(about.tip).toBe("Stop at 60 seconds.\nSkip the early-career history unless they ask.");
    const slots = db.select().from(answerLibrary).where(eq(answerLibrary.questionId, about.id)).all();
    expect(slots.map((s) => [s.methodology, s.status, s.origin]).sort()).toEqual([
      ["classic", "draft", "imported"],
      ["demo", "draft", "imported"],
    ]);
    expect(slots.find((s) => s.methodology === "demo")?.answer[0]?.part).toBe("headline");
    expect(listLibrary(db).every((e) => e.status === "draft")).toBe(true);
  });

  it("matches questions already in the bank on re-import instead of adding duplicates, and keeps verified answers", async () => {
    const { db } = ctx.database;
    await importAll();
    const before = db.select().from(questions).all().length;
    const why = db.select().from(questions).where(eq(questions.text, "Why this company, and why this role now?")).get()!;
    const entry = db.select().from(answerLibrary).where(eq(answerLibrary.questionId, why.id)).get()!;
    // Fill the placeholders in and verify the answer, as the user would.
    updateLibraryAnswer(db, entry.id, [{ text: "This is the role I want.", factIds: [], gap: null, framing: true, part: null }]);
    verifyLibraryAnswer(db, entry.id);

    const newer = FIXTURE.replace("src:`Executive and sales rounds`", "src:`SE team panel`").replace("Have a crisp thesis ready.", "Updated.");
    const { review, result } = await importAll(newer);
    expect(review.items.every((i) => i.matchedQuestion !== null)).toBe(true);
    expect(review.items[1]?.existing).toBe("verified");
    expect(db.select().from(questions).all()).toHaveLength(before);
    expect(result.skipped).toBe(1);
    expect(db.select().from(answerLibrary).where(eq(answerLibrary.id, entry.id)).get()?.status).toBe("verified");
    // Rounds add up across copies of the playbook.
    expect(db.select().from(questions).where(eq(questions.id, why.id)).get()?.askedIn).toEqual(["Executive round", "Sales round", "SE team panel"]);
  });

  it("filters the bank and practice by theme, round, missing detail and tailoring, and searches answers", async () => {
    const { db } = ctx.database;
    await importAll();
    const texts = (f: Parameters<typeof listQuestions>[1]) => listQuestions(db, f).map((q) => q.text);

    expect(filterOptions(db).themes).toEqual(["Motivation and fit", "Leadership and hiring", "Stories to tell"]);
    expect(filterOptions(db).askedIn).toContain("Final round");
    expect(texts({ theme: "Stories to tell" })).toEqual(["Tell me about a deal you lost, where the lesson became a rule."]);
    expect(texts({ askedIn: "Executive round" })).toEqual(["Why this company, and why this role now?"]);
    expect(texts({ needsDetail: true })).toEqual([
      "How do you know when someone isn't working out?",
      "Tell me about a deal you lost, where the lesson became a rule.",
    ]);
    expect(texts({ tailor: true })).toEqual([
      "Tell me about yourself.",
      "Why this company, and why this role now?",
      "Tell me about a deal you lost, where the lesson became a rule.",
    ]);
    expect(texts({ search: "orchard robotics" })).toEqual(["How do you know when someone isn't working out?"]);

    // Filling in the detail clears the flag.
    const q = db.select().from(questions).where(eq(questions.text, "How do you know when someone isn't working out?")).get()!;
    const entry = db.select().from(answerLibrary).where(eq(answerLibrary.questionId, q.id)).get()!;
    updateLibraryAnswer(db, entry.id, [{ text: "I coached three engineers back on track.", factIds: [], gap: null, framing: false, part: null }]);
    expect(texts({ needsDetail: true })).toEqual(["Tell me about a deal you lost, where the lesson became a rule."]);

    expect(candidatesFor(db, { theme: "Leadership and hiring" }, new Set()).map((c) => c.questionId)).toHaveLength(2);
  });
});

// ── Playbook extras ─────────────────────────────────────────────────────────

describe("playbook extras", () => {
  it("reads proof points, lessons and answer upgrades", () => {
    const pb = parsePlaybookHtml(FIXTURE);
    expect(pb.proof).toEqual([
      { label: "Team growth", text: "6 to 14 engineers at Halcyon Freight", isNew: true },
      { label: "Recognition", text: "Named field leader of the year at Orchard Robotics", isNew: false },
    ]);
    expect(pb.lessons.map((l) => l.title)).toEqual(["Technical depth decides close calls.", "Lock your numbers."]);
    expect(pb.upgrades[0]).toEqual({
      question: "Tell me about yourself",
      askedIn: ["Every round"],
      whatHappened: "Ran past three minutes with early-career history",
      stronger: "Lead with the win rate, then the team growth, and stop at 60 seconds",
    });
  });

  it("matches an upgrade to the question that holds most of its words", () => {
    const qs = ["How did you get up to speed on the Acme offerings? Tell me about some of them.", "What motivates you?"];
    expect(matchUpgradeQuestion("Tell me about the Acme offerings", qs)).toBe(0);
    expect(matchUpgradeQuestion("What motivates you", qs)).toBe(1);
    expect(matchUpgradeQuestion("Their business numbers", qs)).toBe(-1);
  });

  it("resolves fact links by alias and never touches wording", () => {
    const facts = [
      { id: "f-team", type: "metric", text: "Grew the team from 6 to 14." },
      { id: "f-award", type: "achievement", text: "Field leader of the year." },
    ];
    const links = resolveLinks(
      { answers: [{ key: "A1", sentences: [{ index: 0, factRefs: ["f1", "F9"] }, { index: 1, factRefs: [] }, { index: 7, factRefs: ["F2"] }] }, { key: "ZZ", sentences: [] }] },
      facts,
      [{ key: "A1", question: "Q", sentences: ["I grew it.", "[Your detail: X]"] }],
    );
    expect([...links.keys()]).toEqual(["A1"]);
    expect(links.get("A1")).toEqual(new Map([[0, ["f-team"]]]));
    const s = (text: string) => ({ text, factIds: [], gap: "old", framing: false });
    const applied = applyLinks([s("I grew it."), s("From [Your detail: X] to 14.")], new Map([[0, ["f-team"]], [1, ["f-team"]]]));
    expect(applied.linked).toBe(2);
    expect(applied.sentences[0]).toEqual({ text: "I grew it.", factIds: ["f-team"], gap: null, framing: false });
    // A placeholder still needs filling in, so its gap stays.
    expect(applied.sentences[1]?.gap).toBe("old");
  });

  it("picks a never-practiced question first, then one due for review", () => {
    const row = (id: string, status: "new" | "due" | "practiced") => ({ id, progress: { status } }) as unknown as BankRow;
    expect(pickRandomQuestion([row("a", "practiced"), row("b", "due"), row("c", "new")], () => 0.99)?.id).toBe("c");
    expect(pickRandomQuestion([row("a", "practiced"), row("b", "due")], () => 0)?.id).toBe("b");
    expect(pickRandomQuestion([row("a", "practiced")], () => 0.5)?.id).toBe("a");
    expect(pickRandomQuestion([])).toBeNull();
  });
});

describe("playbook extras import", () => {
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

  const importWith = async (extras: { proof?: boolean; lessons?: boolean; upgrades?: boolean }, includeAnswers = true) => {
    const docId = await storePlaybookDocument(ctx, { title: "", fileName: "playbook.html" }, Buffer.from(FIXTURE, "utf8"));
    const review = getAnswerImport(ctx.database.db, docId)!;
    const decisions = review.items.map((i) => ({ index: i.index, include: includeAnswers, target: "matched" as const, category: i.category, replace: false }));
    return { docId, review, result: saveAnswerImport(ctx.database.db, docId, decisions, extras) };
  };

  it("adds proof points as unverified facts, lessons, and upgrades, and skips them all on a second import", async () => {
    const { db } = ctx.database;
    // One proof point is already in the profile, worded differently: added, flagged against it.
    const typed = addFact(db, { type: "metric", text: "Team growth: grew 6 to 14 engineers at Halcyon Freight" });
    const first = await importWith({ proof: true, lessons: true, upgrades: true });
    expect(first.review.extras?.proof.map((p) => p.match?.level ?? null)).toEqual(["similar", null]);
    expect(first.review.extras?.upgrades.map((u) => u.attachesTo)).toEqual(["Tell me about yourself.", null]);
    expect(first.result).toMatchObject({ facts: 2, lessons: 2, upgrades: 2 });

    const added = db.select().from(facts).where(eq(facts.verified, false)).all();
    expect(added).toEqual([
      expect.objectContaining({ type: "metric", similarToId: typed, sourceDocId: first.docId }),
      expect.objectContaining({ type: "achievement", text: "Recognition: Named field leader of the year at Orchard Robotics", sourceDocId: first.docId, similarToId: null }),
    ]);
    expect(listLessons(db).map((l) => l.title)).toEqual(["Technical depth decides close calls.", "Lock your numbers."]);

    const about = db.select().from(questions).where(eq(questions.text, "Tell me about yourself.")).get()!;
    expect(about.upgrade).toEqual({ whatHappened: "Ran past three minutes with early-career history", stronger: expect.stringContaining("Lead with the win rate"), askedIn: ["Every round"] });
    const created = db.select().from(questions).where(eq(questions.text, "Have you used our product?")).get()!;
    expect(created).toMatchObject({ theme: "Answer upgrades", askedIn: ["SE team panel"], isSynthetic: true });
    expect(listQuestions(db, {}).find((q) => q.id === about.id)?.hasUpgrade).toBe(true);

    // Second copy, answers skipped: nothing doubles.
    const second = await importWith({ proof: true, lessons: true, upgrades: true }, false);
    expect(second.review.extras?.proof.every((p) => p.match?.level === "same")).toBe(true);
    // Lessons with the same headline are left out unless the user picks otherwise.
    expect(second.review.extras?.lessons.every((l) => l.match?.level === "same")).toBe(true);
    expect(second.result).toMatchObject({ saved: 0, facts: 0, lessons: 0, upgrades: 2 });
    expect(db.select().from(questions).where(eq(questions.text, "Have you used our product?")).all()).toHaveLength(1);
    expect(listLessons(db)).toHaveLength(2);
  });

  it("leaves extras alone unless ticked", async () => {
    const { db } = ctx.database;
    const { result } = await importWith({});
    expect(result).toMatchObject({ facts: 0, lessons: 0, upgrades: 0 });
    expect(db.select().from(facts).all()).toHaveLength(0);
    expect(listLessons(db)).toHaveLength(0);
  });

  it("links imported answers to verified facts with Claude, keeping wording and placeholder gaps", async () => {
    const { db } = ctx.database;
    const { docId } = await importWith({});
    const { client } = fakeLinker({ answers: [] });
    expect(await linkImportedAnswers(ctx, client, docId)).toMatchObject({ ok: false, code: "NO_VERIFIED_FACTS" });

    const teamFact = addFact(db, { type: "metric", text: "At Halcyon Freight, grew the team from 6 to 14 engineers." });
    const about = db.select().from(questions).where(eq(questions.text, "Tell me about yourself.")).get()!;
    const classic = db.select().from(answerLibrary).where(eq(answerLibrary.questionId, about.id)).all().find((e) => e.methodology === "classic")!;
    const before = classic.answer.map((s) => s.text);
    const fake = fakeLinker((input) => {
      // Answer every request: cite F1 on any sentence that mentions 6 to 14.
      const keys = [...input.matchAll(/<answer key="(A\d+)">\n[^\n]*\n([\s\S]*?)<\/answer>/g)];
      return {
        answers: keys.map(([, key, body]) => ({
          key: key as string,
          sentences: (body as string)
            .trim()
            .split("\n")
            .map((line, index) => ({ index, factRefs: /6 to 14/.test(line) ? ["F1"] : [] })),
        })),
      };
    });
    const outcome = await linkImportedAnswers(ctx, fake.client, docId);
    expect(outcome.ok).toBe(true);
    expect(fake.calls.length).toBeGreaterThanOrEqual(1);
    expect(fake.calls[0]).toContain("F1 [metric] At Halcyon Freight");
    const after = db.select().from(answerLibrary).where(eq(answerLibrary.id, classic.id)).get()!;
    expect(after.answer.map((s) => s.text)).toEqual(before);
    const cited = after.answer.find((s) => s.text.includes("6 to 14"))!;
    expect(cited).toMatchObject({ factIds: [teamFact], gap: null });
    expect(after.status).toBe("draft");
    expect(after.answer.find((s) => s.text.startsWith("[Tailor"))?.gap).toContain("Tailor");
  });
});

describe("practice timer setting", () => {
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

  it("defaults to 60 and 90 seconds, saves a change, refuses red before amber, and resets", () => {
    const { db } = ctx.database;
    expect(getPracticeTimer(db)).toEqual({ warnSeconds: 60, limitSeconds: 90 });
    setPracticeTimer(db, { warnSeconds: "45", limitSeconds: "75" });
    expect(getPracticeTimer(db)).toEqual({ warnSeconds: 45, limitSeconds: 75 });
    expect(() => setPracticeTimer(db, { warnSeconds: 90, limitSeconds: 60 })).toThrow(/after amber/);
    expect(() => setPracticeTimer(db, { warnSeconds: 5, limitSeconds: 60 })).toThrow();
    expect(getPracticeTimer(db)).toEqual({ warnSeconds: 45, limitSeconds: 75 });
    setPracticeTimer(db, null);
    expect(getPracticeTimer(db)).toEqual({ warnSeconds: 60, limitSeconds: 90 });
  });

  it("keeps lessons editable", () => {
    const { db } = ctx.database;
    const id = addLesson(db, { title: "Lead with the outcome", text: "" });
    updateLesson(db, id, { title: "Lead with the outcome.", text: "Then how." });
    expect(listLessons(db)).toEqual([expect.objectContaining({ title: "Lead with the outcome.", text: "Then how." })]);
    expect(() => addLesson(db, { title: "x" })).toThrow();
    deleteLesson(db, id);
    expect(listLessons(db)).toHaveLength(0);
  });
});

/** A Claude stand-in for fact linking: `reply` gets the request input. */
function fakeLinker(reply: LinkOutput | ((input: string) => LinkOutput)) {
  const calls: string[] = [];
  const parse = vi.fn(async (body: { system: { text: string }[]; messages: { content: string }[] }) => {
    calls.push(`${body.system[0]?.text ?? ""}\n${body.messages[0]?.content ?? ""}`);
    const parsed_output = typeof reply === "function" ? reply(body.messages[0]?.content ?? "") : reply;
    return { stop_reason: "end_turn", model: "claude-opus-5-5", usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0 }, parsed_output };
  });
  return { client: new ClaudeClient({ sdk: { beta: { messages: { parse } } } as unknown as Anthropic }), calls };
}

describe("themes and rounds on any question", () => {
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

  it("tags a question from a transcript with a theme and rounds, offered before any playbook is imported", () => {
    const { db } = ctx.database;
    const id = db.insert(questions).values({ text: "Why do you want to leave?", category: "motivation" }).returning().get().id;
    expect(filterOptions(db).roundChoices).toContain("Technical deep dive");
    setQuestionTags(db, id, { theme: "  Motivation and fit ", askedIn: ["Recruiter screen", "Recruiter screen", "Coffee chat"] });
    expect(listQuestions(db, { theme: "Motivation and fit" }).map((q) => q.id)).toEqual([id]);
    expect(filterOptions(db).roundChoices).toContain("Coffee chat");
    expect(filterOptions(db).themes).toEqual(["Motivation and fit"]);
    setQuestionTags(db, id, { theme: "", askedIn: [] });
    expect(db.select().from(questions).where(eq(questions.id, id)).get()).toMatchObject({ theme: null, askedIn: [] });
    expect(() => setQuestionTags(db, "missing", { theme: "x", askedIn: [] })).toThrow();
  });
});
