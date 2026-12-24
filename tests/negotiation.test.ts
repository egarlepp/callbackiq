import type Anthropic from "@anthropic-ai/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClaudeClient } from "@/lib/ai/client";
import { debriefInput, recruiterInput, resolveDebrief, type NegotiationBrief } from "@/lib/ai/negotiation";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { negotiationPractices } from "@/lib/db/schema";
import { CALL_KINDS, callNumbers, checksFor, MANNERS, MAX_REPLIES, openingLine, scriptedLine, spokenBases } from "@/lib/jobs/negotiation";
import { createJob } from "@/lib/services/jobs";
import {
  addReply,
  answerAsRecruiter,
  debriefPractice,
  deletePractice,
  endPractice,
  getPractice,
  keepLine,
  keptLines,
  listPractices,
  saveOwnChecks,
  startPractice,
  type PracticeInput,
} from "@/lib/services/negotiation";
import { deleteOffer, getOffer, saveAsk, saveOffer, saveOfferNumbers, saveToday, type OfferInput } from "@/lib/services/offers";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: fictional companies and numbers.

describe("numbers said out loud", () => {
  const heard = (text: string) => spokenBases(text, 225_000);

  it.each([
    ["I'm looking for $240,000 on base.", [240_000]],
    ["Could we do 240k?", [240_000]],
    ["I had 240 in mind.", [240_000]],
    ["If that's hard, 218 could work with a bigger sign-on.", [218_000]],
    ["218 might be okay.", [218_000]],
    ["I can't do 218, not even close.", [218_000]],
    ["Two forty would do it.", [240_000]],
    ["Two hundred and forty thousand dollars.", [240_000]],
    ["two hundred thirty-five", [235_000]],
    ["I'd like 240, but 232.5k works.", [240_000, 232_500]],
    ["Somewhere between two thirty and two forty.", [230_000, 240_000]],
  ])("reads %s", (text, want) => expect(heard(text)).toEqual(want));

  it.each(["You offered 225.", "I ran 240 customers.", "A 20k sign-on and 15 percent bonus.", "I need 5 days, until the 6th.", "I grew the team from nine to seventeen.", "I'd love to join."])("does not take a base from: %s", (text) =>
    expect(heard(text)).toEqual([]),
  );

  it("keeps the first and lowest base and the longest answer, from the user's side only", () => {
    const turns = [
      { who: "recruiter" as const, text: "We could do 180k.", seconds: null },
      { who: "you" as const, text: "I'm after 240.", seconds: 21 },
      { who: "you" as const, text: "Fine, 230 then.", seconds: 48 },
    ];
    expect(callNumbers(turns, 225_000)).toEqual({ first: 240_000, lowest: 230_000, longest: 48 });
    expect(callNumbers(turns, null)).toEqual({ first: null, lowest: null, longest: 48 });
  });
});

describe("ready-made calls", () => {
  it("has an opening, five lines and six checks for every call, with no figures in them", () => {
    for (const kind of CALL_KINDS) {
      const lines = [...MANNERS.map((m) => openingLine(kind, m)), ...Array.from({ length: MAX_REPLIES }, (_, i) => scriptedLine(kind, i + 1))];
      expect(new Set(lines).size).toBe(MANNERS.length + MAX_REPLIES);
      expect(lines.join(" ")).not.toMatch(/\d/);
      expect(new Set(checksFor(kind).map((c) => c.key)).size).toBe(6);
    }
  });
});

const brief = (over: Partial<NegotiationBrief> = {}): NegotiationBrief => ({
  role: "Director",
  company: "Quill Labs",
  kind: "more",
  manner: "firm",
  shared: { terms: [{ label: "Base", value: "$225,000" }], asks: null, rival: false },
  turns: [
    { who: "recruiter", text: "Where do you stand?", seconds: null },
    { who: "you", text: "I want this job. I'm looking for 240.", seconds: 12 },
  ],
  ...over,
});

