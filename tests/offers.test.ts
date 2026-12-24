import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { facts, jobEvents, offerAsks, offers, offerUpdates, roles } from "@/lib/db/schema";
import {
  agreedTerms,
  deadlineClash,
  deadlineDays,
  daysLeftLabel,
  DEFAULT_WEIGHTS,
  equityFallToFlip,
  fitScore,
  formatMoney,
  hopedTerms,
  moreTimeNote,
  parseAmount,
  parseAskValue,
  worth,
  type OfferTerms,
  type Ratings,
} from "@/lib/jobs/offer";
import { addRound, createJob, jobTimeline, updateJobStatus } from "@/lib/services/jobs";
import {
  addOfferUpdate,
  deleteAsk,
  deleteOffer,
  getCompareSettings,
  getOffer,
  interviewsAhead,
  liveOffers,
  saveAsk,
  saveOffer,
  saveOfferNumbers,
  saveRatings,
  saveToday,
  saveWeights,
  type AskInput,
  type OfferInput,
} from "@/lib/services/offers";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: fictional companies and numbers.

const terms = (over: Partial<OfferTerms>): OfferTerms => ({
  currency: "USD", rate: 1, base: null, bonusPct: null, signOn: null, equityYear: null, equityCount: 100, equityNote: null, matchPct: null, health: null, daysOff: null, location: null, startDate: null, ...over,
});
const FERN = terms({ base: 225_000, bonusPct: 15, signOn: 20_000, equityYear: 30_000, equityCount: 50, matchPct: 4, health: 3_600 });
const NORTH = terms({ base: 205_000, bonusPct: 20, equityYear: 60_000, matchPct: 3, health: 5_400 });

describe("offer maths", () => {
  it("adds up year one, later years and what is certain", () => {
    expect(worth(FERN)).toEqual({ sure: 230_400, once: 20_000, bonus: 33_750, equity: 15_000, yearOne: 299_150, later: 279_150, certain: 250_400 });
    expect(worth(NORTH).yearOne).toBe(306_750);
  });

  it("converts every amount with the typed rate, and treats blanks as nothing", () => {
    expect(worth(terms({ base: 100_000, health: 1_000 }), 1.5)).toMatchObject({ sure: 148_500, yearOne: 148_500 });
    expect(worth(terms({})).yearOne).toBe(0);
  });

  it("says how far shares must fall before the other offer pays more", () => {
    expect(equityFallToFlip(worth(NORTH), worth(FERN))).toBe(13);
    // At the percent it names the other really is ahead, and one less is not enough.
    const at = (pct: number) => worth({ ...NORTH, equityCount: 100 - pct }).yearOne;
    expect(at(13)).toBeLessThan(worth(FERN).yearOne);
    expect(at(12)).toBeGreaterThan(worth(FERN).yearOne);
  });

  it("has no flip when equity is not what puts it ahead", () => {
    expect(equityFallToFlip(worth(terms({ base: 300_000, equityYear: 1_000 })), worth(FERN))).toBeNull();
    expect(equityFallToFlip(worth(terms({ base: 400_000 })), worth(FERN))).toBeNull();
  });

  it("scores fit only once everything that counts is rated", () => {
    const all: Ratings = { pay: 4, role: 5, manager: 5, growth: 4, place: 3, stability: 3 };
    expect(fitScore(all, DEFAULT_WEIGHTS)).toBe(84);
    const partly: Ratings = { ...all, stability: undefined };
    expect(fitScore(partly, DEFAULT_WEIGHTS)).toBeNull();
    expect(fitScore(partly, { ...DEFAULT_WEIGHTS, stability: 0 })).toBe(86);
    expect(fitScore(all, { pay: 0, role: 0, manager: 0, growth: 0, place: 0, stability: 0 })).toBeNull();
  });

  it("reads amounts the way people type them", () => {
    expect(["$240,000", "240k", "1.2M", "15%", " 25 "].map(parseAmount)).toEqual([240_000, 240_000, 1_200_000, 15, 25]);
    expect(["", "lots", "-5", "1.2.3", "240 to 260"].map(parseAmount)).toEqual([null, null, null, null, null]);
  });

  it("checks an ask's value against its term", () => {
    expect(parseAskValue("base", "240k")).toBe("240000");
    expect(parseAskValue("bonus", "900")).toBeNull();
    expect(parseAskValue("answerBy", "2027-02-30")).toBeNull();
    expect(parseAskValue("location", "  ")).toBeNull();
  });

  it("formats any three-letter currency", () => {
    expect(formatMoney(1234.5, "USD")).toBe("$1,235");
    expect(formatMoney(1000, "EUR")).toBe("€1,000");
  });

  it("applies agreed asks to what stands, and open ones to what could be", () => {
    const made = { ...FERN, answerBy: "2026-12-31" };
    const asks = [
      { term: "base" as const, value: "240000", status: "to_ask" as const },
      { term: "answerBy" as const, value: "2027-01-08", status: "agreed" as const },
      { term: "signOn" as const, value: "50000", status: "refused" as const },
    ];
    expect(agreedTerms(made, asks)).toMatchObject({ base: 225_000, answerBy: "2027-01-08", signOn: 20_000 });
    expect(hopedTerms(made, asks)).toMatchObject({ base: 240_000, answerBy: "2027-01-08", signOn: 20_000 });
  });
});

