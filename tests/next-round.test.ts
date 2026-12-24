import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { answerLibrary, attempts, companies, hiringSteps, interviewRounds, type JobOutcome, type JobStage, practiceSessions, questions, roles, scoreReviews, sourceDocuments } from "@/lib/db/schema";
import { chanceOfSplit, compare, luckLine, readRounds, type ReadRound } from "@/lib/next-round/compare";
import { loadRubrics } from "@/lib/rubrics";
import { nextRoundInsights, parseRoundResult, setRoundResult } from "@/lib/services/next-round";
import { createStory, linkAnswerToStory } from "@/lib/services/stories";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: fictional companies and answers.

const round = (id: string, date: string, extra: Partial<ReadRound> = {}): ReadRound => ({ id, name: `Round ${id}`, date, held: true, paused: false, result: null, ...extra });
const read = (job: { stage: JobStage; outcome: JobOutcome | null }, rounds: ReadRound[]) =>
  Object.fromEntries([...readRounds(job, rounds)].map(([id, r]) => [id, r.result]));

describe("how an interview went", () => {
  it("reads a later interview as passed and the last one before a no as not passed", () => {
    expect(read({ stage: "closed", outcome: "rejected" }, [round("a", "2026-10-01"), round("b", "2026-10-08")])).toEqual({ a: "passed", b: "not_passed" });
  });

  it("waits while the job is open, and after you withdrew", () => {
    expect(read({ stage: "onsite", outcome: null }, [round("a", "2026-10-01")])).toEqual({ a: "waiting" });
    expect(read({ stage: "closed", outcome: "withdrawn" }, [round("a", "2026-10-01")])).toEqual({ a: "waiting" });
  });

  it("counts every interview of a job that reached an offer as passed", () => {
    for (const job of [{ stage: "offer", outcome: null }, { stage: "closed", outcome: "accepted" }, { stage: "closed", outcome: "declined" }] as const) {
      expect(read(job, [round("a", "2026-10-01"), round("b", "2026-10-08")])).toEqual({ a: "passed", b: "passed" });
    }
  });

  it("does not let interviews on the same day pass each other", () => {
    expect(read({ stage: "closed", outcome: "rejected" }, [round("a", "2026-10-08"), round("b", "2026-10-08")])).toEqual({ a: "not_passed", b: "not_passed" });
    expect(read({ stage: "onsite", outcome: null }, [round("a", "2026-10-08"), round("b", "2026-10-08")])).toEqual({ a: "waiting", b: "waiting" });
  });

  it("takes a booked interview as a pass, unless it is on hold or the job said no before it", () => {
    const booked = round("b", "2026-12-30", { held: false });
    expect(read({ stage: "onsite", outcome: null }, [round("a", "2026-10-01"), booked])).toEqual({ a: "passed" });
    expect(read({ stage: "onsite", outcome: null }, [round("a", "2026-10-01"), { ...booked, paused: true }])).toEqual({ a: "waiting" });
    expect(read({ stage: "closed", outcome: "rejected" }, [round("a", "2026-10-01"), booked])).toEqual({ a: "not_passed" });
  });

  it("lets your own choice win and still says what it would have read", () => {
    const r = readRounds({ stage: "onsite", outcome: null }, [round("a", "2026-10-01", { result: "not_passed" })]).get("a");
    expect(r).toMatchObject({ result: "not_passed", auto: "waiting", set: "not_passed" });
  });
});

