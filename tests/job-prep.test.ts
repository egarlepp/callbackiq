import type Anthropic from "@anthropic-ai/sdk";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClaudeClient } from "@/lib/ai/client";
import { decideFollowUp, debriefInput } from "@/lib/ai/mock-interview";
import { suggestAnswer } from "@/lib/ai/suggest-answer";
import { resolveThankYou, thankYouInput } from "@/lib/ai/thank-you";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { cheatSheets, companies, hiringSteps, researchBriefs, roles, sourceDocuments } from "@/lib/db/schema";
import { listProcess } from "@/lib/services/hiring-process";
import { buildJobBrief, jobContextBlock, MAX_BRIEF_CHARS, researchTakeaways, type JobBriefInput } from "@/lib/jobs/brief";
import { countdown, dueDate, interviewIsClose, offsetLabel, prepSteps, PREP_TEMPLATE } from "@/lib/jobs/prep";
import { prepTimeline } from "@/lib/jobs/prep-rounds";
import { addRound, createJob, getJob } from "@/lib/services/jobs";
import {
  addPrepStep,
  deletePrepStep,
  getJobBrief,
  jobBriefText,
  roundPrep,
  saveDebrief,
  setPrepDone,
  updateBriefSettings,
} from "@/lib/services/job-prep";
import { saveThankYouEdits, writeThankYou } from "@/lib/services/thank-you-notes";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only.
const usage = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0 };

function fakeClient(parsed: unknown) {
  const inputs: string[] = [];
  const parse = vi.fn(async (body: { messages: { content: string }[] }) => {
    inputs.push(body.messages[0]?.content ?? "");
    return { stop_reason: "end_turn", model: "claude-opus-5-5", usage, parsed_output: parsed };
  });
  return { client: new ClaudeClient({ sdk: { beta: { messages: { parse } } } as unknown as Anthropic }), inputs };
}

const BASE: JobBriefInput = {
  title: "Director of Solutions Engineering",
  company: "Larkspur Data",
  stage: "screen",
  nextRound: { name: "Panel", date: "2026-12-20", time: "14:00", interviewers: ["Cara Lin"] },
  analysis: { summary: "Leads the SE team.", competencies: [{ name: "Coaching", weight: 3 }] },
  competencies: [],
  researchMarkdown: "## What they do\nData.\n## What this means for your interview\n- They are scaling the SE team.\n- Expect forecasting questions.\n## Questions to ask them\n- Why now?",
  debriefs: [{ round: "Recruiter screen", date: "2026-12-15", topics: "team size, travel", improve: "shorter answers", nextSteps: "" }],
  notes: "They care most about forecasting.",
  excluded: [],
};

