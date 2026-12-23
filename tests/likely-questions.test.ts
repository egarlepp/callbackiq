import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ClaudeClient } from "@/lib/ai/client";
import { questionMatchInput, type QuestionMatchOutput, type QuestionMatchRequest, resolveQuestionMatch } from "@/lib/ai/question-match";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { item } from "@/lib/cheatsheet/model";
import { loadConfig } from "@/lib/config";
import { cheatSheets, companies, interviewers, interviewRounds, questions, questionSources, roleLikelyQuestions, roleQuestionTargets, roles, roundInterviewers, sourceDocuments } from "@/lib/db/schema";
import { applyLikely, emptyLikely, type LikelyCard, likelyRef } from "@/lib/jobs/likely";
import { questionMatchesFor, setQuestionMatch } from "@/lib/services/after-call";
import { mergePerson } from "@/lib/services/companies";
import { interviewPage, questionCards } from "@/lib/services/interview-page";
import {
  acceptChanges,
  addEarlier,
  addLikely,
  earlierSuggestions,
  forgetRoleQuestion,
  matchLikely,
  namesCompany,
  putBackLikely,
  saveLikelyForRole,
  savedForRole,
  setLikelyAsker,
  setLikelyWording,
  skipChanges,
  skipEarlier,
  takeOffLikely,
  unlockLikely,
  waitingChanges,
} from "@/lib/services/likely-questions";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: fictional companies and people.

const HIRE = "How would you build the team?";
const MISS = "Tell me about a quarter you missed.";
const SCOPE = "How do you scope a proof of concept?";

describe("applyLikely", () => {
  const card = (question: string): LikelyCard => ({ ref: likelyRef(question), key: question, question, source: "cheat_sheet", detail: null, questionId: null, sheetText: null, personIds: [], why: null, when: null, mine: false });

  it("drops people who left the interview from a match", () => {
    const state = { ...emptyLikely(), edits: [{ ...card(HIRE), id: likelyRef(HIRE), personIds: ["gone", "p1"], off: false, mine: true }] };
    expect(applyLikely([card(HIRE)], state, [{ id: "p1" }]).cards[0]?.personIds).toEqual(["p1"]);
  });

  it("keeps the user's question when its source no longer has it, and drops one only the AI moved", () => {
    const edit = (q: string, mine: boolean) => ({ ...card(q), id: likelyRef(q), off: false, mine });
    const { cards } = applyLikely([], { ...emptyLikely(), edits: [edit(HIRE, true), edit(MISS, false)] }, []);
    expect(cards.map((c) => c.question)).toEqual([HIRE]);
  });
});

