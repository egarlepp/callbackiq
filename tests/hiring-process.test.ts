import type Anthropic from "@anthropic-ai/sdk";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClaudeClient } from "@/lib/ai/client";
import { processInput, resolveProcess, type ProcessRequest } from "@/lib/ai/hiring-process";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { hiringSteps, interviewRounds, questions, roles } from "@/lib/db/schema";
import { canonicalRoundLabel, kindForName, ROUND_KIND_LABELS, ROUND_KINDS, roundChoices } from "@/lib/jobs/round-catalog";
import { DEFAULT_ROUNDS, filterOptions } from "@/lib/services/bank";
import {
  addStep,
  addStepsByName,
  MAX_QUICK_ROUNDS,
  applyProposal,
  bookStep,
  jobsRoundProgress,
  deleteStep,
  getProposal,
  linkStepToInterview,
  listProcess,
  markStepDone,
  moveStep,
  processCounts,
  questionsByKind,
  readProcessWithClaude,
  restoreStep,
  roundProgress,
  skipStep,
  updateStep,
} from "@/lib/services/hiring-process";
import { getJobBrief, saveDebrief } from "@/lib/services/job-prep";
import { addRound, createJob, deleteRound, getJob } from "@/lib/services/jobs";
import { attachRoundTranscript } from "@/lib/services/round-prep";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: no real companies, people or interviews.
const TODAY = "2026-12-14";
const usage = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0 };

function fakeClient(...outputs: unknown[]) {
  const inputs: string[] = [];
  let i = 0;
  const parse = vi.fn(async (body: { messages: { content: string }[] }) => {
    inputs.push(body.messages[0]?.content ?? "");
    const out = outputs[Math.min(i, outputs.length - 1)];
    i += 1;
    return { stop_reason: "end_turn", model: "claude-opus-5-5", usage, parsed_output: out };
  });
  return { client: new ClaudeClient({ sdk: { beta: { messages: { parse } } } as unknown as Anthropic }), inputs };
}

const blank = { kind: "", name: "", who: "", when: "", format: "", quote: "", source: "", matches: "", detail: "" };

describe("round catalog", () => {
  it("has unique keys and labels in five groups, with SE favorites", () => {
    expect(ROUND_KINDS.length).toBe(41);
    expect(new Set(ROUND_KINDS.map((k) => k.key)).size).toBe(ROUND_KINDS.length);
    expect(new Set(ROUND_KINDS.map((k) => k.label.toLowerCase())).size).toBe(ROUND_KINDS.length);
    expect(ROUND_KINDS.filter((k) => k.se).map((k) => k.label)).toEqual(
      expect.arrayContaining(["Product demo", "Discovery role play", "Presentation", "30/60/90-day plan", "Deal review", "Meet your team"]),
    );
  });

  it("is the Asked in list, and maps the old defaults onto catalog kinds", () => {
    expect(DEFAULT_ROUNDS).toBe(ROUND_KIND_LABELS);
    const old: Record<string, string> = {
      "Recruiter screen": "Recruiter screen",
      "Hiring manager round": "Hiring manager interview",
      "Technical round": "Technical deep dive",
      "Leadership round": "Executive interview",
      "Executive round": "Executive interview",
      "Sales leader round": "Cross-functional partner",
      "Team panel": "Panel interview",
      "Final round": "Final interview",
    };
    for (const [tag, label] of Object.entries(old)) expect(canonicalRoundLabel(tag)).toBe(label);
    expect(kindForName("Round 3: demo with the SEs")?.key).toBe("product-demo");
    expect(kindForName("30/60/90 plan")?.key).toBe("plan-30-60-90");
    expect(kindForName("Executive presentation")?.key).toBe("presentation");
    expect(kindForName("Coffee with Sam")).toBeNull();
  });

  it("offers catalog kinds first, then tags in use that are not catalog names or aliases", () => {
    const choices = roundChoices(["Team panel", "Coffee chat", "coffee chat", "Product demo"]);
    expect(choices.slice(0, ROUND_KIND_LABELS.length)).toEqual([...ROUND_KIND_LABELS]);
    expect(choices.slice(ROUND_KIND_LABELS.length)).toEqual(["Coffee chat"]);
  });
});