describe("the AI's debrief", () => {
  const output = (over: Record<string, unknown> = {}) => ({ checks: [{ key: "want-job", result: "yes" as const, quote: "“I want this job”", note: "You opened with it." }], keep: "Keep it.", fix: "Wait.", say: "What would get us to $240,000?", ...over });

  it("quotes only what the user said, and ignores checks nobody asked for", () => {
    const made = output({ checks: [{ key: "want-job", result: "yes", quote: "I love your mission", note: "Good." }, { key: "smile", result: "yes", quote: "", note: "" }] });
    expect(resolveDebrief(made, brief()).checks).toEqual([{ key: "want-job", result: "yes", note: "Good." }]);
    expect(resolveDebrief(output(), brief()).checks[0]?.note).toBe("“I want this job” You opened with it.");
  });

  it("drops a line that rests on a number nobody gave it", () => {
    expect(resolveDebrief(output(), brief()).debrief.say).toBe("What would get us to $240,000?");
    expect(resolveDebrief(output({ say: "Another company offered me 260." }), brief()).debrief.say).toBeNull();
  });

  it("tells the recruiter to wrap up on the last reply", () => {
    expect(recruiterInput(brief(), 0)).toContain("set done to true");
    expect(recruiterInput(brief(), 2)).toContain("2 more times");
  });
});