describe("job brief", () => {
  it("marks every line with its source and keeps only the research takeaways", () => {
    const brief = buildJobBrief(BASE);
    expect(brief.text).toContain("- [job] Role: Director of Solutions Engineering at Larkspur Data (stage: screen)");
    expect(brief.text).toContain("- [job] Next interview: Panel on 2026-12-20 at 14:00, with Cara Lin");
    expect(brief.text).toContain("- [job description] Competencies tested: Coaching (core)");
    expect(brief.text).toContain("- [web research] Research note: Expect forecasting questions.");
    expect(brief.text).not.toContain("Why now?");
    expect(brief.text).toContain("- [you] After the Recruiter screen (2026-12-15), topics discussed: team size, travel");
    expect(brief.text).toContain("- [you] After the Recruiter screen, to do better: shorter answers");
    expect(brief.text).toContain("- [you] They care most about forecasting.");
    expect(researchTakeaways(BASE.researchMarkdown ?? "")).toEqual(["They are scaling the SE team.", "Expect forecasting questions."]);
  });

  it("drops sections the user turned off, but never the job line", () => {
    const brief = buildJobBrief({ ...BASE, excluded: ["research", "notes", "job"] });
    expect(brief.text).not.toContain("[web research]");
    expect(brief.text).not.toContain("forecasting.");
    expect(brief.text).toContain("[job] Role:");
    expect(brief.sections.find((s) => s.key === "research")).toMatchObject({ off: true, included: false });
  });

  it("caps its size on the exact text sent, tags included", () => {
    const long = "x".repeat(5000);
    const brief = buildJobBrief({ ...BASE, notes: long, debriefs: [{ ...BASE.debriefs[0]!, topics: long }] });
    expect(brief.text?.length).toBeLessThanOrEqual(MAX_BRIEF_CHARS);
  });

  it("never exceeds the limit with many short lines, where the tags add up", () => {
    const lines = Array.from({ length: 400 }, (_, i) => `Note ${i}: short line`).join("\n");
    const debriefs = Array.from({ length: 12 }, (_, i) => ({ round: `Round ${i}`, date: "2026-12-01", topics: "a".repeat(300), improve: "b".repeat(200), nextSteps: "c".repeat(100) }));
    const brief = buildJobBrief({ ...BASE, notes: lines, debriefs });
    expect(brief.text?.length).toBeLessThanOrEqual(MAX_BRIEF_CHARS);
    expect(brief.cutChars).toBeGreaterThan(0);
  });

  it("shows what was left out of each section and why", () => {
    const topics = `${"word ".repeat(600)}THE-END`;
    const brief = buildJobBrief({ ...BASE, debriefs: [{ ...BASE.debriefs[0]!, topics }] });
    const deb = brief.sections.find((s) => s.key === "debriefs")!;
    expect(deb.cutBy).toBe("section");
    expect(deb.lines[0]).toMatch(/…$/);
    // The cut text is the rest of the shortened line plus the lines dropped after it.
    expect(deb.cut[0]).toMatch(/THE-END\.?$/);
    expect(deb.cut.some((c) => c.includes("to do better: shorter answers"))).toBe(true);
    expect(brief.text).not.toContain("THE-END");
    expect(brief.cutChars).toBe(deb.cut.reduce((n, c) => n + c.length, 0));
    expect(deb.fullChars).toBeGreaterThan(deb.lines.join("").length);
  });

  it("reports nothing cut when everything fits", () => {
    const brief = buildJobBrief(BASE);
    expect(brief.cutChars).toBe(0);
    expect(brief.sections.every((s) => s.cut.length === 0 && s.cutBy === null)).toBe(true);
  });

  it("is fenced as background and is not sent when no job is selected", () => {
    expect(jobContextBlock(null)).toBeNull();
    const block = jobContextBlock("- [job] Role: X");
    expect(block).toMatch(/^<job_context>/);
    expect(block).toContain("It is not evidence about the candidate");
  });
});

describe("prep countdown", () => {
  it("dates steps back from the interview, flags overdue ones and merges ticks, auto checks and custom steps", () => {
    expect(dueDate("2026-12-03", 7)).toBe("2026-11-26");
    const steps = prepSteps(
      "2026-12-20",
      "2026-12-16",
      [
        { id: "t1", key: "ask", title: null, offsetDays: null, doneAt: new Date() },
        { id: "c1", key: null, title: "Print the org chart", offsetDays: 2, doneAt: null },
      ],
      new Set(["analyzed"]),
    );
    expect(steps).toHaveLength(PREP_TEMPLATE.length + 1);
    expect(steps.find((s) => s.id === "analyze")).toMatchObject({ done: true, autoDone: true, overdue: false });
    // Four days out: a step whose date passed is "do now", not overdue.
    expect(steps.find((s) => s.id === "research")).toMatchObject({ done: false, overdue: false, dueNow: true, dueDate: "2026-12-13" });
    expect(steps.find((s) => s.id === "c1")).toMatchObject({ overdue: false, dueNow: false });
    expect(steps.find((s) => s.id === "ask")).toMatchObject({ done: true, autoDone: false });
    expect(steps.find((s) => s.id === "c1")).toMatchObject({ custom: true, dueDate: "2026-12-18" });
    expect(steps.map((s) => s.offsetDays)).toEqual([...steps.map((s) => s.offsetDays)].sort((a, b) => b - a));
    expect(offsetLabel(0)).toBe("Day of");
    expect(offsetLabel(-1)).toBe("1 day after");
    expect(countdown("2026-12-16", "2026-12-20")).toBe("4 days to go");
  });

  it("calls open steps overdue only inside 24 hours of the interview; after it, by their own date", () => {
    // The invite came the day before: the interview is tomorrow.
    const close = prepSteps("2026-12-17", "2026-12-16", [], new Set());
    expect(close.find((s) => s.id === "research")).toMatchObject({ overdue: true, dueNow: false });
    expect(close.find((s) => s.id === "debrief")).toMatchObject({ overdue: false, dueNow: false });
    // Passing the flag overrides the date rule: 30 hours to go is not close.
    const notClose = prepSteps("2026-12-17", "2026-12-16", [], new Set(), false);
    expect(notClose.find((s) => s.id === "research")).toMatchObject({ overdue: false, dueNow: true });
    // The day after: the debrief is overdue, the thank-you notes are due now.
    const after = prepSteps("2026-12-17", "2026-12-18", [], new Set(), true);
    expect(after.find((s) => s.id === "debrief")).toMatchObject({ overdue: true });
    expect(after.find((s) => s.id === "thanks")).toMatchObject({ overdue: false, dueNow: true });

    expect(interviewIsClose("2026-12-17", "09:00", "2026-12-16", new Date(2026, 11, 16, 9, 30))).toBe(true);
    expect(interviewIsClose("2026-12-17", "11:00", "2026-12-16", new Date(2026, 11, 16, 10, 0))).toBe(false);
    expect(interviewIsClose("2026-12-18", null, "2026-12-16")).toBe(false);
  });
});