describe("resolving Claude's read", () => {
  const req: ProcessRequest = {
    job: "Director of SE at Northwind Ledger",
    steps: [
      { id: "s1", name: "Recruiter screen", kind: "recruiter-screen", who: null, state: "done" },
      { id: "s2", name: "Hiring manager", kind: "hiring-manager", who: "Robin Hale", state: "done" },
    ],
    documents: [{ title: "Round 2 transcript", text: "Robin: After that you would meet Product, CS and RevOps together.\nThe last conversation is usually with Mira." }],
  };

  it("checks kinds and quotes, matches each step once, and places new rounds after the last match", () => {
    const out = resolveProcess(
      {
        steps: [
          { ...blank, kind: "recruiter-screen", name: "Recruiter screen", matches: "R1" },
          { ...blank, kind: "hiring-manager", name: "Hiring manager", matches: "R2", detail: "45 minutes, video" },
          { ...blank, kind: "round-table", name: "Cross-functional round table", who: "Product, CS, RevOps", quote: "After that you would meet Product, CS and RevOps together.", source: "Round 2 transcript" },
          { ...blank, kind: "not-a-kind", name: "Founder call", quote: "“The last conversation is usually with Mira.”", source: "Made up title", matches: "R2" },
          { ...blank, kind: "offer", name: "Offer call", quote: "We will send an offer by Friday." },
          { ...blank, kind: "round-table", name: "Cross-functional round table" },
        ],
      },
      req,
    );
    expect(out.map((s) => [s.name, s.matchesStepId, s.afterStepId, s.kind, s.quoteFound])).toEqual([
      ["Recruiter screen", "s1", null, "recruiter-screen", false],
      ["Hiring manager", "s2", null, "hiring-manager", false],
      ["Cross-functional round table", null, "s2", "round-table", true],
      ["Founder call", null, "s2", null, true],
      ["Offer call", null, "s2", "offer", false],
    ]);
    expect(out[1]?.detail).toBe("45 minutes, video");
    expect(out[3]).toMatchObject({ quote: "The last conversation is usually with Mira.", source: "What the AI read" });
    expect(out[4]).toMatchObject({ quote: "", source: "" });
  });

  it("sends the current list and the documents, fenced", () => {
    const input = processInput(req);
    expect(input).toContain("R2: Hiring manager [hiring-manager], with Robin Hale (done)");
    expect(input).toContain('<document title="Round 2 transcript">');
  });
});

