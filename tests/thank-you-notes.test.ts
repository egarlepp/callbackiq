import type Anthropic from "@anthropic-ai/sdk";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClaudeClient } from "@/lib/ai/client";
import { thankYouInput } from "@/lib/ai/thank-you";
import { safeBack, withParam } from "@/lib/app/back-path";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { interviewers, interviewRounds } from "@/lib/db/schema";
import {
  flattenOutline,
  formatOutline,
  parseOutline,
} from "@/lib/debrief/outline";
import { saveDebrief } from "@/lib/services/job-prep";
import { addRound, createJob, getJob } from "@/lib/services/jobs";
import {
  deleteThankYou,
  noteRecipients,
  saveThankYouEdits,
  setThankYouSent,
  startThankYouNotes,
  thankYouIndex,
  writeThankYou,
} from "@/lib/services/thank-you-notes";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: fictional companies and people.
const usage = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0 };

function fakeClient(...answers: unknown[]) {
  const inputs: string[] = [];
  let call = 0;
  const parse = vi.fn(async (body: { messages: { content: string }[] }) => {
    inputs.push(body.messages[0]?.content ?? "");
    const parsed = answers[Math.min(call++, answers.length - 1)];
    return {
      stop_reason: "end_turn",
      model: "claude-opus-5-5",
      usage,
      parsed_output: parsed,
    };
  });
  return {
    client: new ClaudeClient({
      sdk: { beta: { messages: { parse } } } as unknown as Anthropic,
    }),
    inputs,
  };
}

describe("debrief outline", () => {
  it("reads headings and points, and reads older one-line-per-topic debriefs as topics", () => {
    expect(
      parseOutline(
        "## Career\n- Built a team\n* Led 60\n\n## Why us\n- Growth",
      ),
    ).toEqual([
      { heading: "Career", points: ["Built a team", "Led 60"] },
      { heading: "Why us", points: ["Growth"] },
    ]);
    expect(
      parseOutline("Career background: built teams\nWhy us: growth"),
    ).toEqual([
      { heading: "Career background", points: ["built teams"] },
      { heading: "Why us", points: ["growth"] },
    ]);
    expect(parseOutline("- one\n- two")).toEqual([
      { heading: null, points: ["one", "two"] },
    ]);
    expect(parseOutline("  \n")).toEqual([]);
  });

  it("round-trips and flattens to one line for prompts", () => {
    const text = formatOutline([
      { heading: null, points: ["Asked about travel"] },
      { heading: "Career", points: ["Built a team", "Led 60"] },
    ]);
    expect(text).toBe(
      "- Asked about travel\n\n## Career\n- Built a team\n- Led 60",
    );
    expect(parseOutline(text)).toHaveLength(2);
    expect(flattenOutline(text)).toBe(
      "Asked about travel. Career: Built a team; Led 60.",
    );
  });

  it("sends the thank-you prompt the debrief on one line, not raw Markdown", () => {
    const input = thankYouInput({
      roundName: "Panel",
      date: "2026-12-10",
      interviewers: ["Ana Ruiz"],
      topics: "## Forecasting\n- Weekly call cadence",
      wentWell: "- Clear numbers",
      nextSteps: "",
      jobBrief: null,
    });
    expect(input).toContain(
      "Topics discussed: Forecasting: Weekly call cadence.",
    );
    expect(input).toContain("What went well: Clear numbers.");
    expect(input).not.toContain("##");
  });
});

describe("back paths", () => {
  it("only accepts in-app paths and keeps the anchor last", () => {
    expect(safeBack("https://example.com")).toBe("/");
    expect(safeBack("//example.com")).toBe("/");
    expect(safeBack("/jobs/a?open=x#thanks-1")).toBe("/jobs/a?open=x#thanks-1");
    expect(withParam("/jobs/a?open=x#thanks-1", "error", "No key")).toBe(
      "/jobs/a?open=x&error=No+key#thanks-1",
    );
    expect(withParam("/thank-you-notes?ok=old", "ok", "new")).toBe(
      "/thank-you-notes?ok=new",
    );
  });
});