describe("resolveQuestionMatch", () => {
  const req: QuestionMatchRequest = {
    jobTitle: "Director",
    company: "Northwind Ledger",
    jobDescription: null,
    roundName: "Panel",
    kindLabel: null,
    plan: [{ title: "Your questions", minutes: 10, land: "" }],
    requirements: [],
    people: [
      { id: "ana", name: "Ana Ruiz", role: "Hiring manager", title: null, profile: null, shared: [] },
      { id: "ben", name: "Ben Okafor", role: "Peer", title: null, profile: null, shared: [] },
    ],
    questions: [
      { ref: "q1", question: HIRE, sourceLabel: "Cheat sheet", personIds: [], locked: false, unassigned: false },
      { ref: "q2", question: MISS, sourceLabel: "Cheat sheet", personIds: ["ana"], locked: true, unassigned: false },
      { ref: "q3", question: SCOPE, sourceLabel: "Added by you", personIds: [], locked: false, unassigned: true },
    ],
    evidence: [],
    unwanted: ["Why did you leave your last job?"],
  };
  const change = (c: Partial<QuestionMatchOutput["changes"][number]>) => ({ kind: "add", ref: "", question: "", people: [], why: "Because.", when: "", ...c });
  const run = (changes: QuestionMatchOutput["changes"], other?: (t: string) => boolean) => resolveQuestionMatch({ changes, notes: [], people: [] }, req, other).changes;

  it("never touches a question the user set, or takes off one they wrote", () => {
    expect(run([change({ kind: "move", ref: "Q2", people: ["P2"] }), change({ kind: "off", ref: "Q2" }), change({ kind: "off", ref: "Q3" })])).toEqual([]);
    expect(run([change({ kind: "move", ref: "Q3", people: ["P2"] })])[0]).toMatchObject({ kind: "move", ref: "q3", personIds: ["ben"] });
  });

  it("drops repeats, unwanted questions, other companies' names and refs it was not sent", () => {
    expect(run([change({ question: HIRE }), change({ question: "Why did you leave your last job?" }), change({ kind: "move", ref: "Q9", people: ["P1"] }), change({ kind: "rename", ref: "Q1" })])).toEqual([]);
    expect(run([change({ question: "How would you beat Fernbrook in a deal?" })], (t) => t.includes("Fernbrook"))).toEqual([]);
  });

  it("reads everyone as anyone, and ignores unknown people and parts of the plan", () => {
    const [c] = run([change({ question: "What would you do first?", people: ["P1", "P2", "P7"], when: "Lunch" })]);
    expect(c).toMatchObject({ personIds: [], when: "" });
  });

  it("marks what the user set in what is sent", () => {
    const input = questionMatchInput(req);
    expect(input).toContain("Q2 LOCKED [asked by: P1");
    expect(input).toContain("Q3 UNASSIGNED [asked by: anyone");
  });
});

it("finds a company's name in a question", () => {
  expect(namesCompany("Why Fernbrook, and why now?", "Fernbrook Health")).toBe(true);
  expect(namesCompany("How is your health?", "Fernbrook Health")).toBe(false);
  expect(namesCompany("Anything", null)).toBe(false);
});

