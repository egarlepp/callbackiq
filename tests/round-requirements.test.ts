import { eq } from "drizzle-orm";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ClaudeClient } from "@/lib/ai/client";
import { AI_FEATURE_IDS } from "@/lib/ai/features";
import { GROUPED_FEATURES } from "@/lib/ai/providers";
import {
  RoundAdaptError,
  roundAdaptInput,
  resolveRoundAdapt,
  type RoundAdaptOutput,
  type RoundAdaptRequest,
} from "@/lib/ai/round-adapt";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { hiringSteps, jobFiles } from "@/lib/db/schema";
import {
  joinRoundFormats,
  parseRoundFormats,
  ROUND_KINDS,
  roundFormatsLabel,
  roundKind,
} from "@/lib/jobs/round-catalog";
import { questions as questionsTable } from "@/lib/db/schema";
import {
  MAX_PLAYBOOK_LINES,
  cleanPlaybook,
  defaultPlaybook,
  kindsByTemplate,
  samePlaybook,
} from "@/lib/jobs/round-playbooks";
import { addStep, listProcess } from "@/lib/services/hiring-process";
import { createJob } from "@/lib/services/jobs";
import {
  adaptRound,
  addRoundLine,
  applyAdapt,
  bankRoundQuestions,
  bringBackLine,
  discardAdapt,
  drillRoundQuestions,
  editRoundLine,
  kindEdits,
  clearKindPins,
  copyKindPins,
  kindPins,
  moveAgendaPart,
  moveRoundLine,
  resetRoundOrder,
  roundBoxSettings,
  roundsWithOwnPins,
  saveDefaultPins,
  parseAgendaText,
  removeRoundLine,
  saveAgenda,
  setAgendaRank,
  saveKindPins,
  saveRoundPins,
  saveRoundTests,
  sectionSummaries,
  setLineDone,
  resetKindPlaybook,
  resetRoundPlaybook,
  roundDocuments,
  roundState,
  RoundRequirementsError,
  saveKindPlaybook,
  saveRoundNotes,
  saveRoundPlaybook,
  setPrepDone,
} from "@/lib/services/round-requirements";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: no real companies, people or interviews.

const BRIEF =
  "Northwind Ledger case study. You have 45 minutes to present, then 15 minutes of questions. Recommend whether Northwind should enter the mid-market segment. Send your slides as a PDF by noon the day before. The panel is the VP of Sales and two regional directors.";

type FakeOutput = Partial<Omit<RoundAdaptOutput, "questions">> & {
  questions?: (string | { text: string; part: string })[];
};
/** A model answer with every field, from the few a test cares about. */
const out = (o: FakeOutput): RoundAdaptOutput => ({
  asks: [],
  judged: [],
  bring: [],
  prep: [],
  drop: [],
  keep: [],
  how: "",
  rehearse: "",
  unclear: [],
  tests: "",
  agenda: [],
  minutes: 0,
  formats: [],
  ...o,
  questions: (o.questions ?? []).map((q) =>
    typeof q === "string" ? { text: q, part: "" } : q,
  ),
});

describe("what each kind of round needs", () => {
  it("has requirements for all 41 kinds, in six groups", () => {
    expect(ROUND_KINDS).toHaveLength(41);
    const groups = kindsByTemplate();
    expect(groups.map((g) => [g.template, g.kinds.length])).toEqual([
      ["conversation", 11],
      ["screen", 5],
      ["panel", 5],
      ["live", 6],
      ["prepared", 6],
      ["closing", 8],
    ]);
    for (const kind of ROUND_KINDS) {
      const p = defaultPlaybook(kind);
      expect(p.how.length, kind.key).toBeGreaterThan(20);
      expect(p.judged.length, kind.key).toBeGreaterThan(0);
      expect(p.prep.length, kind.key).toBeGreaterThan(1);
      expect(p.rehearse.length, kind.key).toBeGreaterThan(10);
      expect(p.asks, kind.key).toEqual([]);
      for (const list of [p.judged, p.bring, p.prep])
        expect(list.length, kind.key).toBeLessThanOrEqual(MAX_PLAYBOOK_LINES);
    }
    expect(
      samePlaybook(
        defaultPlaybook(roundKind("case-study")),
        defaultPlaybook(roundKind("recruiter-screen")),
      ),
    ).toBe(false);
    expect(defaultPlaybook(null).how).toBeTruthy();
  });

  it("cleans a form's text into lines, without bullets or repeats", () => {
    const p = cleanPlaybook({
      how: "  A talk.  ",
      judged: "- Clarity\n• Clarity\n\n2. Numbers",
      bring: "",
      prep: ["One", " one "],
      rehearse: "Out loud",
      asks: "",
    });
    expect(p).toEqual({
      how: "A talk.",
      judged: ["Clarity", "Numbers"],
      bring: [],
      prep: ["One"],
      rehearse: "Out loud",
      asks: [],
    });
    expect(
      cleanPlaybook({
        how: "",
        judged: "",
        bring: "",
        prep: "",
        rehearse: "",
        asks: "",
      }),
    ).toBeNull();
    expect(cleanPlaybook(null)).toBeNull();
  });
});