describe("comparing two groups", () => {
  it("counts exactly how often luck would split them", () => {
    // 3 beside 3, fully apart: 2 of the 20 ways to deal them.
    expect(chanceOfSplit([4, 5, 6], [1, 2, 3])).toBeCloseTo(0.1);
    // 4 beside 4, fully apart: 2 of 70.
    expect(chanceOfSplit([5, 6, 7, 8], [1, 2, 3, 4])).toBeCloseTo(2 / 70);
    expect(chanceOfSplit([1, 2, 3], [4, 5, 6])).toBeCloseTo(0.1);
    expect(chanceOfSplit([1, 1, 1], [1, 1, 1])).toBe(1);
    // Told or not, with ties: told in 3 of 3 and 0 of 3.
    expect(chanceOfSplit([1, 1, 1], [0, 0, 0])).toBeCloseTo(0.1);
  });

  it("says nothing about a difference below three on a side", () => {
    expect(compare([90, 95, 99], [10, 20])).toMatchObject({ verdict: "thin", luck: null, passed: 3, notPassed: 2 });
  });

  it("grades a difference by how rarely luck would make it", () => {
    expect(compare([4, 5, 6], [1, 2, 3]).verdict).toBe("early");
    expect(compare([5, 6, 7, 8], [1, 2, 3, 4]).verdict).toBe("look");
    expect(compare([1, 4, 5], [2, 3, 6]).verdict).toBe("same");
    expect(compare([4, 5, 6], [1, 2, 3])).toMatchObject({ passedAverage: 5, notPassedAverage: 2, middle: 3.5, passedAbove: 3, notPassedAbove: 0 });
  });

  it("puts luck in plain words", () => {
    expect(luckLine(0.1)).toContain("about 1 time in 10");
    expect(luckLine(0.001)).toContain("less than 1 time in 100");
    expect(luckLine(0.9)).toContain("about as often as not");
  });
});