describe("likely questions on an interview", () => {
  let cleanup: () => void;
  let runtime: AppRuntime;
  let ctx: UnlockedContext;
  let jobs = 0;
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

  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

  function interview(company: string, round: string, date: string, people: { id?: string; name: string; role: string | null }[]) {
    const { db } = ctx.database;
    const co = db.select().from(companies).where(eq(companies.name, company)).get() ?? db.insert(companies).values({ name: company }).returning().get();
    const job = db.insert(roles).values({ companyId: co.id, title: `Director ${++jobs}` }).returning().get();
    const r = db.insert(interviewRounds).values({ roleId: job.id, name: round, date }).returning().get();
    const ids = people.map((p) => {
      const id = p.id ?? db.insert(interviewers).values({ name: p.name, companyId: co.id, interviewRole: p.role }).returning().get().id;
      db.insert(roundInterviewers).values({ roundId: r.id, interviewerId: id }).run();
      return id;
    });
    return { coId: co.id, jobId: job.id, roundId: r.id, ids };
  }
  function panel() {
    const it = interview("Northwind Ledger", "Panel", day(5), [
      { name: "Ana Ruiz", role: "Hiring manager" },
      { name: "Ben Okafor", role: "Peer" },
    ]);
    ctx.database.db
      .insert(cheatSheets)
      .values({
        roundId: it.roundId,
        roleId: it.jobId,
        mode: "prompt_pack",
        content: { headline: "Panel", pills: [], sections: { expected: [HIRE, MISS, SCOPE].map((label) => item("An answer.", { label })) } },
        sources: [],
      })
      .run();
    return it;
  }
  const page = (x: { jobId: string; roundId: string }) => interviewPage(ctx.database.db, x.jobId, x.roundId);
  const find = (x: { jobId: string; roundId: string }, q: string) => page(x).cards.find((c) => c.question === q);
  function asked(x: { jobId: string; roundId: string; ids: string[] }, text: string, who = 0) {
    const { db } = ctx.database;
    const doc = db.insert(sourceDocuments).values({ kind: "transcript", format: "pasted", title: "Call", roleId: x.jobId, roundId: x.roundId, consentConfirmed: true }).returning().get();
    const q = db.insert(questions).values({ text, category: "behavioral" }).returning().get();
    db.insert(questionSources).values({ questionId: q.id, sourceDocId: doc.id, roleId: x.jobId, roundId: x.roundId, interviewerId: x.ids[who] }).run();
    return q.id;
  }
  /** An AI that answers with this, and keeps what it was sent. */
  function fake(output: Partial<QuestionMatchOutput>, during?: () => void) {
    const sent: { input: string; feature: string }[] = [];
    const client = {
      async generateStructured(req: { input: string; feature: string }) {
        sent.push(req);
        during?.();
        return { data: { changes: [], notes: [], people: [], ...output }, usage: {}, model: "fake" };
      },
    } as unknown as ClaudeClient;
    return { client, sent };
  }
  const ref = likelyRef;

  it("keeps who asks it, the wording and what is taken off, and lets go again", () => {
    const { db } = ctx.database;
    const x = panel();
    setLikelyAsker(db, x.jobId, x.roundId, ref(HIRE), x.ids[1]!);
    expect(find(x, HIRE)).toMatchObject({ personIds: [x.ids[1]], mine: true });
    setLikelyWording(db, x.jobId, x.roundId, ref(HIRE), "  Who would you   hire first? ");
    expect(find(x, "Who would you hire first?")).toMatchObject({ ref: ref(HIRE), personIds: [x.ids[1]], sheetText: "An answer." });
    unlockLikely(db, x.jobId, x.roundId, ref(HIRE));
    expect(find(x, HIRE)).toMatchObject({ personIds: [], mine: false });

    expect(takeOffLikely(db, x.jobId, x.roundId, ref(MISS))).toBe(MISS);
    expect(find(x, MISS)).toBeUndefined();
    expect(page(x).cardsOff.map((c) => c.question)).toEqual([MISS]);
    putBackLikely(db, x.jobId, x.roundId, ref(MISS));
    expect(find(x, MISS)?.mine).toBe(false);

    expect(() => setLikelyAsker(db, x.jobId, x.roundId, ref(HIRE), "nobody")).toThrow(/not on this interview/);
    expect(() => setLikelyWording(db, x.jobId, x.roundId, ref(HIRE), MISS)).toThrow(/already on/);
    expect(() => takeOffLikely(db, x.jobId, x.roundId, "q:none")).toThrow(/no longer/);
  });

  it("adds the user's own question, once", () => {
    const { db } = ctx.database;
    const x = panel();
    addLikely(db, x.jobId, x.roundId, "What would you stop doing?", x.ids[0]!);
    addLikely(db, x.jobId, x.roundId, "What worries you here?", "ai");
    expect(find(x, "What would you stop doing?")).toMatchObject({ source: "yours", mine: true, personIds: [x.ids[0]] });
    expect(find(x, "What worries you here?")).toMatchObject({ source: "yours", mine: false, personIds: [] });
    expect(() => addLikely(db, x.jobId, x.roundId, "what would you stop doing", null)).toThrow(/already on/);
    expect(() => addLikely(db, x.jobId, x.roundId, "  ", null)).toThrow(/Write the question/);
  });

  it("keeps an after-call match when the wording changes", () => {
    const { db } = ctx.database;
    const x = panel();
    const q = asked(x, "Who do you hire?");
    setQuestionMatch(db, x.jobId, x.roundId, q, HIRE);
    setLikelyWording(db, x.jobId, x.roundId, ref(HIRE), "Who would you hire first?");
    expect(questionMatchesFor(db, x.roundId)).toEqual([{ askedId: q, before: "Who would you hire first?" }]);
  });

  it("waits for a yes on the AI's changes, and never sends another company's name or the user's answers", async () => {
    const { db } = ctx.database;
    const old = interview("Fernbrook Health", "Panel", day(-30), [{ name: "Cy Moss", role: "hiring manager" }]);
    asked(old, "Why Fernbrook, and why now?");
    asked(old, "How do you run a forecast call?");
    const x = panel();
    setLikelyAsker(db, x.jobId, x.roundId, ref(MISS), x.ids[0]!);
    const part = page(x).runOfShow[1]!.title;
    const { client, sent } = fake({
      changes: [
        { kind: "add", ref: "", question: "Which team would you change first?", people: ["P1"], why: "Owns the org.", when: part },
        { kind: "move", ref: "Q1", question: "", people: ["P2"], why: "Works beside the team.", when: "" },
        { kind: "off", ref: "Q3", question: "", people: [], why: "Not for a panel.", when: "" },
        { kind: "off", ref: "Q2", question: "", people: [], why: "Locked.", when: "" },
      ],
      notes: [{ ref: "Q2", why: "Asks about results.", when: part }],
      people: [{ person: "P1", lens: "Looks at how you lead.", cares: ["Hiring"] }],
    });
    expect(await matchLikely(db, client, x.jobId, x.roundId)).toBe(3);
    expect(sent[0]?.feature).toBe("question-match");
    expect(sent[0]?.input).toContain("How do you run a forecast call?");
    expect(sent[0]?.input).not.toMatch(/Fernbrook|Cy Moss|An answer\./);

    expect(page(x).cards.map((c) => c.question)).toEqual([HIRE, MISS, SCOPE]);
    expect(page(x).likely.people[x.ids[0]!]).toEqual({ lens: "Looks at how you lead.", cares: ["Hiring"] });
    // The user's own change cleared the reason, but the moment still helps.
    expect(find(x, MISS)?.when).toBe(part);

    const [add, move] = waitingChanges(page(x));
    expect(acceptChanges(db, x.jobId, x.roundId, [move!.id])).toBe(1);
    expect(find(x, HIRE)).toMatchObject({ personIds: [x.ids[1]], why: "Works beside the team.", mine: false });
    skipChanges(db, x.jobId, x.roundId, [add!.id]);
    expect(page(x).likely.skipped).toEqual(["Which team would you change first?"]);
    expect(acceptChanges(db, x.jobId, x.roundId, null)).toBe(1);
    expect(find(x, SCOPE)).toBeUndefined();
    expect(waitingChanges(page(x))).toEqual([]);
  });

  it("keeps an edit made while the AI was working, and drops the suggestion it overtakes", async () => {
    const { db } = ctx.database;
    const x = panel();
    const { client } = fake({ changes: [{ kind: "move", ref: "Q1", question: "", people: ["P2"], why: "x", when: "" }] }, () => setLikelyAsker(db, x.jobId, x.roundId, ref(HIRE), x.ids[0]!));
    await matchLikely(db, client, x.jobId, x.roundId);
    expect(find(x, HIRE)).toMatchObject({ personIds: [x.ids[0]], mine: true });
    expect(waitingChanges(page(x))).toEqual([]);
  });

  it("needs people to match to", async () => {
    const x = interview("Northwind Ledger", "Panel", day(5), []);
    await expect(matchLikely(ctx.database.db, fake({}).client, x.jobId, x.roundId)).rejects.toThrow(/who you're meeting/);
  });

  it("suggests a person's earlier questions when you meet them again, really asked ones first", () => {
    const { db } = ctx.database;
    const first = interview("Northwind Ledger", "Hiring manager", day(-10), [{ name: "Ana Ruiz", role: "Hiring manager" }]);
    addLikely(db, first.jobId, first.roundId, "How do you coach a new engineer?", first.ids[0]!);
    asked(first, "What did your last team miss?");
    const again = interview("Northwind Ledger", "Panel", day(5), [
      { id: first.ids[0], name: "Ana Ruiz", role: null },
      { name: "Ben Okafor", role: "Peer" },
    ]);
    const got = earlierSuggestions(db, page(again));
    expect(got.map((s) => [s.basis, s.question])).toEqual([
      ["asked", "What did your last team miss?"],
      ["person", "How do you coach a new engineer?"],
    ]);
    addEarlier(db, again.jobId, again.roundId, got[0]!.key);
    expect(find(again, "What did your last team miss?")).toMatchObject({ source: "asked_before", personIds: [first.ids[0]] });
    skipEarlier(db, again.jobId, again.roundId, got[1]!.key);
    expect(earlierSuggestions(db, page(again))).toEqual([]);
  });

  it("saves a question for a role and suggests it at another company, but not one naming the company", () => {
    const { db } = ctx.database;
    const x = panel();
    addLikely(db, x.jobId, x.roundId, "Why Northwind?", x.ids[0]!);
    const why = find(x, "Why Northwind?")!.ref;
    expect(() => saveLikelyForRole(db, x.jobId, x.roundId, ref(HIRE), true)).toThrow(/Pick who asks/);
    setLikelyAsker(db, x.jobId, x.roundId, ref(HIRE), x.ids[0]!);
    expect(saveLikelyForRole(db, x.jobId, x.roundId, ref(HIRE), true)).toEqual(["Hiring manager"]);
    saveLikelyForRole(db, x.jobId, x.roundId, ref(HIRE), true);
    saveLikelyForRole(db, x.jobId, x.roundId, why, true);
    expect([...savedForRole(db, page(x))].sort()).toEqual([why, ref(HIRE)].sort());
    expect(db.select().from(roleLikelyQuestions).all()).toHaveLength(2);
    // Reworded after saving: the saved wording is not offered back on the same interview.
    setLikelyWording(db, x.jobId, x.roundId, ref(HIRE), "Who would you hire first, and why?");
    expect(earlierSuggestions(db, page(x)).map((s) => s.question)).toEqual([]);

    const there = interview("Fernbrook Health", "Panel", day(9), [{ name: "Cy Moss", role: " hiring  Manager" }]);
    const got = earlierSuggestions(db, page(there));
    expect(got.map((s) => s.question)).toEqual([HIRE]);
    // Another kind of round, or another role, gets nothing.
    expect(earlierSuggestions(db, page(interview("Fernbrook Health", "Recruiter screen", day(9), [{ name: "Di Lau", role: "Hiring manager" }])))).toEqual([]);
    expect(earlierSuggestions(db, page(interview("Fernbrook Health", "Panel", day(9), [{ name: "Ed Poe", role: "Peer" }])))).toEqual([]);
    forgetRoleQuestion(db, got[0]!.savedId!);
    expect(earlierSuggestions(db, page(there))).toEqual([]);
  });

  it("moves edits to the person two records are merged into", () => {
    const { db } = ctx.database;
    const x = panel();
    setLikelyAsker(db, x.jobId, x.roundId, ref(HIRE), x.ids[0]!);
    const kept = db.insert(interviewers).values({ name: "Ana R.", companyId: x.coId }).returning().get().id;
    mergePerson(db, x.coId, x.ids[0]!, kept);
    expect(find(x, HIRE)?.personIds).toEqual([kept]);
  });

  it("keeps places for the job description's questions", () => {
    const { db } = ctx.database;
    const x = panel();
    const sheet = { content: { headline: "", pills: [], sections: { expected: Array.from({ length: 14 }, (_, i) => item("", { label: `Sheet question number ${i}?` })) } } };
    const add = (n: number) => {
      const q = db.insert(questions).values({ text: `Job description question number ${n}?`, category: "behavioral" }).returning().get();
      db.insert(roleQuestionTargets).values({ roleId: x.jobId, questionId: q.id, relevance: 3 }).run();
    };
    const sources = () => questionCards(db, { roleId: x.jobId, roundId: x.roundId, earlierRoundIds: [], sheet: sheet as never, people: [] }).map((c) => c.source);
    expect(sources()).toEqual(Array(12).fill("cheat_sheet"));
    add(1);
    expect(sources().filter((c) => c === "job_description")).toHaveLength(1);
    for (const n of [2, 3, 4, 5]) add(n);
    expect(sources()).toEqual([...Array(9).fill("cheat_sheet"), ...Array(3).fill("job_description")]);
  });
});