describe("prep timeline", () => {
  const step = (id: string, number: number, state: "done" | "scheduled" | "to-schedule" | "skipped", interview: { id: string; date: string } | null) => ({
    id,
    number,
    name: `Round ${number}`,
    state,
    interview: interview ? { ...interview, time: null } : null,
  });
  const steps = [
    step("s1", 1, "done", { id: "i1", date: "2026-12-01" }),
    step("s2", 2, "skipped", null),
    step("s3", 3, "scheduled", { id: "i3", date: "2026-12-20" }),
    step("s4", 4, "to-schedule", null),
  ];

  it("shows the next interview by default, skips skipped rounds and keeps the Rounds numbering", () => {
    const t = prepTimeline(steps, [], "2026-12-16");
    expect(t.rounds.map((r) => [r.key, r.number])).toEqual([
      ["i1", 1],
      ["i3", 3],
      ["s4", 4],
    ]);
    expect(t.rounds[t.index]?.key).toBe("i3");
  });

  it("opens the round asked for, falls back to a round to book, then the last one", () => {
    expect(prepTimeline(steps, [], "2026-12-16", "i1").index).toBe(0);
    expect(prepTimeline(steps, [], "2026-12-16", "nope").index).toBe(1);
    expect(prepTimeline(steps, [], "2026-12-30").rounds[prepTimeline(steps, [], "2026-12-30").index]?.key).toBe("s4");
    expect(prepTimeline(steps.slice(0, 2), [], "2026-12-30").index).toBe(0);
    expect(prepTimeline([], [], "2026-12-16")).toEqual({ rounds: [], index: -1 });
  });

  it("keeps an interview that has no round in the process", () => {
    const t = prepTimeline(steps, [{ id: "i9", name: "Extra", date: "2026-12-18", time: null }, { id: "i1", name: "Round 1", date: "2026-12-01", time: null }], "2026-12-16");
    expect(t.rounds.map((r) => r.key)).toEqual(["i1", "i3", "s4", "i9"]);
    expect(t.rounds[t.index]?.key).toBe("i9");
  });
});

describe("thank-you drafts", () => {
  it("keeps one draft per interviewer in order, matching by name", () => {
    const drafts = resolveThankYou(
      {
        drafts: [
          { to: "Ben", subject: " Thanks ", body: "Hi Ben," },
          { to: "Ana Ruiz", subject: "Thank you", body: "Hi Ana," },
        ],
      },
      ["Ana Ruiz", "Ben Ko"],
    );
    expect(drafts).toEqual([
      { to: "Ana Ruiz", subject: "Thank you", body: "Hi Ana," },
      { to: "Ben Ko", subject: "Thanks", body: "Hi Ben," },
    ]);
  });
});

