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
  type RoundAdaptRequest,
} from "@/lib/ai/round-adapt";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { hiringSteps, jobFiles } from "@/lib/db/schema";
import { ROUND_KINDS, roundKind } from "@/lib/jobs/round-catalog";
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
  applyAdapt,
  discardAdapt,
  kindEdits,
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
      {
        asks: [
          {
            text: "Present for 45 minutes, then take 15 minutes of questions",
            quote:
              "You have 45 minutes to present, then 15 minutes of questions",
          },
          {
            text: "Bring a live demo",
            quote: "Please bring a live demo of the product",
          },
        ],
        judged: [
          {
            text: "How you handle pushback on pricing",
            quote: "they care most about how I handle pushback on pricing",
          },
        ],
        bring: [
          {
            text: "Slides as a PDF, sent by noon the day before",
            quote: "send your slides as a PDF by noon   the day before",
          },
        ],
        prep: [
          { text: typicalPrep, quote: "" },
          { text: "Size the mid-market segment", quote: "" },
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
      },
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

  const fakeClient = (data: unknown, seen: { input?: string } = {}) =>
    ({
      async generateStructured(req: { input: string; feature: string }) {
        expect(req.feature).toBe("round-adapt");
        seen.input = req.input;
        return {
          data,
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
            },
          ],
          judged: [],
          bring: [
            {
              text: "Slides as a PDF",
              quote: "Send your slides as a PDF by noon the day before",
            },
          ],
          prep: [{ text: "Guess at their pricing", quote: "" }],
          drop: [
            {
              list: "bring",
              text: base.bring[0],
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
    expect(found).toBe(3);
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
    expect(s.questions).toEqual(["Why mid-market now?"]);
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

  it("refuses to run with nothing to read", async () => {
    const { db, roleId } = await setup();
    const emptyId = addStep(db, roleId, { kind: "deal-review" });
    await expect(adaptRound(db, fakeClient({}), emptyId)).rejects.toThrow(
      /nothing to read/,
    );
  });
});
