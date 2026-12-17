import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppRuntime } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { unzipSync, strFromU8 } from "fflate";
import {
  aiAnswers,
  answerLibrary,
  askedBack,
  askedTogether,
  askQuestions,
  attempts,
  companies,
  interviewers,
  interviewRounds,
  lessons,
  questions,
  questionSources,
  questionWorkCategories,
  roles,
  stories,
  workCategories,
} from "@/lib/db/schema";
import { collectQaExport, csvCell, qaCsv, renderQaExport } from "@/lib/services/qa-export";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

describe("questions and answers export", () => {
  let dir: string;
  let cleanup: () => void;
  let runtime: AppRuntime;

  beforeEach(async () => {
    ({ dir, cleanup } = makeTempDir());
    runtime = new AppRuntime(loadConfig({ CALLBACKIQ_DATA_DIR: dir }));
    await runtime.setup(PASSPHRASE, FAST_KDF);
    const db = runtime.require().database.db;
    const co = db.insert(companies).values({ name: "Fictional Robotics" }).returning().get();
    const role = db.insert(roles).values({ companyId: co.id, title: "Product Lead" }).returning().get();
    const who = db.insert(interviewers).values({ name: "Pat Example", companyId: co.id }).returning().get();
    const q1 = db.insert(questions).values({ text: "Tell me about a launch that slipped.", category: "behavioral" }).returning().get();
    const dupe = db.insert(questions).values({ text: "Describe a launch that was late.", category: "behavioral", canonicalId: q1.id }).returning().get();
    const why = db.insert(questions).values({ text: "Why this company?", category: "motivation", theme: "Motivation and fit" }).returning().get();
    db.insert(questions).values({ text: "A follow-up only for one answer", category: "behavioral", mockFollowUp: true }).run();
    db.insert(questionSources).values({ questionId: q1.id, roleId: role.id, interviewerId: who.id }).run();
    db.insert(answerLibrary)
      .values({
        questionId: q1.id,
        status: "verified",
        answer: [
          { text: "I owned the fictional Orbit launch.", factIds: [], gap: null, framing: false },
          { text: "We cut scope by a third.", factIds: [], gap: "Add the date it shipped", framing: false },
        ],
      })
      .run();
    db.insert(attempts).values({ questionId: dupe.id, attemptNo: 1, transcript: "=SUM(A1) practice answer", status: "scored", overallScore: 72 }).run();
    db.insert(attempts).values({ questionId: q1.id, attemptNo: 2, transcript: "Skipped take", status: "skipped" }).run();

    const hiring = db.insert(workCategories).values({ name: "Hiring" }).returning().get();
    db.insert(questionWorkCategories).values({ questionId: q1.id, categoryId: hiring.id }).run();
    db.insert(aiAnswers)
      .values({ questionId: why.id, model: "fictional-model", answer: [{ text: "Robotics is where I want to build.", factIds: [], gap: null, framing: false }] })
      .run();
    const round = db.insert(interviewRounds).values({ roleId: role.id, name: "Hiring manager", date: "2026-12-04" }).returning().get();
    const group = db.insert(askedTogether).values({}).returning().get();
    db.insert(questionSources).values({ questionId: q1.id, roleId: role.id, roundId: round.id, askedTogetherId: group.id }).run();
    db.insert(questionSources).values({ questionId: why.id, roleId: role.id, roundId: round.id, askedTogetherId: group.id }).run();
    const ask = db
      .insert(askQuestions)
      .values({ text: "What does success look like in 90 days?", why: "Shows how they measure ramp", audiences: ["Hiring manager"] })
      .returning()
      .get();
    db.insert(askedBack)
      .values({ roundId: round.id, askQuestionId: ask.id, question: ask.text, questionKey: "success-90", answer: "Two fictional pilots live.", answeredBy: "Pat Example", useful: true })
      .run();
    db.insert(askedBack).values({ roundId: round.id, question: "Who else is on the team?", questionKey: "who-else", answer: "Four engineers." }).run();
    db.insert(lessons).values({ title: "Lead with the number", text: "Open with the result.", keptWhen: "The first sentence has a number" }).run();
    db.insert(stories).values({ title: "Orbit launch", situation: "A fictional launch slipped.", task: "Recover it.", action: "Cut scope.", result: "Shipped in six weeks." }).run();
  });
  afterEach(() => {
    runtime.lock();
    cleanup();
  });

  it("collects bank questions with library and practice answers, folding near-duplicates in", () => {
    const items = collectQaExport(runtime.require().database.db).questions;
    expect(items.map((i) => i.question)).toEqual(["Tell me about a launch that slipped.", "Why this company?"]);
    const [launch] = items;
    expect(launch!.companies).toEqual(["Fictional Robotics"]);
    expect(launch!.askedBy).toEqual(["Pat Example"]);
    expect(launch!.bestAnswers[0]!.text).toBe("I owned the fictional Orbit launch. We cut scope by a third.");
    expect(launch!.bestAnswers[0]!.gaps).toEqual(["Add the date it shipped"]);
    expect(launch!.practiceAnswers.map((p) => p.score)).toEqual([72]);
    expect(launch!.otherWordings).toEqual(["Describe a launch that was late."]);
    expect(launch!.categories).toEqual(["Hiring"]);
    expect(launch!.jobs).toEqual(["Fictional Robotics · Product Lead"]);
    expect(launch!.askedTogether).toEqual([{ interview: expect.stringContaining("Hiring manager"), withQuestions: ["Why this company?"] }]);
    expect(items[1]!.theme).toBe("Motivation and fit");
    expect(items[1]!.aiAnswers[0]).toMatchObject({ text: "Robotics is where I want to build.", model: "fictional-model" });
  });

  it("adds questions to ask with what they said back, lessons and stories", () => {
    const data = collectQaExport(runtime.require().database.db);
    expect(data.questionsToAsk).toEqual([
      expect.objectContaining({
        question: "What does success look like in 90 days?",
        inLibrary: true,
        askedBack: [expect.objectContaining({ answer: "Two fictional pilots live.", answeredBy: "Pat Example", useful: true, interview: "Fictional Robotics · Product Lead · Hiring manager · 2026-12-04" })],
      }),
      expect.objectContaining({ question: "Who else is on the team?", inLibrary: false }),
    ]);
    expect(data.lessons).toEqual([expect.objectContaining({ title: "Lead with the number", keptWhen: "The first sentence has a number" })]);
    expect(data.stories).toEqual([expect.objectContaining({ title: "Orbit launch", result: "Shipped in six weeks." })]);
  });

  it("leaves out each optional section when unticked, and tells none from left out", () => {
    const data = collectQaExport(runtime.require().database.db, { includeAi: false, includeAskQuestions: false, includeLessons: false, includeStories: false });
    expect(data.questionsToAsk).toBeNull();
    expect(data.lessons).toBeNull();
    expect(data.stories).toBeNull();
    expect(data.questions.flatMap((q) => q.aiAnswers)).toEqual([]);
  });

  it("can leave out practice answers and unanswered questions", () => {
    const items = collectQaExport(runtime.require().database.db, { includePractice: false, answeredOnly: true, includeAi: false }).questions;
    expect(items).toHaveLength(1);
    expect(items[0]!.practiceAnswers).toEqual([]);
  });

  it("renders Markdown, CSV and JSON", () => {
    const data = collectQaExport(runtime.require().database.db);
    const md = renderQaExport(data, "markdown", new Date("2026-12-13T12:00:00Z"));
    expect(md.extension).toBe("md");
    const text = md.body as string;
    expect(text).toContain("## 1. Tell me about a launch that slipped.");
    expect(text).toContain("> I owned the fictional Orbit launch.");
    expect(text).toContain("### AI draft, Classic (STAR) (unverified)");
    expect(text).toContain("**Categories:** Hiring");
    expect(text).toContain("# Questions to ask");
    expect(text).toContain("> Two fictional pilots live.");
    expect(text).toContain("# Lessons learned");
    expect(text).toContain("# Stories");

    const csv = qaCsv(data.questions);
    expect(csv.startsWith("﻿Question,Category")).toBe(true);
    expect(csv).toContain("'=SUM(A1) practice answer");
    // Launch: one best answer, one practice answer. Why: one AI draft.
    expect(csv.trim().split("\r\n")).toHaveLength(1 + 2 + 1);

    const json = JSON.parse(renderQaExport(data, "json").body as string) as { version: number; questions: unknown[]; lessons: unknown[] };
    expect(json.version).toBe(2);
    expect(json.questions).toHaveLength(2);
    expect(json.lessons).toHaveLength(1);
  });

  it("makes CSV one file for questions alone, and a ZIP of CSV files with the other sections", () => {
    const db = runtime.require().database.db;
    const only = renderQaExport(collectQaExport(db, { includeAskQuestions: false, includeLessons: false, includeStories: false }), "csv");
    expect(only.extension).toBe("csv");
    const zip = renderQaExport(collectQaExport(db), "csv");
    expect(zip.extension).toBe("zip");
    const files = unzipSync(zip.body as Uint8Array);
    expect(Object.keys(files).sort()).toEqual(["lessons.csv", "questions-to-ask.csv", "questions.csv", "stories.csv"]);
    expect(strFromU8(files["questions-to-ask.csv"]!)).toContain("Two fictional pilots live.");
  });

  it("quotes and defuses CSV cells", () => {
    expect(csvCell('say "hi", ok')).toBe('"say ""hi"", ok"');
    expect(csvCell("+1 555")).toBe("'+1 555");
    expect(csvCell("plain")).toBe("plain");
  });
});
