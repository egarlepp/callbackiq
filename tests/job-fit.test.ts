import type Anthropic from "@anthropic-ai/sdk";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AnalysisOutput } from "@/lib/ai/analyze-job";
import { ClaudeClient } from "@/lib/ai/client";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { interviewRounds, questions, questionSources } from "@/lib/db/schema";
import { cleanEvidence, competencyPercent, highlightPosting, jobReadiness, parseFitView } from "@/lib/jobs/fit";
import { jobFitHref } from "@/lib/links";
import { jobFitSummaries, jobsPageMetrics } from "@/lib/services/job-fit";
import { createJob } from "@/lib/services/jobs";
import { analyzeRole, attachJobDescription } from "@/lib/services/targeting";
import { NAV, headerLinks } from "@/components/nav";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

const none = { classic: 0, demo: 0 };

describe("job readiness", () => {
  it("scores a competency by questions, practice and a verified best answer", () => {
    expect(competencyPercent({ name: "Gap", weight: 3, questions: 0, practiced: 0, verifiedAnswers: none })).toBe(0);
    expect(competencyPercent({ name: "Asked", weight: 2, questions: 4, practiced: 0, verifiedAnswers: none })).toBe(33);
    expect(competencyPercent({ name: "Half", weight: 2, questions: 4, practiced: 2, verifiedAnswers: none })).toBe(50);
    expect(competencyPercent({ name: "Done", weight: 2, questions: 2, practiced: 2, verifiedAnswers: { classic: 0, demo: 1 } })).toBe(100);
  });

  it("weights core competencies, counts gaps and is null before analysis", () => {
    expect(jobReadiness([])).toBeNull();
    const r = jobReadiness([
      { name: "Hiring", weight: 3, questions: 2, practiced: 2, verifiedAnswers: { classic: 1, demo: 0 } },
      { name: "Partners", weight: 1, questions: 0, practiced: 0, verifiedAnswers: none },
    ])!;
    expect(r).toEqual({ percent: 75, total: 2, covered: 1, gaps: ["Partners"] });
  });

  it("reads the view from the URL or cookie only when it is a known one", () => {
    expect(parseFitView("side")).toBe("side");
    expect(parseFitView("cards")).toBeNull();
    expect(parseFitView(undefined)).toBeNull();
  });
});

describe("highlighting the posting", () => {
  const posting = "You will build and scale  a team of SEs.\nPresent to C-level buyers and coach engineers.";

  it("marks each competency's evidence once, ignoring case, spacing and quote marks", () => {
    expect(cleanEvidence("“…build and scale a team…”")).toBe("build and scale a team");
    const segs = highlightPosting(posting, ["Build and scale a team", null, "\"present to c-level buyers\"", "not in the posting"]);
    expect(segs.filter((s) => s.competency !== undefined).map((s) => [s.text, s.competency])).toEqual([
      ["build and scale  a team", 0],
      ["Present to C-level buyers", 2],
    ]);
    expect(segs.map((s) => s.text).join("")).toBe(posting);
  });

  it("keeps the earlier of two overlapping marks", () => {
    const segs = highlightPosting(posting, ["coach engineers", "and coach"]);
    expect(segs.filter((s) => s.competency !== undefined).map((s) => s.competency)).toEqual([1]);
  });
});

describe("Jobs page links and navigation", () => {
  it("sends Job Fit links to the Jobs page's tab", () => {
    expect(jobFitHref()).toBe("/jobs?tab=fit");
    expect(jobFitHref("r 1", { view: "matrix", hash: "practice" })).toBe("/jobs?tab=fit&job=r+1&view=matrix#practice");
  });

  it("drops the separate Job descriptions page from the Jobs menu, keeping old links under Jobs", () => {
    const hrefs = headerLinks().map((l) => l.href);
    expect(hrefs).not.toContain("/targeting");
    const jobs = NAV.flatMap((e) => ("sections" in e ? e.sections.flatMap((s) => s.items) : [])).find((l) => l.href === "/jobs");
    expect(jobs?.also).toContain("/targeting");
    expect(readFileSync("src/app/targeting/[roleId]/page.tsx", "utf8")).toContain("redirect(jobFitHref(roleId))");
  });
});

describe("job fit summaries", () => {
  let dir: string;
  let cleanup: () => void;
  let runtime: AppRuntime;
  let ctx: UnlockedContext;

  beforeEach(async () => {
    ({ dir, cleanup } = makeTempDir());
    runtime = new AppRuntime(loadConfig({ CALLBACKIQ_DATA_DIR: dir }));
    await runtime.setup(PASSPHRASE, FAST_KDF);
    ctx = runtime.require();
  });
  afterEach(() => {
    runtime.lock();
    cleanup();
  });

  it("tracks each job from no job description to added to analyzed, with page numbers", async () => {
    const { db } = ctx.database;
    const bare = await createJob(ctx, { company: "Tessellate Cloud", role: "SE Leader", pay: null, stage: "applied" });
    const target = await createJob(ctx, { company: "Northwind Analytics", role: "Director, Solutions Engineering", pay: null, stage: "screen" });
    const q = db.insert(questions).values({ text: "How do you scale an SE team?", category: "behavioral" }).returning().get().id;
    db.insert(questionSources).values({ questionId: q }).run();
    db.insert(interviewRounds).values({ roleId: target, name: "Panel", date: "2026-12-18" }).run();
    db.insert(interviewRounds).values({ roleId: target, name: "Final", date: "2027-01-20" }).run();

    let fits = jobFitSummaries(db);
    expect(fits.get(bare)?.state).toBe("none");
    expect(fits.get(target)?.state).toBe("none");

    await attachJobDescription(ctx, target, {
      text: "Northwind is hiring a director to build and scale a team of Solutions Engineers and to work with SI partners on joint pursuits.",
      fileName: null,
    });
    fits = jobFitSummaries(db);
    expect(fits.get(target)).toMatchObject({ state: "added", readiness: null });
    expect(fits.get(target)?.addedAt).toBeInstanceOf(Date);

    const analysis: AnalysisOutput = {
      company: "Northwind Analytics",
      title: "Director, Solutions Engineering",
      summary: "Builds the SE team.",
      competencies: [
        { name: "Team building", weight: 3, evidence: "build and scale a team of Solutions Engineers" },
        { name: "Partner ecosystem", weight: 1, evidence: "work with SI partners" },
      ],
      relevantQuestions: [{ ref: "Q1", relevance: 3, competencies: ["Team building"] }],
      predictedQuestions: [],
    };
    const parse = vi.fn(async () => ({ stop_reason: "end_turn", model: "claude-opus-5-5", usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0 }, parsed_output: analysis }));
    const client = new ClaudeClient({ sdk: { beta: { messages: { parse } } } as unknown as Anthropic });
    expect((await analyzeRole(ctx, client, target)).ok).toBe(true);

    fits = jobFitSummaries(db);
    expect(fits.get(target)).toMatchObject({ state: "analyzed", readiness: { percent: 25, total: 2, covered: 1, gaps: ["Partner ecosystem"] } });
    expect(jobsPageMetrics(db, fits, "2026-12-17", "2026-12-23")).toEqual({ jobs: 2, interviewsThisWeek: 1, analyzed: 1, averageReadiness: 25, gaps: 1 });
  });
});
