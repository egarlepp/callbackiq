import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppRuntime } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { answerLibrary, attempts, companies, interviewers, questions, questionSources, roles } from "@/lib/db/schema";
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
    db.insert(questions).values({ text: "Why this company?", category: "motivation" }).run();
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
  });
  afterEach(() => {
    runtime.lock();
    cleanup();
  });

  it("collects bank questions with library and practice answers, folding near-duplicates in", () => {
    const items = collectQaExport(runtime.require().database.db);
    expect(items.map((i) => i.question)).toEqual(["Tell me about a launch that slipped.", "Why this company?"]);
    const [launch] = items;
    expect(launch!.companies).toEqual(["Fictional Robotics"]);
    expect(launch!.askedBy).toEqual(["Pat Example"]);
    expect(launch!.bestAnswers[0]!.text).toBe("I owned the fictional Orbit launch. We cut scope by a third.");
    expect(launch!.bestAnswers[0]!.gaps).toEqual(["Add the date it shipped"]);
    expect(launch!.practiceAnswers.map((p) => p.score)).toEqual([72]);
  });

  it("can leave out practice answers and unanswered questions", () => {
    const items = collectQaExport(runtime.require().database.db, { includePractice: false, answeredOnly: true });
    expect(items).toHaveLength(1);
    expect(items[0]!.practiceAnswers).toEqual([]);
  });

  it("renders Markdown, CSV and JSON", () => {
    const items = collectQaExport(runtime.require().database.db);
    const md = renderQaExport(items, "markdown", new Date("2026-12-13T12:00:00Z"));
    expect(md.extension).toBe("md");
    expect(md.body).toContain("## 1. Tell me about a launch that slipped.");
    expect(md.body).toContain("> I owned the fictional Orbit launch.");
    expect(md.body).toContain("_No answers yet._");

    const csv = qaCsv(items);
    expect(csv.startsWith("﻿Question,Category")).toBe(true);
    expect(csv).toContain("'=SUM(A1) practice answer");
    expect(csv.trim().split("\r\n")).toHaveLength(1 + 2 + 1);

    const json = JSON.parse(renderQaExport(items, "json").body) as { questions: unknown[] };
    expect(json.questions).toHaveLength(2);
  });

  it("quotes and defuses CSV cells", () => {
    expect(csvCell('say "hi", ok')).toBe('"say ""hi"", ok"');
    expect(csvCell("+1 555")).toBe("'+1 555");
    expect(csvCell("plain")).toBe("plain");
  });
});
