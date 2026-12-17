import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { item } from "@/lib/cheatsheet/model";
import { loadConfig } from "@/lib/config";
import {
  askedBack,
  askQuestions,
  cheatSheets,
  companies,
  hiringSteps,
  interviewers,
  interviewRounds,
  roles,
  roundInterviewers,
} from "@/lib/db/schema";
import {
  renameAskStage,
  stageKindOf,
  stageKindPins,
} from "@/lib/services/ask-stages";
import {
  addAskQuestion,
  allInterviews,
  addAskToInterview,
  addStarterAskQuestions,
  askedBackFor,
  AskLibraryError,
  askTagChoices,
  bulkTagAskQuestions,
  deleteAskQuestions,
  importSheetAsks,
  listAskQuestions,
  matchesAsked,
  roleTagMatches,
  roundRoleId,
  setAskedBackUseful,
  upcomingInterviews,
  saveAskedBack,
  saveInterviewAsksToLibrary,
  scoreAskQuestion,
  sheetAskCandidates,
  STARTER_ASK_QUESTIONS,
  suggestAskQuestions,
  tagMatches,
  unsavedAsks,
  updateAskQuestion,
} from "@/lib/services/ask-library";
import {
  askListFor,
  editAskList,
  interviewPage,
} from "@/lib/services/interview-page";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: fictional companies and people.

describe("tag matching", () => {
  it("matches interview names and interviewer types loosely", () => {
    expect(tagMatches("Hiring manager round", "Hiring manager")).toBe(true);
    expect(tagMatches("Recruiter screen", "Recruiter call")).toBe(true);
    expect(tagMatches("Executive round", "Final round")).toBe(false);
    expect(tagMatches("Executive", "VP Sales")).toBe(true);
    expect(tagMatches("Executive", "Chief Revenue Officer")).toBe(true);
    expect(tagMatches("Recruiter", "Senior Talent Partner")).toBe(true);
    expect(tagMatches("Peer", "Hiring manager")).toBe(false);
    expect(tagMatches("Round", "Round")).toBe(false);
  });

  it("matches job kinds to job titles", () => {
    expect(
      roleTagMatches(
        "Solutions Engineering leader",
        "Director of Solutions Engineering",
      ),
    ).toBe(true);
    expect(
      roleTagMatches("Product manager", "Director of Solutions Engineering"),
    ).toBe(false);
  });

  it("scores company as a hard filter and other tags as soft", () => {
    const ctx = {
      companyId: "c1",
      company: "Northwind Ledger",
      jobTitle: "Director of Solutions Engineering",
      roundName: "Hiring manager",
      people: [
        { name: "Robin Hale", role: "Hiring manager", title: "VP Sales" },
      ],
    };
    expect(
      scoreAskQuestion(
        { companyId: "c2", roleTags: [], stages: [], audiences: [] },
        ctx,
      ),
    ).toBeNull();
    expect(
      scoreAskQuestion(
        { companyId: null, roleTags: [], stages: [], audiences: [] },
        ctx,
      ),
    ).toEqual({ score: 0, reasons: ["Fits any interview"] });
    const hit = scoreAskQuestion(
      {
        companyId: "c1",
        roleTags: [],
        stages: ["Hiring manager round"],
        audiences: ["Executive"],
      },
      ctx,
    );
    expect(hit?.score).toBe(7);
    expect(hit?.reasons).toEqual([
      "For Northwind Ledger",
      "When: Hiring manager round",
      "Ask Robin Hale (Executive)",
    ]);
    expect(
      scoreAskQuestion(
        {
          companyId: null,
          roleTags: [],
          stages: ["Recruiter screen"],
          audiences: ["Recruiter"],
        },
        ctx,
      )?.score,
    ).toBe(-2);
  });
});