describe("a job's hiring process", () => {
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

  const job = () => createJob(ctx, { company: "Northwind Ledger", role: "Director of Solutions Engineering", pay: "$999k secret" });
  const iv = (name: string, date: string) => ({ name, date, time: null, interviewers: [], notes: null });

  it("gives every interview a round, in date order, and books a planned round that fits", async () => {
    const { db } = ctx.database;
    const roleId = await job();
    const demo = addStep(db, roleId, { kind: "product-demo", who: "Two senior SEs" });
    addRound(db, roleId, iv("Hiring manager", "2026-12-11"));
    addRound(db, roleId, iv("Recruiter screen", "2026-12-04"));
    addRound(db, roleId, iv("Demo with the SEs", "2026-12-17"));
    const steps = listProcess(db, roleId, TODAY);
    expect(steps.map((s) => [s.number, s.name, s.state, s.source])).toEqual([
      [1, "Recruiter screen", "done", "interview"],
      [2, "Hiring manager", "done", "interview"],
      [3, "Product demo", "scheduled", "mine"],
    ]);
    expect(steps[2]?.id).toBe(demo);
    expect(steps[2]?.who).toBe("Two senior SEs");
    // Reading again changes nothing.
    expect(listProcess(db, roleId, TODAY).map((s) => s.id)).toEqual(steps.map((s) => s.id));
  });

  it("quick-adds rounds by name alone, in order, matching catalog kinds", async () => {
    const { db } = ctx.database;
    const roleId = await job();
    const first = addStepsByName(db, roleId, ["Recruiter screen"], "end", "recruiter-screen");
    const many = addStepsByName(db, roleId, ["1. Hiring manager", "", "- Panel with the SE team", "• Coffee with the founders", "Offer"]);
    expect(many.map((s) => s.name)).toEqual(["Hiring manager", "Panel with the SE team", "Coffee with the founders", "Offer"]);
    const steps = listProcess(db, roleId, TODAY);
    expect(steps.map((s) => [s.number, s.name, s.kind?.key ?? null, s.state, s.who, s.interview])).toEqual([
      [1, "Recruiter screen", "recruiter-screen", "to-schedule", null, null],
      [2, "Hiring manager", "hiring-manager", "to-schedule", null, null],
      [3, "Panel with the SE team", "panel", "to-schedule", null, null],
      [4, "Coffee with the founders", null, "to-schedule", null, null],
      [5, "Offer", "offer", "to-schedule", null, null],
    ]);
    // Several placed after round 1 keep their typed order.
    const mid = addStepsByName(db, roleId, ["Presentation", "Case study"], { after: first[0]!.id });
    expect(listProcess(db, roleId, TODAY).slice(1, 3).map((s) => s.id)).toEqual(mid.map((s) => s.id));
    // A picked kind only applies to a single name.
    expect(addStepsByName(db, roleId, ["A", "B"], "end", "panel").map((s) => s.name)).toEqual(["A", "B"]);
    expect(listProcess(db, roleId, TODAY).at(-1)?.kind).toBeNull();
    expect(() => addStepsByName(db, roleId, ["", "  "])).toThrow(/name of a round/);
    expect(() => addStepsByName(db, roleId, Array.from({ length: MAX_QUICK_ROUNDS + 1 }, (_, i) => `Round ${i}`))).toThrow(/at most/);
  });

  it("marks a round done without a date or people, and undoes it", async () => {
    const { db } = ctx.database;
    const roleId = await job();
    const [screen, hm] = addStepsByName(db, roleId, ["Recruiter screen", "Hiring manager"]);
    markStepDone(db, screen!.id);
    let steps = listProcess(db, roleId, TODAY);
    expect(steps.map((s) => [s.name, s.state, s.markedDone, s.interview])).toEqual([
      ["Recruiter screen", "done", true, null],
      ["Hiring manager", "to-schedule", false, null],
    ]);
    expect(processCounts(steps)).toMatchObject({ total: 2, done: 1, toSchedule: 1 });
    // A later interview of the same kind books the planned round, not the one already done.
    addRound(db, roleId, iv("Hiring manager interview", "2026-12-20"));
    markStepDone(db, hm!.id);
    addRound(db, roleId, iv("Recruiter screen", "2026-12-02"));
    steps = listProcess(db, roleId, TODAY);
    expect(steps.map((s) => [s.name, s.state, s.interview?.date ?? null])).toEqual([
      ["Recruiter screen", "done", "2026-12-02"],
      ["Hiring manager", "done", "2026-12-20"],
    ]);
    restoreStep(db, hm!.id);
    expect(listProcess(db, roleId, TODAY)[1]?.state).toBe("scheduled");
  });

  it("adds, places, moves, skips and counts rounds", async () => {
    const { db } = ctx.database;
    const roleId = await job();
    const a = addStep(db, roleId, { kind: "recruiter-screen" });
    const c = addStep(db, roleId, { kind: "founder" });
    const b = addStep(db, roleId, { kind: "round-table", name: "Team round table", minutes: "60", format: "onsite" }, { after: a });
    const z = addStep(db, roleId, { name: "Coffee with the team", isFinal: true }, "start");
    expect(listProcess(db, roleId, TODAY).map((s) => s.id)).toEqual([z, a, b, c]);
    moveStep(db, z, 1);
    moveStep(db, c, 1); // already last: no change
    expect(listProcess(db, roleId, TODAY).map((s) => s.id)).toEqual([a, z, b, c]);
    skipStep(db, z, "  Not needed  ");
    const steps = listProcess(db, roleId, TODAY);
    expect(steps[1]).toMatchObject({ state: "skipped", skipReason: "Not needed", isFinal: true, kind: null });
    expect(steps[2]).toMatchObject({ name: "Team round table", minutes: 60, format: "onsite" });
    expect(processCounts(steps)).toEqual({ total: 3, done: 0, scheduled: 0, toSchedule: 3, paused: 0, skipped: 1 });
    restoreStep(db, z);
    expect(processCounts(listProcess(db, roleId, TODAY)).toSchedule).toBe(4);
    expect(() => addStep(db, roleId, { kind: "nope" })).toThrow(/Pick a kind/);
  });

  it("reads progress as current / planned, skipping skipped rounds, for the jobs tables", async () => {
    const { db } = ctx.database;
    const roleId = await job();
    const other = await createJob(ctx, { company: "Contoso Freight", role: "SE Manager" });
    expect(roundProgress(listProcess(db, roleId, TODAY))).toBeNull();
    const [screen, take, hm, panel, offer] = addStepsByName(db, roleId, ["Recruiter screen", "Take-home", "Hiring manager", "Panel", "Offer"]);
    // Nothing done yet: the first round is current.
    expect(roundProgress(listProcess(db, roleId, TODAY))).toMatchObject({ current: 1, total: 5, step: { id: screen!.id } });
    markStepDone(db, screen!.id);
    skipStep(db, take!.id, null);
    addRound(db, roleId, iv("Hiring manager interview", TODAY));
    // Round 2 of 4: the take-home is skipped, the interview booked for today is current.
    expect(roundProgress(listProcess(db, roleId, TODAY))).toEqual({
      current: 2,
      total: 4,
      step: { id: hm!.id, name: "Hiring manager", state: "scheduled", stateLabel: "Scheduled" },
    });
    for (const s of [hm, panel, offer]) markStepDone(db, s!.id);
    // All done: the last round, 4 / 4.
    expect(roundProgress(listProcess(db, roleId, TODAY))).toMatchObject({ current: 4, total: 4, step: { id: offer!.id } });
    // Every round skipped reads as no plan.
    const only = addStep(db, other, { kind: "recruiter-screen" });
    skipStep(db, only, null);
    const byJob = jobsRoundProgress(db, [roleId, other, roleId], TODAY);
    expect([...byJob.keys()]).toEqual([roleId]);
  });

  it("books a round as an interview named like it, and renames the interview with the round", async () => {
    const { db } = ctx.database;
    const roleId = await job();
    const step = addStep(db, roleId, { kind: "presentation", name: "Demo presentation" });
    const roundId = bookStep(db, step, { date: "2026-12-17", time: "14:00", interviewers: [{ name: "Robin Hale", role: "Hiring manager" }], notes: null });
    expect(getJob(db, roleId)?.rounds.map((r) => [r.id, r.name, r.people.map(({ name, role }) => ({ name, role }))])).toEqual([[roundId, "Demo presentation", [{ name: "Robin Hale", role: "Hiring manager" }]]]);
    expect(listProcess(db, roleId, TODAY)[0]).toMatchObject({ state: "scheduled", interview: { id: roundId, time: "14:00" } });
    expect(() => bookStep(db, step, { date: "2026-12-18", time: null, interviewers: [], notes: null })).toThrow(/already booked/);
    updateStep(db, step, { kind: "presentation", name: "Panel presentation" });
    expect(db.select({ n: interviewRounds.name }).from(interviewRounds).where(eq(interviewRounds.id, roundId)).get()?.n).toBe("Panel presentation");
  });

  it("removing a round keeps its interview unless asked, and deleting the interview unbooks the round", async () => {
    const { db } = ctx.database;
    const roleId = await job();
    const step = addStep(db, roleId, { kind: "peer" });
    const roundId = bookStep(db, step, { date: "2026-12-20", time: null, interviewers: [], notes: null });
    deleteStep(db, step);
    const back = listProcess(db, roleId, TODAY);
    expect(back.map((s) => [s.name, s.source, s.interview?.id])).toEqual([["Peer interview", "interview", roundId]]);
    deleteRound(db, roundId);
    expect(listProcess(db, roleId, TODAY)[0]).toMatchObject({ state: "to-schedule", interview: null });
    const again = bookStep(db, back[0]!.id, { date: "2026-12-21", time: null, interviewers: [], notes: null });
    deleteStep(db, back[0]!.id, true);
    expect(db.select().from(interviewRounds).where(eq(interviewRounds.id, again)).get()).toBeUndefined();
    expect(listProcess(db, roleId, TODAY)).toEqual([]);
  });

  it("links a planned round to an interview added elsewhere, merging the round made for it", async () => {
    const { db } = ctx.database;
    const roleId = await job();
    const other = await createJob(ctx, { company: "Calder Freight", role: "VP Solutions" });
    const planned = addStep(db, roleId, { kind: "founder" });
    const roundId = addRound(db, roleId, iv("Chat with Mira", "2026-12-22"));
    expect(listProcess(db, roleId, TODAY)).toHaveLength(2);
    linkStepToInterview(db, planned, roundId);
    expect(listProcess(db, roleId, TODAY).map((s) => [s.id, s.interview?.id])).toEqual([[planned, roundId]]);
    const elsewhere = addRound(db, other, iv("Screen", "2026-12-01"));
    const spare = addStep(db, roleId, { kind: "offer" });
    expect(() => linkStepToInterview(db, spare, elsewhere)).toThrow(/different job/);
  });

  it("counts bank questions by kind, through old tag names too", async () => {
    const { db } = ctx.database;
    db.insert(questions).values({ text: "Walk us through a demo.", category: "technical", askedIn: ["Product demo", "Team panel"] }).run();
    db.insert(questions).values({ text: "Who is on the panel?", category: "situational", askedIn: ["Panel interview"] }).run();
    const counts = questionsByKind(db);
    expect(counts.get("product-demo")).toBe(1);
    expect(counts.get("panel")).toBe(2);
    expect(filterOptions(db).roundChoices).not.toContain("Team panel");
  });

  it("reads the process with Claude from transcripts, debrief next steps and pasted text, then adds only what is picked", async () => {
    const { db } = ctx.database;
    const roleId = await job();
    await expect(readProcessWithClaude(db, fakeClient({ steps: [] }).client, roleId, null, TODAY)).rejects.toThrow(/nothing to read/);

    const hm = addRound(db, roleId, { ...iv("Hiring manager", "2026-12-11"), interviewers: [{ name: "Robin Hale", role: "Hiring manager" }] });
    await attachRoundTranscript(ctx, hm, {
      kind: "transcript",
      title: null,
      text: "Robin: Next is a demo for me and two SEs, about an hour.\nRobin: After that you would meet Product, CS and RevOps together.",
      fileName: null,
      consentConfirmed: true,
    });
    await saveDebrief(ctx, hm, { rating: 4, topics: "Team build", wentWell: "", improve: "", nextSteps: "Founder call with Mira after the round table" });
    const steps = listProcess(db, roleId, TODAY);
    const { client, inputs } = fakeClient({
      steps: [
        { ...blank, kind: "hiring-manager", name: "Hiring manager", matches: "R1", detail: "Robin leads SE and Sales" },
        { ...blank, kind: "product-demo", name: "Demo", who: "Robin and two SEs", format: "video", quote: "Next is a demo for me and two SEs, about an hour.", source: "x" },
        { ...blank, kind: "round-table", name: "Round table", who: "Product, CS, RevOps", quote: "After that you would meet Product, CS and RevOps together." },
        { ...blank, kind: "founder", name: "Founder call", who: "Mira", quote: "Founder call with Mira after the round table" },
        { ...blank, kind: "references", name: "References", quote: "We always check three references." },
        { ...blank, kind: "offer", name: "Offer call" },
      ],
    });
    const found = await readProcessWithClaude(db, client, roleId, "From the recruiter: we always check three references.", TODAY);
    expect(found).toBe(5);
    expect(inputs[0]).toContain("Founder call with Mira after the round table");
    expect(inputs[0]).toContain("we always check three references");
    expect(inputs[0]).not.toContain("$999k");
    // Nothing is in the plan until picked.
    expect(listProcess(db, roleId, TODAY)).toHaveLength(1);
    const proposal = getProposal(db, roleId);
    expect(proposal?.steps.map((s) => s.quoteFound)).toEqual([false, true, true, true, true, false]);

    // Pick the demo (renamed), the founder call, and the detail for round 1; leave the round table, references and the guess.
    const added = applyProposal(db, roleId, [{ index: 0 }, { index: 1, name: "Demo presentation", kind: "presentation" }, { index: 3 }]);
    expect(added).toBe(2);
    const after = listProcess(db, roleId, TODAY);
    expect(after.map((s) => [s.name, s.kind?.key, s.source])).toEqual([
      ["Hiring manager", "hiring-manager", "interview"],
      ["Demo presentation", "presentation", "claude"],
      ["Founder call", "founder", "claude"],
    ]);
    expect(after[0]?.notes).toBe("From the AI: Robin leads SE and Sales");
    expect(after[1]).toMatchObject({ who: "Robin and two SEs", format: "video", sourceQuote: "Next is a demo for me and two SEs, about an hour." });
    expect(getProposal(db, roleId)).toBeNull();
    expect(() => applyProposal(db, roleId, [])).toThrow(/nothing from the AI/);
    expect(steps[0]?.id).toBe(after[0]?.id);
  });

  it("places a new round where the review said, and the rounds after it in order", async () => {
    const { db } = ctx.database;
    const roleId = await job();
    const a = addStep(db, roleId, { kind: "recruiter-screen" });
    const b = addStep(db, roleId, { kind: "founder" });
    const c = addStep(db, roleId, { kind: "offer" });
    const p = (name: string, extra: object) => ({ kind: null, name, who: "", when: "", format: null, quote: "", source: "", quoteFound: true, matchesStepId: null, afterStepId: null, detail: "", ...extra });
    db.update(roles)
      .set({ processProposal: { model: "m", read: [], steps: [p("Recruiter screen", { matchesStepId: a }), p("References", { afterStepId: b }), p("Backchannel", { afterStepId: b })] } })
      .where(eq(roles.id, roleId))
      .run();
    applyProposal(db, roleId, [{ index: 1 }, { index: 2 }]);
    expect(listProcess(db, roleId, TODAY).map((s) => s.name)).toEqual(["Recruiter screen", "Founder or CEO interview", "References", "Backchannel", "Offer call"]);
    expect(c).toBeTruthy();
  });

  it("puts the process in the job brief", async () => {
    const { db } = ctx.database;
    const roleId = await job();
    addRound(db, roleId, iv("Recruiter screen", "2026-12-04"));
    const s = addStep(db, roleId, { kind: "founder", who: "Mira Castellan", isFinal: true });
    skipStep(db, addStep(db, roleId, { kind: "take-home" }), null);
    const text = getJobBrief(db, roleId, TODAY)?.text ?? "";
    expect(text).toContain("Hiring process, in order: 1. Recruiter screen [done]; 2. Founder or CEO interview with Mira Castellan (final round) [not booked yet]; 3. Take-home assignment [skipped]");
    expect(s).toBeTruthy();
    expect(db.select().from(hiringSteps).all()).toHaveLength(3);
    expect(db.select({ p: roles.processProposal }).from(roles).where(eq(roles.id, roleId)).get()?.p).toBeNull();
  });
});