describe("thank-you notes", () => {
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

  async function panelRound() {
    const { db } = ctx.database;
    const roleId = await createJob(ctx, {
      company: "Northwind Ledger",
      role: "Director of Solutions Engineering",
      round: {
        name: "Recruiter screen",
        date: "2026-12-01",
        time: "09:00",
        interviewers: ["Ana Ruiz"],
        notes: null,
      },
    });
    addRound(db, roleId, {
      name: "Panel",
      date: "2026-12-08",
      time: "14:00",
      interviewers: ["Robin Hale", "Ben Ko"],
      notes: null,
    });
    const panel = getJob(db, roleId)!.rounds.find((r) => r.name === "Panel")!;
    db.update(interviewers)
      .set({ title: "VP Sales", interviewRole: "Hiring manager" })
      .where(eq(interviewers.name, "Robin Hale"))
      .run();
    return { roleId, roundId: panel.id };
  }

  it("will not draft before there is a debrief or a debrief draft", async () => {
    const { roundId } = await panelRound();
    const { client } = fakeClient({ drafts: [] });
    await expect(
      writeThankYou(ctx.database.db, client, roundId),
    ).rejects.toMatchObject({ code: "NO_DEBRIEF" });
  });

  it("drafts from Claude's debrief draft before it is saved", async () => {
    const { db } = ctx.database;
    const { roundId } = await panelRound();
    db.update(interviewRounds)
      .set({
        debriefDraft: {
          topics: "## Forecasting\n- Weekly cadence",
          wentWell: "",
          improve: "",
          nextSteps: "",
        },
      })
      .where(eq(interviewRounds.id, roundId))
      .run();
    const { client, inputs } = fakeClient({
      drafts: [{ to: "Ben Ko", subject: "Thanks", body: "Hi Ben," }],
    });
    expect(await writeThankYou(db, client, roundId)).toBe(1);
    expect(inputs[0]).toContain("Forecasting: Weekly cadence.");
  });

  it("keeps notes marked sent when drafting again, and redrafts only the rest", async () => {
    const { db } = ctx.database;
    const { roleId, roundId } = await panelRound();
    await saveDebrief(ctx, roundId, {
      rating: 4,
      topics: "## Forecasting\n- Weekly cadence",
      wentWell: "- Clear numbers",
      improve: "",
      nextSteps: "",
    });
    const first = fakeClient({
      drafts: [
        { to: "Robin Hale", subject: "Thank you", body: "Hi Robin, first." },
        { to: "Ben Ko", subject: "Thank you", body: "Hi Ben, first." },
      ],
    });
    expect(await writeThankYou(db, first.client, roundId)).toBe(2);
    let notes = getJob(db, roleId)!.rounds.find(
      (r) => r.id === roundId,
    )!.thankYou!;
    expect(notes.map((n) => n.to)).toEqual(["Ben Ko", "Robin Hale"]);
    expect(notes.every((n) => n.interviewerId && n.sentAt === null)).toBe(true);

    const robin = notes.findIndex((n) => n.to === "Robin Hale");
    expect(setThankYouSent(db, roundId, robin, true, "2026-12-09")).toBe(
      "Robin Hale",
    );

    const again = fakeClient({
      drafts: [
        { to: "Ben Ko", subject: "Thanks again", body: "Hi Ben, second." },
      ],
    });
    expect(await writeThankYou(db, again.client, roundId)).toBe(1);
    expect(again.inputs[0]).toContain("Interviewers (one draft each): Ben Ko");
    expect(again.inputs[0]).not.toContain("Robin Hale");
    notes = getJob(db, roleId)!.rounds.find((r) => r.id === roundId)!.thankYou!;
    expect(notes).toMatchObject([
      { to: "Ben Ko", body: "Hi Ben, second.", sentAt: null },
      { to: "Robin Hale", body: "Hi Robin, first.", sentAt: "2026-12-09" },
    ]);

    setThankYouSent(db, roundId, 0, true, "2026-12-09");
    await expect(
      writeThankYou(db, again.client, roundId),
    ).rejects.toMatchObject({ code: "ALL_SENT" });
  });

  it("starts blank notes by hand, saves edits without losing who or sent, and deletes", async () => {
    const { db } = ctx.database;
    const { roleId, roundId } = await panelRound();
    expect(startThankYouNotes(db, roundId)).toBe(2);
    expect(startThankYouNotes(db, roundId)).toBe(0);
    setThankYouSent(db, roundId, 1, true, "2026-12-09");
    saveThankYouEdits(db, roundId, [
      { subject: "Thanks Ben", body: "Hi Ben, mine." },
      { subject: "Thanks Robin", body: "Hi Robin, mine." },
    ]);
    let notes = getJob(db, roleId)!.rounds.find(
      (r) => r.id === roundId,
    )!.thankYou!;
    expect(notes[1]).toMatchObject({
      to: "Robin Hale",
      subject: "Thanks Robin",
      sentAt: "2026-12-09",
    });
    expect(noteRecipients(db, roundId)).toEqual([
      null,
      "VP Sales · Hiring manager",
    ]);
    expect(() =>
      saveThankYouEdits(db, roundId, [{ subject: "x", body: "y" }]),
    ).toThrow(/no longer exists/);

    expect(deleteThankYou(db, roundId, 0)).toBe("Ben Ko");
    notes = getJob(db, roleId)!.rounds.find((r) => r.id === roundId)!.thankYou!;
    expect(notes.map((n) => n.to)).toEqual(["Robin Hale"]);
    deleteThankYou(db, roundId, 0);
    expect(
      getJob(db, roleId)!.rounds.find((r) => r.id === roundId)!.thankYou,
    ).toBeNull();
    expect(() => deleteThankYou(db, roundId, 0)).toThrow(/no longer exists/);
  });

  it("lists every note with company, job, interview number, date and the recipient's title", async () => {
    const { db } = ctx.database;
    const { roundId } = await panelRound();
    startThankYouNotes(db, roundId);
    const rows = thankYouIndex(db);
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({
      company: "Northwind Ledger",
      jobTitle: "Director of Solutions Engineering",
      roundName: "Panel",
      roundNumber: 2,
      date: "2026-12-08",
      to: "Robin Hale",
      toDetail: "VP Sales · Hiring manager",
      sentAt: null,
    });
  });
});