describe("next round insights", () => {
  const NOW = new Date("2026-12-01T12:00:00");
  const rubrics = loadRubrics();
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

  const DEMO_STORY = "Three warehouses each kept a separate demo kit, so I merged them into one shared kit, trained every regional lead and halved the preparation time before evaluations.";
  const PLAIN = "I would start by listening to the people already there, then agree on what matters most and share a short plan with everyone involved before changing anything.";

  /** One job with a passed screen and a final interview that was not passed. */
  function job(n: number) {
    const { db } = ctx.database;
    const companyId = db.insert(companies).values({ name: `Acme ${n}` }).returning({ id: companies.id }).get().id;
    const roleId = db.insert(roles).values({ companyId, title: "Director of SE", stage: "closed", outcome: "rejected" }).returning({ id: roles.id }).get().id;
    const add = (name: string, kind: string, date: string, score: number, answer: string) => {
      const roundId = db.insert(interviewRounds).values({ roleId, name, date }).returning({ id: interviewRounds.id }).get().id;
      db.insert(hiringSteps).values({ roleId, position: 0, kind, name, interviewRoundId: roundId }).run();
      const parts = [
        { speaker: "s1", text: "Tell me about it." },
        { speaker: "s2", text: answer },
        { speaker: "s1", text: "And then?" },
        { speaker: "s2", text: `So, um, ${PLAIN}` },
      ];
      const docId = db
        .insert(sourceDocuments)
        .values({ kind: "transcript", format: "text", title: name, roleId, roundId, status: "done" as never, speakers: { speakers: [{ id: "s1", name: "Riley" }, { id: "s2", name: "You" }], parts } as never })
        .returning({ id: sourceDocuments.id })
        .get().id;
      const sessionId = db.insert(practiceSessions).values({ mode: "import", roleId, filters: { sourceDocId: docId } }).returning({ id: practiceSessions.id }).get().id;
      const ids = [1, 2].map((i) => {
        const questionId = db.insert(questions).values({ text: `${name} ${n} question ${i}`, category: "behavioral" }).returning({ id: questions.id }).get().id;
        return {
          questionId,
          attemptId: db
            .insert(attempts)
            .values({
              questionId,
              sessionId,
              attemptNo: 1,
              transcript: PLAIN,
              transcriptSource: "imported",
              rubricId: "behavioral",
              rubricVersion: 1,
              methodology: "classic",
              overallScore: (score - 1) * 25,
              status: "scored",
              dimensionScores: ["relevance", "structure", "specificity", "impact", "role_fit", "delivery"].map((key) => ({ key, score, rationale: "" })),
            })
            .returning({ id: attempts.id })
            .get().id,
        };
      });
      return { roundId, ids };
    };
    const screen = add("Recruiter screen", "recruiter_screen", `2026-10-0${n}`, 4, DEMO_STORY);
    const final = add("Hiring manager", "hiring_manager", `2026-11-0${n}`, 2, PLAIN);
    return { roleId, screen, final };
  }
  const insights = (kind?: string) => nextRoundInsights(ctx.database.db, rubrics, { now: NOW, kind });

  it("compares scores and style of passed and not passed interviews, with the counts", () => {
    [1, 2, 3].forEach(job);
    const n = insights();
    expect(n.totals).toEqual({ passed: 3, notPassed: 3, waiting: 0, skipped: 0 });
    const overall = n.measures.find((m) => m.key === "overall");
    expect(overall?.result).toMatchObject({ passed: 3, notPassed: 3, passedAverage: 75, notPassedAverage: 25, verdict: "early" });
    expect(n.measures.find((m) => m.key === "score:impact")?.result.passedAverage).toBe(4);
    // Delivery is counted from the call itself instead.
    expect(n.measures.some((m) => m.key === "score:delivery")).toBe(false);
    expect(n.measures.find((m) => m.key === "style:lead_in")?.result.verdict).toBe("same");
    // The clearest difference is listed first.
    expect(n.measures[0]?.result.verdict).toBe("early");
  });

  it("uses your own review of a score over the AI's", () => {
    const { screen } = job(1);
    for (const { attemptId } of screen.ids) {
      const all = (v: number) => Object.fromEntries(["relevance", "structure", "specificity", "impact", "role_fit", "delivery"].map((k) => [k, v]));
      ctx.database.db.insert(scoreReviews).values({ attemptId, methodology: "classic", rubricId: "behavioral", rubricVersion: 1, claudeScores: all(4), scores: all(5), notes: {} }).run();
    }
    const n = insights();
    expect(n.measures.find((m) => m.key === "overall")?.result.passedAverage).toBe(100);
    expect(n.measures.find((m) => m.key === "score:impact")?.result.passedAverage).toBe(5);
  });

  it("finds a story by its words or by the best answer saved from the interview", () => {
    const { db } = ctx.database;
    const jobs = [1, 2, 3].map(job);
    const demo = createStory(db, {
      title: "One demo kit",
      situation: "Three warehouses each kept a separate demo kit.",
      task: "Get to one shared kit.",
      action: "I merged the kits and trained every regional lead.",
      result: "Preparation time before evaluations halved.",
    });
    const saved = createStory(db, { title: "Quiet launch", situation: "Nobody knew the launch date.", task: "Fix it.", action: "I called suppliers.", result: "Launched on time." });
    createStory(db, { title: "Never told", situation: "A budget gap appeared.", task: "Close it.", action: "I renegotiated licenses.", result: "Saved a tenth." });
    const from = jobs[0]!.final.ids[0]!;
    const answerId = db
      .insert(answerLibrary)
      .values({ questionId: from.questionId, answer: [{ text: "Launched on time.", factIds: [], gap: null, framing: true }], promotedFromAttemptId: from.attemptId })
      .returning({ id: answerLibrary.id })
      .get().id;
    linkAnswerToStory(db, answerId, saved);

    const n = insights();
    expect(n.storyInterviews).toEqual({ passed: 3, notPassed: 3 });
    const row = (id: string) => n.stories.find((s) => s.id === id);
    expect(row(demo)?.result).toMatchObject({ passedAverage: 1, notPassedAverage: 0, verdict: "early" });
    expect(row(saved)?.told).toEqual([{ roundId: jobs[0]!.final.roundId, passed: false }]);
    expect(n.stories).toHaveLength(2);
  });

  it("compares one kind of round at a time and counts each kind", () => {
    [1, 2].forEach(job);
    const all = insights();
    const screen = all.kinds.find((k) => k.passed === 2);
    expect(screen).toMatchObject({ passed: 2, notPassed: 0 });
    const one = insights(screen!.key);
    expect(one.kind?.key).toBe(screen!.key);
    expect(one.measures.find((m) => m.key === "overall")?.result).toMatchObject({ passed: 2, notPassed: 0, verdict: "thin" });
    expect(insights("no-such-kind").kind).toBeNull();
  });

  it("keeps your choice of how an interview went, and can go back to automatic", () => {
    const { db } = ctx.database;
    const { final } = job(1);
    const reading = () => insights().interviews.find((i) => i.id === final.roundId)?.reading;
    setRoundResult(db, final.roundId, parseRoundResult("passed"));
    expect(reading()).toMatchObject({ result: "passed", auto: "not_passed" });
    setRoundResult(db, final.roundId, "skip");
    expect(insights().totals).toMatchObject({ passed: 1, notPassed: 0, skipped: 1 });
    setRoundResult(db, final.roundId, parseRoundResult(""));
    expect(reading()).toMatchObject({ result: "not_passed", set: null });
    expect(() => setRoundResult(db, "missing", "passed")).toThrow("no longer exists");
  });
});