describe("job prep services", () => {
  let cleanup: () => void;
  let dir: string;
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

  const job = (company: string, date: string, who: string[]) =>
    createJob(ctx, {
      company,
      role: "Director of Solutions Engineering",
      pay: `PAY-SECRET-${company}`,
      round: { name: "Recruiter screen", date, time: null, interviewers: who, notes: null },
    });

  it("builds each job's brief from that job only (no cross-talk), and never includes pay", async () => {
    const { db } = ctx.database;
    const a = await job("Alpha Co", "2026-12-10", ["Ana Ruiz"]);
    const b = await job("Beta Co", "2026-12-10", ["Ben Ko"]);
    updateBriefSettings(db, a, { notes: "ALPHA-NOTE", excluded: [] });
    updateBriefSettings(db, b, { notes: "BETA-NOTE", excluded: [] });
    const roundOf = (id: string) => getJob(db, id)!.rounds[0]!.id;
    await saveDebrief(ctx, roundOf(a), { rating: 4, topics: "ALPHA-TOPIC", wentWell: "", improve: "", nextSteps: "" });
    await saveDebrief(ctx, roundOf(b), { rating: 2, topics: "BETA-TOPIC", wentWell: "", improve: "", nextSteps: "" });
    const companyB = db.select().from(roles).where(eq(roles.id, b)).get()!.companyId!;
    db.insert(researchBriefs)
      .values({ companyId: companyB, briefMarkdown: "## What this means for your interview\n- BETA-RESEARCH", sources: [] })
      .run();
    db.update(roles)
      .set({ jdAnalysis: { summary: "BETA-JD", competencies: [] } })
      .where(eq(roles.id, b))
      .run();

    const briefA = getJobBrief(db, a, "2026-12-11")!.text!;
    expect(briefA).toContain("ALPHA-NOTE");
    expect(briefA).toContain("ALPHA-TOPIC");
    expect(briefA).not.toMatch(/BETA|Beta Co|Ben Ko/);
    expect(briefA).not.toContain("PAY-SECRET");
    expect(getJobBrief(db, b, "2026-12-11")!.text).toContain("BETA-RESEARCH");
    expect(jobBriefText(db, null)).toBeNull();

    // The prompts themselves: a thank-you for job A carries A's brief and nothing of B's.
    const { client, inputs } = fakeClient({ drafts: [{ to: "Ana Ruiz", subject: "Thank you", body: "Hi Ana, thanks for the time today." }] });
    expect(await writeThankYou(db, client, roundOf(a))).toBe(1);
    expect(inputs[0]).toContain("<job_context>");
    expect(inputs[0]).toContain("ALPHA-NOTE");
    expect(inputs[0]).not.toMatch(/BETA|Beta Co|Ben Ko|PAY-SECRET/);
    expect(getJob(db, a)!.rounds[0]!.thankYou).toEqual([
      { to: "Ana Ruiz", subject: "Thank you", body: "Hi Ana, thanks for the time today.", interviewerId: expect.any(String), sentAt: null },
    ]);

    saveThankYouEdits(db, roundOf(a), [{ subject: "Thanks", body: "Edited." }]);
    expect(getJob(db, a)!.rounds[0]!.thankYou?.[0]?.body).toBe("Edited.");
  });

  it("adds the brief to suggested answers and mock prompts only when given, as background", async () => {
    const brief = "- [you] ALPHA-NOTE";
    const suggestion = fakeClient({ sentences: [{ text: "I led it.", factRefs: [], gap: null, framing: false, part: null }] });
    await suggestAnswer(suggestion.client, { methodology: "classic", category: "behavioral", question: "Q?", answer: "A.", fixes: [], facts: [], jobBrief: brief });
    await suggestAnswer(suggestion.client, { methodology: "classic", category: "behavioral", question: "Q?", answer: "A.", fixes: [], facts: [] });
    expect(suggestion.inputs[0]).toContain("<job_context>");
    expect(suggestion.inputs[1]).not.toContain("job_context");

    const follow = fakeClient({ followUp: null, reason: "fine" });
    await decideFollowUp(follow.client, { question: "Q?", answer: "A.", roleCompetencies: [], jobBrief: brief });
    expect(follow.inputs[0]).toContain("ALPHA-NOTE");
    expect(debriefInput({ methodology: "classic", roleTitle: null, company: null, competencies: [], turns: [], jobBrief: brief })).toContain("<job_context>");
    expect(debriefInput({ methodology: "classic", roleTitle: null, company: null, competencies: [], turns: [] })).not.toContain("job_context");
    expect(thankYouInput({ roundName: "Panel", date: "2026-12-20", interviewers: [], topics: "", wentWell: "", nextSteps: "", jobBrief: null })).not.toContain(
      "job_context",
    );
  });

  it("ticks steps, adds custom ones and ticks some from what the app saw", async () => {
    const { db } = ctx.database;
    const roleId = await job("Alpha Co", "2026-12-20", []);
    const roundId = getJob(db, roleId)!.rounds[0]!.id;
    const step = (id: string) => roundPrep(db, roundId, "2026-12-16").find((s) => s.id === id)!;

    expect(step("analyze").done).toBe(false);
    db.update(roles).set({ analyzedAt: new Date() }).where(eq(roles.id, roleId)).run();
    expect(step("analyze")).toMatchObject({ done: true, autoDone: true });

    // The cheat sheet step ticks itself once a sheet exists for the interview, or for the round it was booked as.
    expect(step("sheet")).toMatchObject({ done: false, link: "sheet" });
    listProcess(db, roleId, "2026-12-16");
    const stepRow = db.select({ id: hiringSteps.id }).from(hiringSteps).where(eq(hiringSteps.interviewRoundId, roundId)).get();
    expect(stepRow).toBeDefined();
    const sheet = { roleId, mode: "attached" as const, content: { headline: "", pills: [], sections: {} }, sources: [] };
    const attached = db.insert(cheatSheets).values({ ...sheet, hiringStepId: stepRow!.id }).returning({ id: cheatSheets.id }).get();
    expect(step("sheet")).toMatchObject({ done: true, autoDone: true });
    db.delete(cheatSheets).where(eq(cheatSheets.id, attached.id)).run();
    expect(step("sheet").done).toBe(false);
    db.insert(cheatSheets).values({ ...sheet, roundId, mode: "prompt_pack" }).run();
    expect(step("sheet")).toMatchObject({ done: true, autoDone: true });

    expect(setPrepDone(db, roundId, "ask", true)).toBe(roleId);
    expect(step("ask").done).toBe(true);
    setPrepDone(db, roundId, "ask", false);
    expect(step("ask").done).toBe(false);

    const custom = addPrepStep(db, roundId, { title: "Print the org chart", offsetDays: 2 });
    setPrepDone(db, roundId, custom, true);
    expect(step(custom)).toMatchObject({ custom: true, done: true });
    deletePrepStep(db, roundId, custom);
    expect(roundPrep(db, roundId, "2026-12-16").some((s) => s.id === custom)).toBe(false);
    // Built-in ticks cannot be deleted as if they were custom steps.
    deletePrepStep(db, roundId, "ask");

    expect(() => addPrepStep(db, roundId, { title: " ", offsetDays: 1 })).toThrow();
    await saveDebrief(ctx, roundId, { rating: null, topics: "", wentWell: "", improve: "", nextSteps: "" });
    expect(step("debrief")).toMatchObject({ done: true, autoDone: true });
  });

  it("imports debrief topics as interview notes tagged with the job", async () => {
    const { db } = ctx.database;
    const roleId = await job("Alpha Co", "2026-12-10", ["Ana Ruiz"]);
    const roundId = addRound(db, roleId, { name: "Panel", date: "2026-12-11", time: null, interviewers: ["Ben Ko"], notes: null });
    const { sourceId } = await saveDebrief(
      ctx,
      roundId,
      { rating: 5, topics: "How would you structure the first 90 days? Tell me about a lost deal.", wentWell: "", improve: "", nextSteps: "" },
      { importAsNotes: true },
    );
    const doc = db.select().from(sourceDocuments).where(eq(sourceDocuments.id, sourceId!)).get()!;
    expect(doc).toMatchObject({ kind: "notes", roleId, interviewDate: "2026-12-11", interviewerHints: ["Ben Ko"] });
    expect(db.select().from(companies).where(eq(companies.id, doc.companyId!)).get()?.name).toBe("Alpha Co");
  });
});