describe("questions to ask library", () => {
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

  function seed() {
    const { db } = ctx.database;
    const co = db
      .insert(companies)
      .values({ name: "Northwind Ledger" })
      .returning()
      .get();
    const other = db
      .insert(companies)
      .values({ name: "Bluepeak Freight" })
      .returning()
      .get();
    const job = db
      .insert(roles)
      .values({ companyId: co.id, title: "Director of Solutions Engineering" })
      .returning()
      .get();
    const screen = db
      .insert(interviewRounds)
      .values({ roleId: job.id, name: "Recruiter screen", date: "2026-12-01" })
      .returning()
      .get();
    const hm = db
      .insert(interviewRounds)
      .values({ roleId: job.id, name: "Hiring manager", date: "2026-12-17" })
      .returning()
      .get();
    const robin = db
      .insert(interviewers)
      .values({
        name: "Robin Hale",
        title: "VP Sales",
        interviewRole: "Hiring manager",
        companyId: co.id,
      })
      .returning()
      .get();
    db.insert(roundInterviewers)
      .values({ roundId: hm.id, interviewerId: robin.id })
      .run();
    return { co, other, job, screen, hm };
  }

  it("adds, edits, filters and deletes questions", () => {
    const { db } = ctx.database;
    const { co } = seed();
    const id = addAskQuestion(db, {
      text: "  How is the team organized? ",
      stages: ["Team panel", "team panel"],
      audiences: ["Peer"],
      roleTags: [],
      companyId: "",
    });
    const row = db.select().from(askQuestions).get();
    expect(row).toMatchObject({
      id,
      text: "How is the team organized?",
      stages: ["Team panel"],
      companyId: null,
      origin: "mine",
    });
    expect(() => addAskQuestion(db, { text: "Hi" })).toThrow();
    expect(() =>
      addAskQuestion(db, { text: "Valid question here?", companyId: "nope" }),
    ).toThrow(AskLibraryError);

    updateAskQuestion(db, id, {
      text: "How is the team organized today?",
      companyId: co.id,
      stages: ["Team panel"],
      audiences: ["Peer"],
      theme: "The team",
    });
    expect(listAskQuestions(db, { companyId: co.id })[0]?.company).toBe(
      "Northwind Ledger",
    );
    expect(listAskQuestions(db, { company: "any" })).toHaveLength(0);
    expect(listAskQuestions(db, { stage: "team PANEL" })).toHaveLength(1);
    expect(listAskQuestions(db, { audience: "Recruiter" })).toHaveLength(0);
    expect(listAskQuestions(db, { q: "organized team" })).toHaveLength(1);
    expect(listAskQuestions(db, { theme: "the team" })).toHaveLength(1);
    expect(() =>
      updateAskQuestion(db, "missing", { text: "Still a question?" }),
    ).toThrow(AskLibraryError);

    expect(deleteAskQuestions(db, [id, id])).toBe(1);
    expect(listAskQuestions(db)).toHaveLength(0);
  });

  it("bulk tags: theme, company and added tags", () => {
    const { db } = ctx.database;
    const { co } = seed();
    const a = addAskQuestion(db, {
      text: "What does success look like?",
      stages: ["Hiring manager round"],
    });
    const b = addAskQuestion(db, {
      text: "Why is this role open now?",
      theme: "Old",
    });
    const n = bulkTagAskQuestions(db, {
      ids: [a, b],
      theme: { mode: "set", value: "The role" },
      company: { mode: "set", value: co.id },
      addStages: ["hiring manager round", "Final round"],
      addAudiences: ["Hiring manager"],
      addRoles: [],
    });
    expect(n).toBe(2);
    const rows = listAskQuestions(db);
    expect(rows.map((r) => r.theme)).toEqual(["The role", "The role"]);
    expect(rows[0]?.stages).toEqual(["Hiring manager round", "Final round"]);
    expect(rows[1]?.stages).toEqual(["hiring manager round", "Final round"]);
    expect(
      rows.every(
        (r) => r.companyId === co.id && r.audiences[0] === "Hiring manager",
      ),
    ).toBe(true);
    bulkTagAskQuestions(db, {
      ids: [a],
      theme: { mode: "clear" },
      company: { mode: "any" },
    });
    expect(listAskQuestions(db)[0]).toMatchObject({
      theme: null,
      companyId: null,
    });
  });

  it("stars useful answers and filters by asked, source and what they said", () => {
    const { db } = ctx.database;
    const { job, screen } = seed();
    const a = addAskQuestion(db, {
      text: "What are the next steps after this?",
    });
    addAskQuestion(db, { text: "Why is this role open now?" }, "starter");
    saveAskedBack(db, job.id, screen.id, [
      {
        question: "What are the next steps after this?",
        asked: true,
        answer: "A panel with the regional pod next week",
      },
    ]);
    const rec = listAskQuestions(db).find((q) => q.id === a)?.asked[0];
    expect(rec).toMatchObject({
      useful: false,
      answer: "A panel with the regional pod next week",
      answeredBy: null,
    });
    expect(listAskQuestions(db, { asked: "never" }).map((q) => q.text)).toEqual(
      ["Why is this role open now?"],
    );
    expect(listAskQuestions(db, { asked: "asked" })).toHaveLength(1);
    expect(listAskQuestions(db, { asked: "useful" })).toHaveLength(0);
    setAskedBackUseful(db, rec!.id, true);
    expect(listAskQuestions(db, { asked: "useful" }).map((q) => q.id)).toEqual([
      a,
    ]);
    expect(
      listAskQuestions(db, { q: "regional pod" }).map((q) => q.id),
    ).toEqual([a]);
    expect(listAskQuestions(db, { origin: "starter" })).toHaveLength(1);
    expect(matchesAsked({ asked: [] }, undefined)).toBe(true);
    expect(() => setAskedBackUseful(db, "missing", true)).toThrow(
      AskLibraryError,
    );
  });

  it("lists every interview with the kind of its hiring step", () => {
    const { db } = ctx.database;
    const { job, screen, hm } = seed();
    db.insert(hiringSteps)
      .values({
        roleId: job.id,
        position: 1,
        name: "Talk to the boss",
        kind: "hiring-manager",
        interviewRoundId: hm.id,
      })
      .run();
    expect(allInterviews(db).map((i) => [i.roundId, i.kind])).toEqual([
      [screen.id, null],
      [hm.id, "hiring-manager"],
    ]);
  });

  it("renames a stage on every question and keeps its kind of round", () => {
    const { db } = ctx.database;
    const a = addAskQuestion(db, {
      text: "What would you change first?",
      stages: ["Hiring manager round", "Final round"],
    });
    const b = addAskQuestion(db, {
      text: "How do you run one to ones?",
      stages: ["hiring manager round"],
    });
    addAskQuestion(db, {
      text: "What is the next step?",
      stages: ["Recruiter screen"],
    });
    expect(renameAskStage(db, "Hiring manager round", "HM chat")).toEqual({
      changed: 2,
      merged: false,
    });
    const stages = (id: string) =>
      db.select().from(askQuestions).where(eq(askQuestions.id, id)).get()
        ?.stages;
    expect(stages(a)).toEqual(["HM chat", "Final round"]);
    expect(stages(b)).toEqual(["HM chat"]);
    expect(stageKindOf(stageKindPins(db), "hm chat")).toBe("hiring-manager");
    expect(renameAskStage(db, "Final round", "HM chat")).toEqual({
      changed: 1,
      merged: true,
    });
    expect(stages(a)).toEqual(["HM chat"]);
    expect(stageKindOf(stageKindPins(db), "HM chat")).toBe("hiring-manager");
    expect(() => renameAskStage(db, "Nobody uses this", "Other")).toThrow();
    expect(() => renameAskStage(db, "Recruiter screen", "  ")).toThrow();
  });

  it("lists upcoming interviews and edits an interview's list", () => {
    const { db } = ctx.database;
    const { job, screen, hm } = seed();
    expect(upcomingInterviews(db, "2026-12-10").map((i) => i.roundId)).toEqual([
      hm.id,
    ]);
    expect(upcomingInterviews(db, "2026-11-01").map((i) => i.name)).toEqual([
      "Recruiter screen",
      "Hiring manager",
    ]);
    expect(upcomingInterviews(db, "2026-12-10")[0]).toMatchObject({
      company: "Northwind Ledger",
      jobTitle: "Director of Solutions Engineering",
    });
    expect(roundRoleId(db, screen.id)).toBe(job.id);
    expect(() => roundRoleId(db, "missing")).toThrow(AskLibraryError);

    const ids = [
      "First question to ask?",
      "Second question to ask?",
      "Third question to ask?",
    ].map((text) => addAskQuestion(db, { text }));
    addAskToInterview(db, job.id, hm.id, ids, askListFor(db, job.id, hm.id));
    expect(askListFor(db, job.id, hm.id)).toHaveLength(3);
    expect(editAskList(db, job.id, hm.id, 2, "up")).toEqual([
      "First question to ask?",
      "Third question to ask?",
      "Second question to ask?",
    ]);
    expect(editAskList(db, job.id, hm.id, 0, "up")[0]).toBe(
      "First question to ask?",
    );
    expect(editAskList(db, job.id, hm.id, 0, "remove")).toEqual([
      "Third question to ask?",
      "Second question to ask?",
    ]);
    expect(editAskList(db, job.id, hm.id, 9, "remove")).toHaveLength(2);
    editAskList(db, job.id, hm.id, 0, "remove");
    editAskList(db, job.id, hm.id, 0, "remove");
    // An emptied list stays empty instead of falling back to the cheat sheet.
    expect(interviewPage(db, job.id, hm.id).askQuestions).toEqual([]);
    expect(() => askListFor(db, job.id, "missing")).toThrow();
  });

  it("adds starter questions once", () => {
    const { db } = ctx.database;
    expect(addStarterAskQuestions(db)).toBe(STARTER_ASK_QUESTIONS.length);
    expect(addStarterAskQuestions(db)).toBe(0);
    expect(listAskQuestions(db).every((q) => q.origin === "starter")).toBe(
      true,
    );
    const choices = askTagChoices(db);
    expect(choices.stages).toContain("Recruiter screen");
    expect(choices.audiences).toContain("Executive");
  });

  it("suggests questions that fit the interview and puts picked ones on it", () => {
    const { db } = ctx.database;
    const { co, other, job, screen, hm } = seed();
    const mine = addAskQuestion(db, {
      text: "What would you change about how deals are handed to delivery?",
      companyId: co.id,
      stages: ["Hiring manager round"],
    });
    addAskQuestion(db, {
      text: "What is the freight team's biggest problem?",
      companyId: other.id,
    });
    const recruiter = addAskQuestion(db, {
      text: "Who else will I meet in the process?",
      stages: ["Recruiter screen"],
      audiences: ["Recruiter"],
    });
    const general = addAskQuestion(db, {
      text: "What are the next steps after this?",
    });

    const s = suggestAskQuestions(db, job.id, hm.id, []);
    expect(s.map((x) => x.question.id)).toEqual([mine, general, recruiter]);
    expect(s[0]?.reasons).toContain("For Northwind Ledger");

    // Asked already at this job: ranked lower, and shown.
    saveAskedBack(db, job.id, screen.id, [
      {
        question: "What are the next steps after this?",
        asked: true,
        answer: "Panel next week",
      },
    ]);
    const again = suggestAskQuestions(db, job.id, hm.id, []);
    expect(again.at(-1)?.question.id).toBe(general);
    expect(again.at(-1)?.askedHere[0]?.answer).toBe("Panel next week");

    // Picking keeps the cheat sheet's questions that were showing.
    expect(
      addAskToInterview(
        db,
        job.id,
        hm.id,
        [mine, general],
        ["From the sheet?"],
      ),
    ).toBe(2);
    const page = interviewPage(db, job.id, hm.id, "2026-12-13");
    expect(page.askQuestions).toEqual([
      "From the sheet?",
      "What would you change about how deals are handed to delivery?",
      "What are the next steps after this?",
    ]);
    expect(
      suggestAskQuestions(db, job.id, hm.id, page.askQuestions).map(
        (x) => x.question.id,
      ),
    ).toEqual([recruiter]);

    expect(() => addAskToInterview(db, job.id, "nope", [mine], [])).toThrow(
      AskLibraryError,
    );
    const many = Array.from({ length: 11 }, (_, i) =>
      addAskQuestion(db, { text: `Question number ${i} for them?` }),
    );
    expect(() =>
      addAskToInterview(db, job.id, hm.id, many, page.askQuestions),
    ).toThrow(/up to 12/);
  });

  it("saves an interview's own questions to the library, tagged with where they were used", () => {
    const { db } = ctx.database;
    const { co, job, hm } = seed();
    addAskQuestion(db, { text: "What does success look like in a year?" });
    const unsaved = unsavedAsks(db, [
      "What does success look like in a year?",
      "What does success look like after one year?",
      "How big is the team?",
    ]);
    expect(unsaved.map((u) => u.text)).toEqual([
      "What does success look like after one year?",
      "How big is the team?",
    ]);
    expect(unsaved[0]?.like?.level).toBe("similar");
    expect(
      saveInterviewAsksToLibrary(db, job.id, hm.id, [
        "How big is the team?",
        "how big is the team",
      ]),
    ).toBe(1);
    const saved = listAskQuestions(db).find(
      (q) => q.text === "How big is the team?",
    );
    expect(saved).toMatchObject({
      companyId: co.id,
      stages: ["Hiring manager"],
      audiences: ["Hiring manager"],
      origin: "interview",
    });
  });

  it("records what was asked and what they said", () => {
    const { db } = ctx.database;
    const { job, hm } = seed();
    const lib = addAskQuestion(db, { text: "How is the team organized?" });
    const lines = ["How is the team organized?", "What is next?"];
    expect(
      saveAskedBack(db, job.id, hm.id, [
        {
          question: "How is the team organized?",
          asked: true,
          answer: "Two pods by region",
        },
        { question: "What is next?", asked: false, answer: "" },
      ]),
    ).toBe(1);
    let view = askedBackFor(db, hm.id, lines);
    expect(view).toMatchObject([
      {
        question: "How is the team organized?",
        asked: true,
        answer: "Two pods by region",
        askQuestionId: lib,
      },
      {
        question: "What is next?",
        asked: false,
        answer: "",
        askQuestionId: null,
      },
    ]);
    expect(listAskQuestions(db)[0]?.asked[0]).toMatchObject({
      roundName: "Hiring manager",
      answer: "Two pods by region",
      company: "Northwind Ledger",
    });

    // An answer alone counts as asked; unticking removes it; asked ones off the list stay shown.
    saveAskedBack(db, job.id, hm.id, [
      { question: "How is the team organized?", asked: false, answer: "" },
      { question: "What is next?", asked: false, answer: "A panel" },
    ]);
    expect(
      db
        .select()
        .from(askedBack)
        .all()
        .map((r) => r.question),
    ).toEqual(["What is next?"]);
    view = askedBackFor(db, hm.id, ["How is the team organized?"]);
    expect(view.map((v) => [v.question, v.asked])).toEqual([
      ["How is the team organized?", false],
      ["What is next?", true],
    ]);

    // Deleting the library question keeps the record; deleting the interview removes it.
    saveAskedBack(db, job.id, hm.id, [
      { question: "How is the team organized?", asked: true, answer: "" },
    ]);
    deleteAskQuestions(db, [lib]);
    expect(
      db
        .select()
        .from(askedBack)
        .all()
        .find((r) => r.question === "How is the team organized?")
        ?.askQuestionId,
    ).toBeNull();
    db.delete(interviewRounds).where(eqId(hm.id)).run();
    expect(db.select().from(askedBack).all()).toHaveLength(0);
  });

  it("imports questions to ask from saved cheat sheets, pointing out look-alikes", () => {
    const { db } = ctx.database;
    const { co, job, hm } = seed();
    addAskQuestion(db, { text: "How is the team organized today?" });
    db.insert(cheatSheets)
      .values({
        roundId: hm.id,
        roleId: job.id,
        mode: "prompt_pack",
        content: {
          headline: "",
          pills: [],
          sections: {
            ask: [
              item("How is the team organized today?"),
              item("How is the team organized at the moment?"),
              item("Where do deals stall most often?"),
            ],
          },
        },
        sources: [],
      })
      .run();
    const c = sheetAskCandidates(db);
    expect(c.map((x) => x.text)).toEqual([
      "How is the team organized at the moment?",
      "Where do deals stall most often?",
    ]);
    expect(c[0]?.like?.text).toBe("How is the team organized today?");
    expect(c[1]).toMatchObject({
      company: "Northwind Ledger",
      stage: "Hiring manager",
      audiences: ["Hiring manager"],
      sheetLabel: "Northwind Ledger · Hiring manager",
    });

    expect(importSheetAsks(db, [c[1]!.key, "bogus"], [])).toBe(1);
    expect(
      listAskQuestions(db).find((q) => q.origin === "cheat_sheet"),
    ).toMatchObject({ companyId: co.id, stages: ["Hiring manager"] });
    expect(sheetAskCandidates(db).map((x) => x.text)).toEqual([
      "How is the team organized at the moment?",
    ]);
    expect(
      importSheetAsks(
        db,
        [sheetAskCandidates(db)[0]!.key],
        [sheetAskCandidates(db)[0]!.key],
      ),
    ).toBe(1);
    expect(
      listAskQuestions(db).find((q) => q.text.endsWith("moment?"))?.companyId,
    ).toBeNull();
  });
});

const eqId = (id: string) => eq(interviewRounds.id, id);