const REQ: RoundAdaptRequest = {
  jobTitle: "Director of Solutions Engineering",
  company: "Northwind Ledger",
  roundName: "Case study",
  kindLabel: "Case study",
  who: "VP of Sales",
  format: "Video",
  minutes: 60,
  playbook: defaultPlaybook(roundKind("case-study")),
  notes:
    "The recruiter said they care most about how I handle pushback on pricing.",
  documents: [{ title: "Case brief", text: BRIEF }],
};

describe("the AI's read of a round's documents", () => {
  it("sends the round, its typical requirements, the documents and the notes, and nothing when there is nothing to read", () => {
    const input = roundAdaptInput(REQ);
    expect(input).toContain(
      "Job: Director of Solutions Engineering at Northwind Ledger",
    );
    expect(input).toContain("Round: Case study (kind: Case study)");
    expect(input).toContain("45 minutes to present");
    expect(input).toContain("pushback on pricing");
    expect(input).toContain(REQ.playbook.prep[0]!);
    expect(() =>
      roundAdaptInput({ ...REQ, notes: " ", documents: [] }),
    ).toThrow(RoundAdaptError);
    expect(() =>
      roundAdaptInput({
        ...REQ,
        documents: [{ title: "Long", text: "x".repeat(130_000) }],
      }),
    ).toThrow(/too long/);
  });

  it("keeps a quote only when its words are in what was read, and drops only lines the round has", () => {
    const typicalPrep = REQ.playbook.prep[0]!;
    const proposal = resolveRoundAdapt(
      out({
        asks: [
          {
            text: "Present for 45 minutes, then take 15 minutes of questions",
            quote:
              "You have 45 minutes to present, then 15 minutes of questions",
            replaces: "",
            part: "",
          },
          {
            text: "Bring a live demo",
            quote: "Please bring a live demo of the product",
            replaces: "",
            part: "",
          },
        ],
        judged: [
          {
            text: "How you handle pushback on pricing",
            quote: "they care most about how I handle pushback on pricing",
            replaces: "",
            part: "",
          },
        ],
        bring: [
          {
            text: "Slides as a PDF, sent by noon the day before",
            quote: "send your slides as a PDF by noon   the day before",
            replaces: "",
            part: "",
          },
        ],
        prep: [
          { text: typicalPrep, quote: "", replaces: "", part: "" },
          {
            text: "Size the mid-market segment",
            quote: "",
            replaces: "",
            part: "",
          },
        ],
        drop: [
          {
            list: "bring",
            text: REQ.playbook.bring[0]!.toUpperCase(),
            reason: "They asked for slides",
          },
          { list: "bring", text: "A line the round never had", reason: "x" },
          { list: "nonsense", text: typicalPrep, reason: "x" },
        ],
        how: REQ.playbook.how,
        rehearse: "Present to a timer set to 45 minutes.",
        unclear: [
          "Who chooses the segment data?",
          "who chooses the segment data",
        ],
        questions: ["Why not stay in enterprise?"],
      }),
      REQ,
      "test-model",
    );
    expect(proposal.add.map((a) => [a.list, a.found, a.from])).toEqual([
      ["asks", true, "Case brief"],
      ["asks", false, ""],
      ["judged", true, "Your notes"],
      ["bring", true, "Case brief"],
      ["prep", false, ""],
    ]);
    expect(proposal.add[1]!.quote).toBe("");
    expect(proposal.drop).toEqual([
      {
        list: "bring",
        text: REQ.playbook.bring[0],
        reason: "They asked for slides",
      },
    ]);
    expect(proposal.how).toBe("");
    expect(proposal.rehearse).toContain("45 minutes");
    expect(proposal.unclear).toHaveLength(1);
    expect(proposal.read).toEqual(["Case brief", "Your notes"]);
  });

  it("is a registered feature in a task group, with a SECURITY.md row", () => {
    expect(AI_FEATURE_IDS).toContain("round-adapt");
    expect(GROUPED_FEATURES).toContain("round-adapt");
    expect(readFileSync("SECURITY.md", "utf8")).toContain(
      "| Round requirements from documents |",
    );
  });
});