describe("deadlines", () => {
  const offer = (roleId: string, answerBy: string | null) => ({ roleId, company: roleId, answerBy });
  const ahead = (roleId: string, date: string) => ({ roleId, company: roleId, name: "Final round", date });

  it("flags the first offer due before another job's interview, and suggests a later date", () => {
    const clash = deadlineClash([offer("north", "2027-01-06"), offer("fern", "2026-12-31")], [ahead("alder", "2027-01-05")], "2026-12-24");
    expect(clash).toMatchObject({ offer: { roleId: "fern" }, interview: { roleId: "alder" }, days: 5, askFor: "2027-01-08" });
  });

  it("stays quiet when nothing is cut short", () => {
    expect(deadlineClash([offer("fern", "2027-01-10")], [ahead("alder", "2027-01-05")], "2026-12-24")).toBeNull();
    expect(deadlineClash([offer("fern", null), offer("late", "2026-12-01")], [ahead("alder", "2027-01-05")], "2026-12-24")).toBeNull();
  });

  it("draws two to four weeks", () => {
    expect(deadlineDays("2026-12-24", ["2026-12-26"])).toHaveLength(14);
    expect(deadlineDays("2026-12-24", ["2027-01-10"])).toHaveLength(20);
    expect(deadlineDays("2026-12-24", ["2027-06-01"])).toHaveLength(28);
  });

  it("counts the days in words", () => {
    expect(["2026-12-31", "2026-12-25", "2026-12-24", "2026-12-22"].map((d) => daysLeftLabel("2026-12-24", d))).toEqual(["7 days left", "1 day left", "Due today", "2 days late"]);
  });

  it("drafts a note with a gap where a fact is missing", () => {
    const note = moreTimeNote({ company: "Quill Labs", role: "Director", answerBy: "2026-12-31", askFor: null, sender: null });
    expect(note).toContain("by Thu, Dec 31");
    expect(note).toContain("[date]");
    expect(note).toContain("[your name]");
  });
});