describe("practices in the vault", () => {
  let dir: string;
  let cleanup: () => void;
  let runtime: AppRuntime;
  let ctx: UnlockedContext;
  let roleId: string;
  const AI = "Claude";
  const offer: OfferInput = {
    currency: "USD", rate: "", base: "225,000", bonusPct: "15", signOn: "", equityYear: "", equityCount: "", equityNote: "", matchPct: "", health: "", daysOff: "20", location: "Hybrid", startDate: "", receivedOn: "", answerBy: "2026-12-31", answerTime: "",
  };
  const withAi = (over: Partial<NonNullable<PracticeInput["ai"]>> = {}): PracticeInput => ({ kind: "more", manner: "firm", ai: { consent: true, sentTo: AI, terms: true, asks: true, rival: false, ...over } });
  const alone: PracticeInput = { kind: "more", manner: "friendly", ai: null };

  function fakeAi(...answers: unknown[]) {
    const sent: string[] = [];
    const parse = vi.fn(async (body: unknown) => {
      sent.push(JSON.stringify(body));
      return { stop_reason: "end_turn", model: "claude-opus-5-5", usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0 }, parsed_output: answers[Math.min(sent.length, answers.length) - 1] };
    });
    return { client: new ClaudeClient({ sdk: { beta: { messages: { parse } } } as unknown as Anthropic }), sent };
  }

  beforeEach(async () => {
    ({ dir, cleanup } = makeTempDir());
    runtime = new AppRuntime(loadConfig({ CALLBACKIQ_DATA_DIR: dir }));
    await runtime.setup(PASSPHRASE, FAST_KDF);
    ctx = runtime.require();
    roleId = await createJob(ctx, { company: "Quill Labs", role: "Director", stage: "onsite" }, {});
    saveOffer(db(), roleId, offer);
    saveAsk(db(), roleId, null, { term: "base", label: "", value: "241,000", reason: "I led the rollout already", factId: "", status: "to_ask" });
  });
  afterEach(() => {
    runtime.lock();
    cleanup();
  });
  const db = () => ctx.database.db;

  it("runs a call alone from start to finish", () => {
    const id = startPractice(db(), roleId, alone);
    expect(getPractice(db(), id)).toMatchObject({ company: "Quill Labs", shared: null, sentTo: null, turns: [{ who: "recruiter" }] });
    expect(() => addReply(db(), id, "  ", 3)).toThrow(/no answer/);
    for (let i = 0; i < MAX_REPLIES; i += 1) addReply(db(), id, "I'm looking for 240.", 12.4);
    const p = getPractice(db(), id);
    expect(p?.over).toBe(true);
    expect(p?.turns).toHaveLength(1 + MAX_REPLIES * 2);
    expect(p?.turns[1]).toEqual({ who: "you", text: "I'm looking for 240.", seconds: 12 });
    expect(() => addReply(db(), id, "One more thing", null)).toThrow(/has ended/);
    expect(endPractice(db(), id)).toBe(true);
    saveOwnChecks(db(), id, { "want-job": "yes", "one-number": "partly", held: "maybe", smile: "yes" });
    expect(listPractices(db(), [roleId])).toMatchObject([{ id, withAi: false, ended: true, met: 1, checked: 2 }]);
    deletePractice(db(), id);
    expect(getPractice(db(), id)).toBeNull();
  });

  it("throws away a call where nothing was said, and goes with its offer", () => {
    expect(endPractice(db(), startPractice(db(), roleId, alone))).toBe(false);
    startPractice(db(), roleId, alone);
    expect(db().select().from(negotiationPractices).all()).toHaveLength(1);
    deleteOffer(db(), roleId);
    expect(db().select().from(negotiationPractices).all()).toHaveLength(0);
  });

  it("never lets the AI into a practice nobody agreed to", async () => {
    expect(() => startPractice(db(), roleId, withAi({ consent: false }))).toThrow(/agree/);
    const { client, sent } = fakeAi({ line: "Hello.", done: false });
    const id = startPractice(db(), roleId, alone);
    addReply(db(), id, "I'm looking for 240.", null);
    await expect(debriefPractice(db(), client, id, AI)).rejects.toThrow(/agree/);
    expect(sent).toHaveLength(0);
  });

  it("refuses to send to a service other than the one agreed to", async () => {
    const { client, sent } = fakeAi({ line: "Hello.", done: false });
    const id = startPractice(db(), roleId, withAi());
    addReply(db(), id, "I'm looking for 240.", null);
    await expect(answerAsRecruiter(db(), client, id, "Another AI")).rejects.toThrow(/not the one you agreed to/);
    await expect(debriefPractice(db(), client, id, "Another AI")).rejects.toThrow(/not the one you agreed to/);
    expect(sent).toHaveLength(0);
  });

  it("sends what was ticked, and never the lowest, the target, another offer or today's pay", async () => {
    saveOfferNumbers(db(), roleId, { targetBase: "243,111", lowestBase: "228,222" });
    const other = await createJob(ctx, { company: "Northwind Ledger", role: "VP", stage: "onsite" }, {});
    saveOffer(db(), other, { ...offer, base: "251,333" });
    saveToday(db(), { ...offer, base: "197,444", company: "Halcyon Freight", role: "Manager" });
    const { client, sent } = fakeAi({ line: "What are you basing that on?", done: false }, { checks: [], keep: "a", fix: "b", say: "c" });
    const id = startPractice(db(), roleId, withAi({ rival: true }));
    addReply(db(), id, "I want to join.", null);
    await answerAsRecruiter(db(), client, id, AI);
    endPractice(db(), id);
    await debriefPractice(db(), client, id, AI);
    expect(sent).toHaveLength(2);
    for (const body of sent) {
      expect(body).toContain("$225,000");
      expect(body).toContain("$241,000");
      expect(body).toContain("I led the rollout already");
      expect(body).toContain("has another offer");
      expect(body).not.toMatch(/243|228|251|197|Northwind|Halcyon/);
    }
  });

  it("leaves out what was not ticked", async () => {
    const { client, sent } = fakeAi({ line: "Go on.", done: false });
    const id = startPractice(db(), roleId, withAi({ terms: false, asks: false }));
    addReply(db(), id, "I want to join.", null);
    await answerAsRecruiter(db(), client, id, AI);
    expect(sent[0]).toContain("Quill Labs");
    expect(sent[0]).not.toMatch(/225|241|rollout|another offer|2026-12-31|Dec 31/);
    const p = getPractice(db(), id);
    expect(p && debriefInput({ ...p, shared: p.shared ?? brief().shared })).not.toMatch(/225|241|rollout/);
  });

  it("answers once per reply, and leaves an ended call alone", async () => {
    const { client, sent } = fakeAi({ line: "Go on.", done: false });
    const id = startPractice(db(), roleId, withAi());
    await answerAsRecruiter(db(), client, id, AI);
    expect(sent).toHaveLength(0);
    addReply(db(), id, "I want to join.", null);
    expect(() => addReply(db(), id, "Hello?", null)).toThrow(/hasn't answered/);
    const asking = answerAsRecruiter(db(), client, id, AI);
    endPractice(db(), id);
    await asking;
    expect(getPractice(db(), id)?.turns).toHaveLength(2);
  });

  it("keeps a debrief's line with the offer until it is taken off", async () => {
    const { client } = fakeAi({ checks: [], keep: "a", fix: "b", say: "What would make that possible?" });
    const id = startPractice(db(), roleId, withAi());
    addReply(db(), id, "I want to join.", null);
    endPractice(db(), id);
    const offerId = getOffer(db(), roleId)?.id ?? "";
    await debriefPractice(db(), client, id, AI);
    keepLine(db(), id, true);
    expect(keptLines(db(), offerId)).toEqual([{ practiceId: id, line: "What would make that possible?" }]);
    keepLine(db(), id, false);
    expect(keptLines(db(), offerId)).toEqual([]);
  });
});