describe("a round's requirements", () => {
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

  async function setup() {
    const { db } = ctx.database;
    const roleId = await createJob(ctx, {
      company: "Northwind Ledger",
      role: "Director of Solutions Engineering",
    });
    const caseId = addStep(db, roleId, { kind: "case-study" });
    const screenId = addStep(db, roleId, { kind: "recruiter-screen" });
    return { db, roleId, caseId, screenId };
  }
  const stored = (stepId: string) =>
    ctx.database.db
      .select()
      .from(hiringSteps)
      .where(eq(hiringSteps.id, stepId))
      .get()!.requirements ?? null;
  const state = (stepId: string, kind: string) =>
    roundState(roundKind(kind), stored(stepId), kindEdits(ctx.database.db));

  it("starts from the kind, differs by kind, and follows an edit of the kind until it is reset", async () => {
    const { db, roleId, caseId, screenId } = await setup();
    const steps = listProcess(db, roleId, "2026-12-18");
    expect(steps.every((s) => s.requirements === null)).toBe(true);
    const a = state(caseId, "case-study");
    const b = state(screenId, "recruiter-screen");
    expect(a.own).toBe(false);
    expect(a.playbook.prep).not.toEqual(b.playbook.prep);
    expect(a.lines.prep.every((l) => l.origin === "kind")).toBe(true);

    const base = defaultPlaybook(roundKind("case-study"));
    saveKindPlaybook(db, "case-study", {
      ...base,
      bring: [...base.bring, "A printed copy of the case"],
    });
    expect(kindEdits(db).has("case-study")).toBe(true);
    expect(state(caseId, "case-study").playbook.bring).toContain(
      "A printed copy of the case",
    );
    expect(state(caseId, "case-study").kindEdited).toBe(true);
    expect(state(screenId, "recruiter-screen").playbook.bring).not.toContain(
      "A printed copy of the case",
    );

    saveKindPlaybook(db, "case-study", base);
    expect(kindEdits(db).size).toBe(0);
    saveKindPlaybook(db, "case-study", { ...base, how: "Mine." });
    resetKindPlaybook(db, "case-study");
    expect(state(caseId, "case-study").playbook.how).toBe(base.how);
    expect(() => saveKindPlaybook(db, "not-a-kind", base)).toThrow(
      RoundRequirementsError,
    );
  });

  it("keeps one round's own version, its notes and its ticked prep", async () => {
    const { db, caseId, screenId } = await setup();
    const base = state(caseId, "case-study").playbook;
    saveRoundPlaybook(db, caseId, {
      ...base,
      prep: [...base.prep, "Size the mid-market segment"],
      asks: ["Present for 45 minutes"],
    });
    const s = state(caseId, "case-study");
    expect(s.own).toBe(true);
    expect(s.lines.prep.at(-1)).toMatchObject({
      text: "Size the mid-market segment",
      origin: "round",
    });
    expect(s.lines.asks[0]).toMatchObject({ origin: "round" });
    expect(state(screenId, "recruiter-screen").own).toBe(false);

    setPrepDone(db, caseId, "size the mid-market segment", true);
    setPrepDone(db, caseId, base.prep[0]!, true);
    expect(
      state(caseId, "case-study")
        .prep.filter((p) => p.done)
        .map((p) => p.text),
    ).toEqual([base.prep[0], "Size the mid-market segment"]);
    setPrepDone(db, caseId, base.prep[0]!, false);
    expect(() => setPrepDone(db, caseId, "Not a step", true)).toThrow(
      RoundRequirementsError,
    );

    saveRoundNotes(db, caseId, "  They want slides.  ");
    resetRoundPlaybook(db, caseId);
    const back = state(caseId, "case-study");
    expect(back.own).toBe(false);
    expect(back.notes).toBe("They want slides.");
    expect(back.prep.some((p) => p.done)).toBe(false);
    saveRoundNotes(db, caseId, "");
    expect(stored(caseId)).toBeNull();
  });

  const fakeClient = (answer: FakeOutput, seen: { input?: string } = {}) =>
    ({
      async generateStructured(req: { input: string; feature: string }) {
        expect(req.feature).toBe("round-adapt");
        seen.input = req.input;
        return {
          data: out(answer),
          model: "test",
          usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0 },
        };
      },
    }) as unknown as ClaudeClient;

  it("adapts a round from its own documents only, and changes nothing until lines are ticked", async () => {
    const { db, roleId, caseId, screenId } = await setup();
    db.insert(jobFiles)
      .values({
        roleId,
        kind: "case_study",
        title: "Case brief",
        text: BRIEF,
        hiringStepId: caseId,
      })
      .run();
    db.insert(jobFiles)
      .values({
        roleId,
        kind: "other",
        title: "Scanned page",
        text: null,
        hiringStepId: caseId,
      })
      .run();
    db.insert(jobFiles)
      .values({
        roleId,
        kind: "other",
        title: "Screen invite",
        text: "SECRET-OTHER-ROUND",
        hiringStepId: screenId,
      })
      .run();
    db.insert(jobFiles)
      .values({
        roleId,
        kind: "cover_letter",
        title: "Cover letter",
        text: "SECRET-COVER-LETTER",
      })
      .run();
    expect(
      roundDocuments(db, caseId).map((d) => [d.title, d.chars > 0]),
    ).toEqual([
      ["Case brief", true],
      ["Scanned page", false],
    ]);

    const base = state(caseId, "case-study").playbook;
    const seen: { input?: string } = {};
    const found = await adaptRound(
      db,
      fakeClient(
        {
          asks: [
            {
              text: "Present for 45 minutes, then 15 minutes of questions",
              quote:
                "You have 45 minutes to present, then 15 minutes of questions",
              replaces: "",
              part: "",
            },
          ],
          judged: [],
          bring: [
            {
              text: "Slides as a PDF",
              quote: "Send your slides as a PDF by noon the day before",
              replaces: "",
              part: "",
            },
          ],
          prep: [
            {
              text: "Guess at their pricing",
              quote: "",
              replaces: "",
              part: "",
            },
          ],
          drop: [
            {
              list: "bring",
              text: base.bring[0]!,
              reason: "They asked for slides",
            },
          ],
          how: "",
          rehearse: "",
          unclear: ["Which segment data may you use?"],
          questions: ["Why mid-market now?"],
        },
        seen,
      ),
      caseId,
    );
    expect(found).toBe(4);
    expect(seen.input).toContain("45 minutes to present");
    expect(seen.input).not.toContain("SECRET");
    const waiting = state(caseId, "case-study");
    expect(waiting.own).toBe(false);
    expect(waiting.proposal?.add.map((a) => a.found)).toEqual([
      true,
      true,
      false,
    ]);

    expect(
      applyAdapt(db, caseId, {
        add: [0, 1, 7],
        drop: [0],
        how: true,
        rehearse: false,
      }),
    ).toBe(3);
    const s = state(caseId, "case-study");
    expect(s.own).toBe(true);
    expect(s.proposal).toBeNull();
    expect(s.lines.asks[0]).toMatchObject({
      origin: "document",
      from: "Case brief",
    });
    expect(s.playbook.bring).toContain("Slides as a PDF");
    expect(s.playbook.bring).not.toContain(base.bring[0]);
    expect(s.playbook.prep).not.toContain("Guess at their pricing");
    expect(s.unclear).toEqual(["Which segment data may you use?"]);
    expect(s.questions.map((q) => q.text)).toEqual(["Why mid-market now?"]);
    expect(s.adaptedFrom).toEqual(["Case brief"]);
    expect(() =>
      applyAdapt(db, caseId, {
        add: [],
        drop: [],
        how: false,
        rehearse: false,
      }),
    ).toThrow(RoundRequirementsError);

    await adaptRound(
      db,
      fakeClient({
        asks: [],
        judged: [],
        bring: [],
        prep: [],
        drop: [],
        how: "",
        rehearse: "",
        unclear: [],
        questions: [],
      }),
      caseId,
    );
    discardAdapt(db, caseId);
    expect(state(caseId, "case-study").proposal).toBeNull();
    expect(state(caseId, "case-study").own).toBe(true);
  });

  it("lets the document replace a typical line, sets the agenda and tags lines with a part", async () => {
    const { db, roleId, caseId } = await setup();
    db.insert(jobFiles)
      .values({
        roleId,
        kind: "case_study",
        title: "Case brief",
        text: BRIEF,
        hiringStepId: caseId,
      })
      .run();
    const base = state(caseId, "case-study").playbook;
    const oldBring = base.bring[0]!;
    await adaptRound(
      db,
      fakeClient({
        bring: [
          {
            text: "Slides as a PDF, sent by noon the day before",
            quote: "Send your slides as a PDF by noon the day before",
            replaces: oldBring.toUpperCase(),
            part: "presentation",
          },
          {
            text: "A second line that claims the same typical line",
            quote: "",
            replaces: oldBring,
            part: "No such part",
          },
        ],
        keep: [
          { list: "prep", text: base.prep[0]!, reason: "Still fits" },
          { list: "bring", text: oldBring, reason: "Already replaced" },
        ],
        tests: "Whether you can make a market-entry call and defend it.",
        agenda: [
          { name: "Presentation", minutes: 45, note: "you present" },
          { name: "Questions", minutes: 15, note: "" },
          { name: "presentation", minutes: 5, note: "repeat" },
        ],
        minutes: 60,
        formats: ["onsite", "take-home", "hologram"],
        questions: [
          { text: "Why mid-market now?", part: "Questions" },
          { text: "What would change your mind?", part: "" },
        ],
        unclear: ["May you use outside data?"],
      }),
      caseId,
    );
    const p = state(caseId, "case-study").proposal!;
    expect(p.agenda?.map((a) => [a.name, a.minutes])).toEqual([
      ["Presentation", 45],
      ["Questions", 15],
    ]);
    expect(p.add.map((a) => [a.replaces, a.part])).toEqual([
      [oldBring, "Presentation"],
      ["", ""],
    ]);
    // A line the document replaced is not also listed as kept.
    expect(p.keep).toEqual([
      { list: "prep", text: base.prep[0], reason: "Still fits" },
    ]);
    expect(p.formats).toEqual(["onsite", "take-home"]);

    applyAdapt(db, caseId, {
      add: [0],
      drop: [],
      how: false,
      rehearse: false,
      agenda: true,
      tests: true,
      logistics: true,
    });
    const s = state(caseId, "case-study");
    // The new line sits where the typical one was.
    expect(s.playbook.bring[0]).toBe(
      "Slides as a PDF, sent by noon the day before",
    );
    expect(s.playbook.bring).not.toContain(oldBring);
    expect(s.lines.bring[0]).toMatchObject({ origin: "document", part: 0 });
    expect(s.replaced).toEqual([
      { list: "bring", text: oldBring, by: s.playbook.bring[0] },
    ]);
    expect(s.agendaMinutes).toBe(60);
    expect(s.tests).toContain("market-entry");
    expect(s.adapted).toBe(true);
    expect(s.questions).toEqual([
      { text: "Why mid-market now?", part: 1, bankId: null },
      { text: "What would change your mind?", part: null, bankId: null },
    ]);
    const step = listProcess(db, roleId, "2026-12-18").find(
      (x) => x.id === caseId,
    )!;
    expect(step.minutes).toBe(60);
    expect(step.formats).toEqual(["onsite", "take-home"]);
    expect(roundFormatsLabel(step.formats)).toBe("Take-home + Onsite");

    bringBackLine(db, caseId, "bring", oldBring);
    const back = state(caseId, "case-study");
    expect(back.playbook.bring).toContain(oldBring);
    expect(back.playbook.bring).toContain(s.playbook.bring[0]);
    expect(back.replaced).toEqual([]);
    expect(() => bringBackLine(db, caseId, "bring", oldBring)).toThrow(
      RoundRequirementsError,
    );
  });

  it("adds, rewords and removes single lines, and ticks deliverables", async () => {
    const { db, caseId } = await setup();
    const base = state(caseId, "case-study").playbook;
    saveAgenda(
      db,
      caseId,
      parseAgendaText(
        "Presentation, 45\nQuestions | 15 | they push back\n\nWrap-up",
      ),
    );
    expect(state(caseId, "case-study").agenda).toEqual([
      { name: "Presentation", minutes: 45, note: "" },
      { name: "Questions", minutes: 15, note: "they push back" },
      { name: "Wrap-up", minutes: null, note: "" },
    ]);
    // Importance: 1 is the main part; null goes back to judging by length.
    setAgendaRank(db, caseId, "questions", 1);
    expect(state(caseId, "case-study").agenda[1]).toEqual({
      name: "Questions",
      minutes: 15,
      note: "they push back",
      rank: 1,
    });
    setAgendaRank(db, caseId, "Questions", null);
    expect(state(caseId, "case-study").agenda[1]).toEqual({
      name: "Questions",
      minutes: 15,
      note: "they push back",
    });
    expect(() => setAgendaRank(db, caseId, "Lunch", 1)).toThrow(
      RoundRequirementsError,
    );
    expect(
      parseAgendaText("Presentation | 45 | you present | 1\nWrap-up | | | 0"),
    ).toEqual([
      { name: "Presentation", minutes: 45, note: "you present", rank: 1 },
      { name: "Wrap-up", minutes: null, note: "", rank: 0 },
    ]);
    saveAgenda(
      db,
      caseId,
      parseAgendaText(
        "Presentation | 45 | | 2\nQuestions | 15 | they push back | 0\nWrap-up",
      ),
    );
    expect(state(caseId, "case-study").agenda.map((a) => a.rank)).toEqual([
      2,
      undefined,
      undefined,
    ]);
    saveAgenda(
      db,
      caseId,
      parseAgendaText(
        "Presentation, 45\nQuestions | 15 | they push back\n\nWrap-up",
      ),
    );
    addRoundLine(db, caseId, "bring", "  A one-page summary ", "questions");
    expect(() =>
      addRoundLine(db, caseId, "bring", "a one-page summary"),
    ).toThrow(/already/);
    expect(() => addRoundLine(db, caseId, "bring", "  ")).toThrow(
      RoundRequirementsError,
    );
    setLineDone(db, caseId, "bring", "A one-page summary", true);
    editRoundLine(
      db,
      caseId,
      "bring",
      "A one-page summary",
      "A one-page summary, printed",
    );
    let s = state(caseId, "case-study");
    expect(s.own).toBe(true);
    // The reworded line keeps its place, its tick and its part.
    expect(s.lines.bring.at(-1)).toMatchObject({
      text: "A one-page summary, printed",
      origin: "round",
      part: 1,
      done: true,
    });
    editRoundLine(
      db,
      caseId,
      "bring",
      "A one-page summary, printed",
      "A one-page summary, printed",
      "",
    );
    expect(state(caseId, "case-study").lines.bring.at(-1)?.part).toBeNull();
    removeRoundLine(db, caseId, "bring", "a one-page summary, printed");
    s = state(caseId, "case-study");
    // Back to the kind's own lines, so the round follows its kind again.
    expect(s.own).toBe(false);
    expect(s.playbook.bring).toEqual(base.bring);

    addRoundLine(db, caseId, "questions", "Why mid-market now?", "Questions");
    addRoundLine(db, caseId, "unclear", "May you use outside data?");
    s = state(caseId, "case-study");
    expect(s.questions).toEqual([
      { text: "Why mid-market now?", part: 1, bankId: null },
    ]);
    expect(s.unclear).toEqual(["May you use outside data?"]);
    saveRoundTests(db, caseId, "  A market call.  ");
    expect(state(caseId, "case-study").tests).toBe("A market call.");

    const cards = sectionSummaries(state(caseId, "case-study"), []);
    const card = (k: string) => cards.find((c) => c.section === k)!;
    expect(card("how").status).toBe("60 min in 3 parts");
    expect(card("questions")).toMatchObject({
      status: "1 question",
      empty: false,
    });
    expect(card("documents").empty).toBe(true);
    expect(card("bring").facts.length).toBeLessThanOrEqual(2);
  });

  it("moves a line within its list, remembers the suggested order, and puts it back", async () => {
    const { db, caseId } = await setup();
    const prep = () =>
      state(caseId, "case-study").lines.prep.map((l) => l.text);
    const start = prep();
    expect(start.length).toBeGreaterThan(2);
    const [a, b, c] = start as [string, string, string];
    setLineDone(db, caseId, "prep", a, true);

    moveRoundLine(db, caseId, "prep", a, 2);
    expect(prep().slice(0, 3)).toEqual([b, c, a]);
    expect(state(caseId, "case-study").reordered).toEqual(["prep"]);
    // The tick stays on the line, and the suggested order is kept from before the first move.
    expect(
      state(caseId, "case-study").lines.prep.find((l) => l.text === a)?.done,
    ).toBe(true);
    moveRoundLine(db, caseId, "prep", c, 0);
    expect(prep().slice(0, 3)).toEqual([c, b, a]);
    expect(stored(caseId)?.order?.prep).toEqual(start);

    // A place past the end is the end.
    moveRoundLine(db, caseId, "prep", c, 999);
    expect(prep().at(-1)).toBe(c);

    resetRoundOrder(db, caseId, "prep");
    expect(prep()).toEqual(start);
    expect(state(caseId, "case-study").reordered).toEqual([]);

    // Dragging a line back to where it was leaves nothing behind either.
    moveRoundLine(db, caseId, "prep", a, 1);
    moveRoundLine(db, caseId, "prep", a, 0);
    expect(prep()).toEqual(start);
    expect(stored(caseId)?.order ?? {}).toEqual({});
    expect(() => moveRoundLine(db, caseId, "prep", "Not a line", 0)).toThrow(
      RoundRequirementsError,
    );
  });

  it("moves a line into another list of requirements, with its tick", async () => {
    const { db, caseId } = await setup();
    const lines = (list: "prep" | "bring" | "judged") =>
      state(caseId, "case-study").lines[list];
    const line = lines("prep")[0]!.text;
    setLineDone(db, caseId, "prep", line, true);
    moveRoundLine(db, caseId, "prep", line, 0, "bring");
    expect(lines("prep").some((l) => l.text === line)).toBe(false);
    expect(lines("bring")[0]).toMatchObject({ text: line, done: true });
    expect(() =>
      moveRoundLine(
        db,
        caseId,
        "bring",
        lines("bring")[1]!.text,
        0,
        "questions",
      ),
    ).toThrow(RoundRequirementsError);
    addRoundLine(db, caseId, "judged", line);
    expect(() => moveRoundLine(db, caseId, "bring", line, 0, "judged")).toThrow(
      /already/,
    );
  });

  it("moves questions, open points and agenda parts", async () => {
    const { db, caseId } = await setup();
    for (const q of ["First question?", "Second question?", "Third question?"])
      addRoundLine(db, caseId, "questions", q);
    moveRoundLine(db, caseId, "questions", "Third question?", 0);
    expect(state(caseId, "case-study").questions.map((q) => q.text)).toEqual([
      "Third question?",
      "First question?",
      "Second question?",
    ]);
    addRoundLine(db, caseId, "questions", "Fourth question?");
    resetRoundOrder(db, caseId, "questions");
    expect(state(caseId, "case-study").questions.map((q) => q.text)).toEqual([
      "First question?",
      "Second question?",
      "Third question?",
      "Fourth question?",
    ]);

    saveAgenda(
      db,
      caseId,
      parseAgendaText(
        "Intro | 5\nPresentation | 25 | you present | 1\nQuestions | 15",
      ),
    );
    moveAgendaPart(db, caseId, "Questions", 0);
    const agenda = state(caseId, "case-study").agenda;
    expect(agenda.map((a) => a.name)).toEqual([
      "Questions",
      "Intro",
      "Presentation",
    ]);
    expect(agenda[2]?.rank).toBe(1);
    expect(() => moveAgendaPart(db, caseId, "Lunch", 0)).toThrow(
      RoundRequirementsError,
    );

    resetRoundPlaybook(db, caseId);
    expect(stored(caseId)?.order ?? {}).toEqual({});
  });

  it("shows boxes on every round by default, with a default set, a set per kind, and copies", async () => {
    const { db, caseId, screenId } = await setup();
    const see = (id: string, kind: string) => {
      const s = roundState(
        roundKind(kind),
        stored(id),
        kindEdits(db),
        roundBoxSettings(db),
      );
      return { pins: s.pins, from: s.pinsFrom, boxes: s.showBoxes };
    };
    expect(roundBoxSettings(db)).toMatchObject({
      fallback: null,
      everyRound: true,
    });
    expect(see(screenId, "recruiter-screen")).toEqual({
      pins: ["bring", "questions", "unclear"],
      from: "default",
      boxes: true,
    });

    saveDefaultPins(db, ["prep", "questions", "nonsense"], false);
    expect(see(screenId, "recruiter-screen")).toEqual({
      pins: ["prep", "questions"],
      from: "default",
      boxes: false,
    });
    saveRoundPins(db, screenId, ["judged"]);
    expect(see(screenId, "recruiter-screen")).toEqual({
      pins: ["judged"],
      from: "round",
      boxes: true,
    });
    expect(roundsWithOwnPins(db).get("recruiter-screen")).toBe(1);

    const copied = copyKindPins(db, "case-study", ["how", "bring"]);
    expect(copied).toBe(6);
    expect(see(caseId, "case-study")).toMatchObject({
      pins: ["how", "bring"],
      from: "kind",
    });
    expect(kindPins(db).get("product-demo")).toEqual(["how", "bring"]);
    // Saving a kind keeps the default and the every-round choice.
    saveKindPins(db, "case-study", ["unclear"]);
    expect(roundBoxSettings(db)).toMatchObject({
      fallback: ["prep", "questions"],
      everyRound: false,
    });
    clearKindPins(db, "case-study");
    expect(see(caseId, "case-study")).toMatchObject({
      pins: ["prep", "questions"],
      from: "default",
    });
    saveDefaultPins(db, [], true);
    expect(roundBoxSettings(db)).toMatchObject({
      fallback: null,
      everyRound: true,
    });
    expect(kindPins(db).get("product-demo")).toEqual(["how", "bring"]);
  });

  it("shows the standard three boxes until the kind or the round picks others", async () => {
    const { db, caseId, screenId } = await setup();
    const pins = (id: string, kind: string) => {
      const s = roundState(
        roundKind(kind),
        stored(id),
        kindEdits(db),
        kindPins(db),
      );
      return [s.pins, s.pinsFrom];
    };
    expect(pins(caseId, "case-study")).toEqual([
      ["bring", "questions", "unclear"],
      "default",
    ]);
    saveKindPins(db, "case-study", ["prep", "judged", "nonsense", "prep"]);
    expect(pins(caseId, "case-study")).toEqual([["prep", "judged"], "kind"]);
    expect(pins(screenId, "recruiter-screen")[1]).toBe("default");
    saveRoundPins(db, caseId, ["how", "judged", "bring", "prep"]);
    expect(pins(caseId, "case-study")).toEqual([
      ["how", "judged", "bring"],
      "round",
    ]);
    saveRoundPins(db, caseId, null);
    expect(pins(caseId, "case-study")[1]).toBe("kind");
    expect(() => saveKindPins(db, "not-a-kind", [])).toThrow(
      RoundRequirementsError,
    );
  });

  it("drills a round's questions, adding the ones the bank lacks first", async () => {
    const { db, caseId } = await setup();
    expect(drillRoundQuestions(db, caseId)).toEqual([]);
    addRoundLine(db, caseId, "questions", "Why mid-market now?");
    addRoundLine(db, caseId, "questions", "What would change your mind?");
    const one = drillRoundQuestions(db, caseId, "why mid-market now?");
    expect(one).toHaveLength(1);
    expect(
      state(caseId, "case-study").questions.map((q) => Boolean(q.bankId)),
    ).toEqual([true, false]);
    const all = drillRoundQuestions(db, caseId);
    expect(all).toHaveLength(2);
    expect(all[0]).toBe(one[0]);
    // A second drill adds nothing new to the bank.
    expect(drillRoundQuestions(db, caseId)).toEqual(all);
  });

  it("adds a round's questions to the question bank once, marked as expected", async () => {
    const { db, caseId } = await setup();
    addRoundLine(db, caseId, "questions", "Why mid-market now?");
    addRoundLine(db, caseId, "questions", "What would change your mind?");
    expect(bankRoundQuestions(db, caseId, "why mid-market now?")).toBe(1);
    expect(bankRoundQuestions(db, caseId)).toBe(1);
    expect(bankRoundQuestions(db, caseId)).toBe(0);
    const s = state(caseId, "case-study");
    expect(s.questions.every((q) => q.bankId)).toBe(true);
    const row = db
      .select()
      .from(questionsTable)
      .where(eq(questionsTable.id, s.questions[0]!.bankId!))
      .get()!;
    expect(row).toMatchObject({
      isSynthetic: true,
      askedIn: ["Case study"],
    });
    // A reworded question is a new one: the bank keeps the old words.
    editRoundLine(
      db,
      caseId,
      "questions",
      "Why mid-market now?",
      "Why enter mid-market this year?",
    );
    expect(state(caseId, "case-study").questions[0]?.bankId).toBeNull();
  });

  it("stores several formats on a round and reads one stored the old way", async () => {
    const { db, roleId } = await setup();
    const id = addStep(db, roleId, {
      kind: "case-study",
      format: ["video", "take-home", "video", "fax"],
    });
    const step = listProcess(db, roleId, "2026-12-18").find(
      (x) => x.id === id,
    )!;
    expect(step.formats).toEqual(["video", "take-home"]);
    expect(step.format).toBe("video");
    expect(parseRoundFormats("onsite")).toEqual(["onsite"]);
    expect(parseRoundFormats(null)).toEqual([]);
    expect(joinRoundFormats([])).toBeNull();
    expect(roundFormatsLabel("take-home,video,onsite")).toBe(
      "Take-home + Video or Onsite",
    );
    expect(roundFormatsLabel("phone")).toBe("Phone");
  });

  it("refuses to run with nothing to read", async () => {
    const { db, roleId } = await setup();
    const emptyId = addStep(db, roleId, { kind: "deal-review" });
    await expect(adaptRound(db, fakeClient({}), emptyId)).rejects.toThrow(
      /nothing to read/,
    );
  });
});