describe("offers in the vault", () => {
  let dir: string;
  let cleanup: () => void;
  let runtime: AppRuntime;
  let ctx: UnlockedContext;
  const now = new Date(2026, 11, 24, 10, 0);
  const input = (over: Partial<OfferInput> = {}): OfferInput => ({
    currency: "usd", rate: "", base: "225,000", bonusPct: "15", signOn: "20k", equityYear: "30k", equityCount: "50", equityNote: "Private options", matchPct: "4", health: "3600", daysOff: "20", location: "Hybrid", startDate: "2027-01-19", receivedOn: "2026-12-21", answerBy: "2026-12-31", answerTime: "17:00", ...over,
  });
  const ask = (over: Partial<AskInput> = {}): AskInput => ({ term: "base", label: "", value: "240k", reason: "Top of their range", factId: "", status: "to_ask", ...over });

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
  const db = () => ctx.database.db;
  const job = (company: string, stage: "onsite" | "applied" = "onsite") => createJob(ctx, { company, role: "Director", stage }, {});

  it("moves the job to Offer, starts the log, and never puts pay in the timeline", async () => {
    const roleId = await job("Quill Labs");
    saveOffer(db(), roleId, input(), now);
    expect(getOffer(db(), roleId)).toMatchObject({ currency: "USD", rate: 1, base: 225_000, signOn: 20_000, answerBy: "2026-12-31", updates: [{ date: "2026-12-21", title: "Offer received" }] });
    expect(db().select().from(roles).where(eq(roles.id, roleId)).get()?.stage).toBe("offer");
    // Everything but the generated ids and times, whose digits can match by chance.
    const trail = JSON.stringify(db().select().from(jobEvents).all(), (key, value) => (["id", "roleId", "time", "createdAt"].includes(key) ? undefined : value));
    expect(trail).toContain("Offer written down");
    expect(trail).not.toMatch(/225|20,?000/);
  });

  it("changes the one offer a job has, and refuses numbers it cannot read", async () => {
    const roleId = await job("Quill Labs");
    saveOffer(db(), roleId, input(), now);
    saveOffer(db(), roleId, input({ base: "230k" }), now);
    expect(db().select().from(offers).all()).toHaveLength(1);
    expect(getOffer(db(), roleId)?.base).toBe(230_000);
    expect(() => saveOffer(db(), roleId, input({ base: "a lot" }), now)).toThrow(/Base is not a number/);
    expect(() => saveOffer(db(), roleId, input({ matchPct: "400" }), now)).toThrow(/Retirement match/);
    expect(getOffer(db(), roleId)?.base).toBe(230_000);
  });

  it("does not reopen a closed job", async () => {
    const roleId = await job("Quill Labs");
    updateJobStatus(db(), roleId, { stage: "closed", outcome: "rejected" });
    expect(() => saveOffer(db(), roleId, input(), now)).toThrow(/closed/);
  });

  it("backs an ask with a verified fact only, and keeps asks to their own offer", async () => {
    const [a, b] = [await job("Quill Labs"), await job("Northwind Ledger")];
    saveOffer(db(), a, input(), now);
    saveOffer(db(), b, input(), now);
    const fact = (verified: boolean) => db().insert(facts).values({ type: "metric", text: "Grew a team from 9 to 17", verified }).returning().get().id;
    saveAsk(db(), a, null, ask({ factId: fact(true) }));
    saveAsk(db(), a, null, ask({ term: "signOn", value: "30k", factId: fact(false) }));
    const asks = getOffer(db(), a)?.asks ?? [];
    expect(asks.map((x) => [x.term, x.fact?.text ?? null])).toEqual([["base", "Grew a team from 9 to 17"], ["signOn", null]]);
    const id = asks[0]?.id ?? "";
    expect(() => saveAsk(db(), b, id, ask())).toThrow(/no longer exists/);
    expect(() => deleteAsk(db(), b, id)).toThrow(/no longer exists/);
    expect(() => saveAsk(db(), a, null, ask({ term: "other", value: "Laptop budget" }))).toThrow(/Name what/);
  });

  it("lists what stands, soonest first, and drops answered jobs", async () => {
    const [a, b] = [await job("Quill Labs"), await job("Northwind Ledger")];
    saveOffer(db(), a, input({ answerBy: "2027-01-06" }), now);
    saveOffer(db(), b, input(), now);
    expect(liveOffers(db()).map((o) => o.company)).toEqual(["Northwind Ledger", "Quill Labs"]);
    saveAsk(db(), b, null, ask({ term: "answerBy", value: "2027-01-08", status: "agreed" }));
    saveAsk(db(), b, null, ask());
    expect(liveOffers(db()).map((o) => [o.company, o.terms.answerBy, o.answerTime, o.toAsk])).toEqual([
      ["Quill Labs", "2027-01-06", "17:00", 0],
      ["Northwind Ledger", "2027-01-08", null, 1],
    ]);
    const due = () => jobTimeline(db(), b, "2026-12-01", "2027-01-31").filter((e) => e.kind === "deadline").map((e) => e.date);
    expect(due()).toEqual(["2027-01-08"]);
    updateJobStatus(db(), b, { stage: "offer", outcome: "accepted" });
    expect(liveOffers(db()).map((o) => o.company)).toEqual(["Quill Labs"]);
    expect(due()).toEqual([]);
  });

  it("uses the rate only for another currency", async () => {
    const roleId = await job("Quill Labs");
    saveOffer(db(), roleId, input({ currency: "EUR", rate: "1.1" }), now);
    expect(liveOffers(db())[0]?.terms.rate).toBe(1.1);
    saveToday(db(), { ...input(), currency: "EUR", company: "Halcyon Freight", role: "Director" });
    expect(liveOffers(db())[0]?.terms.rate).toBe(1);
  });

  it("keeps weights, ratings and today's job, and refuses values out of range", async () => {
    const roleId = await job("Quill Labs");
    saveOffer(db(), roleId, input(), now);
    saveWeights(db(), { ...DEFAULT_WEIGHTS, stability: 0 });
    saveRatings(db(), roleId, { pay: 4 });
    saveToday(db(), { ...input({ base: "198k" }), company: "Halcyon Freight", role: "Director" });
    saveRatings(db(), null, { pay: 2 });
    saveToday(db(), { ...input({ base: "199k" }), company: "Halcyon Freight", role: "Director" });
    expect(getCompareSettings(db())).toMatchObject({ weights: { stability: 0, pay: 5 }, today: { base: 199_000, signOn: null, ratings: { pay: 2 } } });
    expect(liveOffers(db())[0]?.ratings).toEqual({ pay: 4 });
    expect(() => saveWeights(db(), { ...DEFAULT_WEIGHTS, pay: 9 })).toThrow();
    expect(() => saveRatings(db(), roleId, { pay: 0 })).toThrow();
  });

  it("finds the last interview still ahead at jobs with no offer", async () => {
    const [a, b] = [await job("Quill Labs"), await job("Aldermoor Analytics")];
    saveOffer(db(), a, input(), now);
    for (const [r, name, date] of [[a, "Extra call", "2027-01-02"], [b, "Panel", "2026-12-28"], [b, "Final round", "2027-01-05"]] as const)
      addRound(db(), r, { name, date, time: null, interviewers: [], notes: null });
    expect(interviewsAhead(db(), "2026-12-24").map((i) => [i.company, i.name])).toEqual([["Aldermoor Analytics", "Final round"]]);
  });

  it("deletes everything an offer holds, and leaves the job", async () => {
    const roleId = await job("Quill Labs");
    saveOffer(db(), roleId, input(), now);
    saveAsk(db(), roleId, null, ask());
    addOfferUpdate(db(), roleId, { date: "2026-12-22", title: "Called back", note: "" });
    saveOfferNumbers(db(), roleId, { targetBase: "240k", lowestBase: "232k" });
    deleteOffer(db(), roleId, now);
    expect([offers, offerAsks, offerUpdates].map((t) => db().select().from(t).all().length)).toEqual([0, 0, 0]);
    expect(db().select().from(roles).all()).toHaveLength(1);
  });
});
