import { and, asc, desc, eq, gte, inArray } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase, DbExecutor } from "../db/client";
import { ASK_STATUSES, companies, facts, interviewRounds, OFFER_TERMS, offerAsks, offers, offerUpdates, roles, type AskStatus, type OfferTerm } from "../db/schema";
import { ISO_TIME, isValidIsoDate, localIsoDate } from "../jobs/calendar";
import { companyLook, type CompanyLook } from "../jobs/company-look";
import { agreedTerms, CRITERIA, DEFAULT_WEIGHTS, parseAmount, parseAskValue, TERMS, type InterviewAhead, type OfferTerms, type Ratings, type Weights } from "../jobs/offer";
import { logJobActivity } from "./job-activity";
import { updateJobStatus } from "./jobs";
import { pausedInterviewIds } from "./paused-rounds";
import { getSetting, setSetting } from "./settings";

/*
 * Offers: what each job offered, what the user asks for, and what happened.
 * Everything here is private: it stays in the encrypted database, is never
 * logged, and nothing in this file sends any of it to the AI. The one call that
 * can carry terms and asks is a negotiation practice (negotiation.ts).
 */

const MESSAGES = {
  JOB_NOT_FOUND: "That job no longer exists.",
  OFFER_NOT_FOUND: "That offer no longer exists.",
  ASK_NOT_FOUND: "That ask no longer exists.",
  UPDATE_NOT_FOUND: "That update no longer exists.",
  JOB_CLOSED: "That job is closed. Set its stage back to Offer first.",
} as const;

export class OfferError extends Error {
  constructor(readonly code: keyof typeof MESSAGES) {
    super(MESSAGES[code]);
    this.name = "OfferError";
  }
}

// ── Input ───────────────────────────────────────────────────────────────────

const typed = z.string().trim();
const optionalText = (max: number, name: string) => typed.max(max, `${name} is too long.`).transform((v) => v || null);
const optionalDate = (name: string) => typed.refine((v) => v === "" || isValidIsoDate(v), `${name} is not a date.`).transform((v) => v || null);
/** An amount as a person types it ("240,000", "240k"), or empty. */
const optionalAmount = (name: string, max = 1e9) =>
  typed.transform((v, ctx) => {
    if (!v) return null;
    const n = parseAmount(v);
    if (n === null || n > max) {
      ctx.addIssue({ code: "custom", message: `${name} is not a number the app can read. Try ${max > 1000 ? "240,000 or 240k" : "15"}.` });
      return z.NEVER;
    }
    return n;
  });

const termsShape = {
  currency: typed.toUpperCase().regex(/^[A-Z]{3}$/, "Use a three-letter currency, such as USD or EUR."),
  rate: typed.transform((v, ctx) => {
    const n = v ? parseAmount(v) : 1;
    if (n === null || n <= 0 || n > 1e6) {
      ctx.addIssue({ code: "custom", message: "The exchange rate has to be a number above zero, such as 1.08." });
      return z.NEVER;
    }
    return n;
  }),
  base: optionalAmount("Base"),
  bonusPct: optionalAmount("Bonus", 500),
  signOn: optionalAmount("Sign-on"),
  equityYear: optionalAmount("Equity a year"),
  equityCount: optionalAmount("How much of the equity you count", 100).transform((v) => v ?? 100),
  equityNote: optionalText(200, "The equity note"),
  matchPct: optionalAmount("Retirement match", 100),
  health: optionalAmount("Health cost"),
  daysOff: optionalAmount("Days off", 366),
  location: optionalText(120, "Where you work"),
};

export const offerInputSchema = z.object({
  ...termsShape,
  startDate: optionalDate("The start date"),
  receivedOn: optionalDate("The day you got the offer"),
  answerBy: optionalDate("The answer-by date"),
  answerTime: typed.refine((v) => v === "" || ISO_TIME.test(v), "Use the time picker.").transform((v) => v || null),
});
export type OfferInput = z.input<typeof offerInputSchema>;

export const todayInputSchema = z.object({ ...termsShape, company: optionalText(120, "The company"), role: optionalText(120, "The role") });
export type TodayInput = z.input<typeof todayInputSchema>;

export const askInputSchema = z
  .object({
    term: z.enum(OFFER_TERMS),
    label: optionalText(60, "The name"),
    value: typed.max(200, "Keep what you ask for under 200 characters."),
    reason: optionalText(500, "The reason"),
    factId: typed.transform((v) => v || null),
    status: z.enum(ASK_STATUSES),
  })
  .transform((v, ctx) => {
    const value = parseAskValue(v.term, v.value);
    if (value === null) {
      ctx.addIssue({ code: "custom", message: `Say what you want for ${TERMS[v.term].label.toLowerCase()}: ${TERMS[v.term].hint}.` });
      return z.NEVER;
    }
    if (v.term === "other" && !v.label) {
      ctx.addIssue({ code: "custom", message: "Name what you are asking for." });
      return z.NEVER;
    }
    return { ...v, value, label: v.term === "other" ? v.label : null };
  });
export type AskInput = z.input<typeof askInputSchema>;

export const updateInputSchema = z.object({
  date: z.string().refine(isValidIsoDate, "Pick the date."),
  title: typed.min(1, "Say what happened.").max(160, "Keep what happened under 160 characters."),
  note: optionalText(2000, "The note"),
});

export const numbersInputSchema = z.object({ targetBase: optionalAmount("Your target"), lowestBase: optionalAmount("The lowest you'd take") });

const ratingsSchema = z.object(Object.fromEntries(CRITERIA.map((c) => [c.key, z.number().int().min(1).max(5).optional()]))) as unknown as z.ZodType<Ratings>;
const weightsSchema = z.object(Object.fromEntries(CRITERIA.map((c) => [c.key, z.number().int().min(0).max(5)]))) as unknown as z.ZodType<Weights>;

// ── One job's offer ─────────────────────────────────────────────────────────

export interface AskView {
  id: string;
  term: OfferTerm;
  label: string;
  value: string;
  reason: string | null;
  status: AskStatus;
  fact: { id: string; text: string; verified: boolean } | null;
}

export interface OfferView extends OfferTerms {
  id: string;
  roleId: string;
  receivedOn: string | null;
  answerBy: string | null;
  answerTime: string | null;
  targetBase: number | null;
  lowestBase: number | null;
  ratings: Ratings;
  asks: AskView[];
  updates: { id: string; date: string; title: string; note: string | null }[];
}

const termRank = new Map(OFFER_TERMS.map((t, i) => [t, i]));

function asksFor(db: AppDatabase, offerIds: readonly string[]): Map<string, AskView[]> {
  const byOffer = new Map<string, AskView[]>();
  if (!offerIds.length) return byOffer;
  const rows = db
    .select({ ask: offerAsks, factText: facts.text, factVerified: facts.verified })
    .from(offerAsks)
    .leftJoin(facts, eq(offerAsks.factId, facts.id))
    .where(inArray(offerAsks.offerId, [...offerIds]))
    .orderBy(asc(offerAsks.createdAt))
    .all()
    .sort((a, b) => (termRank.get(a.ask.term) ?? 0) - (termRank.get(b.ask.term) ?? 0));
  for (const { ask, factText, factVerified } of rows) {
    const view: AskView = {
      id: ask.id,
      term: ask.term,
      label: ask.label ?? TERMS[ask.term].label,
      value: ask.value,
      reason: ask.reason,
      status: ask.status,
      fact: ask.factId && factText !== null ? { id: ask.factId, text: factText, verified: factVerified === true } : null,
    };
    byOffer.set(ask.offerId, [...(byOffer.get(ask.offerId) ?? []), view]);
  }
  return byOffer;
}

export function getOffer(db: AppDatabase, roleId: string): OfferView | null {
  const row = db.select().from(offers).where(eq(offers.roleId, roleId)).get();
  if (!row) return null;
  const updates = db
    .select({ id: offerUpdates.id, date: offerUpdates.date, title: offerUpdates.title, note: offerUpdates.note })
    .from(offerUpdates)
    .where(eq(offerUpdates.offerId, row.id))
    .orderBy(desc(offerUpdates.date), desc(offerUpdates.createdAt))
    .all();
  return { ...row, asks: asksFor(db, [row.id]).get(row.id) ?? [], updates };
}

/**
 * Writes down a job's offer, or changes its terms. The first time, the job
 * moves on to the Offer stage and the update log starts with the day it came.
 */
export function saveOffer(db: AppDatabase, roleId: string, input: OfferInput, now: Date = new Date()): void {
  const data = offerInputSchema.parse(input);
  const job = db.select({ stage: roles.stage, outcome: roles.outcome }).from(roles).where(eq(roles.id, roleId)).get();
  if (!job) throw new OfferError("JOB_NOT_FOUND");
  const existing = db.select({ id: offers.id }).from(offers).where(eq(offers.roleId, roleId)).get();
  if (existing) {
    db.transaction((tx) => {
      tx.update(offers).set(data).where(eq(offers.id, existing.id)).run();
      logJobActivity(tx, roleId, "Offer terms changed", null, now);
    });
    return;
  }
  if (job.stage === "closed") throw new OfferError("JOB_CLOSED");
  db.transaction((tx) => {
    const { id } = tx.insert(offers).values({ roleId, ...data }).returning({ id: offers.id }).get();
    tx.insert(offerUpdates).values({ offerId: id, date: data.receivedOn ?? localIsoDate(now), title: "Offer received" }).run();
    logJobActivity(tx, roleId, "Offer written down", null, now);
  });
  if (job.stage !== "offer") updateJobStatus(db, roleId, { stage: "offer", outcome: job.outcome }, localIsoDate(now));
}

export function deleteOffer(db: AppDatabase, roleId: string, now: Date = new Date()): void {
  if (db.delete(offers).where(eq(offers.roleId, roleId)).run().changes === 0) throw new OfferError("OFFER_NOT_FOUND");
  logJobActivity(db, roleId, "Offer deleted", null, now);
}

function offerId(db: DbExecutor, roleId: string): string {
  const row = db.select({ id: offers.id }).from(offers).where(eq(offers.roleId, roleId)).get();
  if (!row) throw new OfferError("OFFER_NOT_FOUND");
  return row.id;
}

/** Adds an ask, or changes one when `askId` is given. Only a verified fact can back it. */
export function saveAsk(db: AppDatabase, roleId: string, askId: string | null, input: AskInput): void {
  const data = askInputSchema.parse(input);
  const offer = offerId(db, roleId);
  const fact = data.factId ? db.select({ id: facts.id }).from(facts).where(and(eq(facts.id, data.factId), eq(facts.verified, true))).get() : null;
  const values = { ...data, factId: fact?.id ?? null };
  if (askId === null) {
    db.insert(offerAsks).values({ offerId: offer, ...values }).run();
    return;
  }
  const res = db.update(offerAsks).set(values).where(and(eq(offerAsks.id, askId), eq(offerAsks.offerId, offer))).run();
  if (res.changes === 0) throw new OfferError("ASK_NOT_FOUND");
}

export function deleteAsk(db: AppDatabase, roleId: string, askId: string): void {
  const res = db.delete(offerAsks).where(and(eq(offerAsks.id, askId), eq(offerAsks.offerId, offerId(db, roleId)))).run();
  if (res.changes === 0) throw new OfferError("ASK_NOT_FOUND");
}

export function addOfferUpdate(db: AppDatabase, roleId: string, input: z.input<typeof updateInputSchema>): void {
  const data = updateInputSchema.parse(input);
  db.insert(offerUpdates).values({ offerId: offerId(db, roleId), ...data }).run();
}

export function deleteOfferUpdate(db: AppDatabase, roleId: string, updateId: string): void {
  const res = db.delete(offerUpdates).where(and(eq(offerUpdates.id, updateId), eq(offerUpdates.offerId, offerId(db, roleId)))).run();
  if (res.changes === 0) throw new OfferError("UPDATE_NOT_FOUND");
}

export function saveOfferNumbers(db: AppDatabase, roleId: string, input: z.input<typeof numbersInputSchema>): void {
  const data = numbersInputSchema.parse(input);
  db.update(offers).set(data).where(eq(offers.id, offerId(db, roleId))).run();
}

// ── Comparing ───────────────────────────────────────────────────────────────

const COMPARE_KEY = "offers.compare";

export interface TodayJob extends OfferTerms {
  company: string | null;
  role: string | null;
  ratings: Ratings;
}

export interface CompareSettings {
  weights: Weights;
  /** The currency totals are shown in. */
  currency: string;
  today: TodayJob | null;
}

export function getCompareSettings(db: AppDatabase): CompareSettings {
  let stored: Partial<CompareSettings> = {};
  try {
    stored = (JSON.parse(getSetting(db, COMPARE_KEY) ?? "{}") as Partial<CompareSettings> | null) ?? {};
  } catch {
    // Unreadable settings count as none.
  }
  const weights = weightsSchema.safeParse(stored.weights);
  return { weights: weights.success ? weights.data : DEFAULT_WEIGHTS, currency: stored.currency ?? "USD", today: stored.today ?? null };
}

const saveCompare = (db: AppDatabase, change: Partial<CompareSettings>) => setSetting(db, COMPARE_KEY, JSON.stringify({ ...getCompareSettings(db), ...change }));

export function saveWeights(db: AppDatabase, weights: unknown): void {
  saveCompare(db, { weights: weightsSchema.parse(weights) });
}

/** Saves the ratings of one job's offer, or of the user's job today when `roleId` is null. */
export function saveRatings(db: AppDatabase, roleId: string | null, ratings: unknown): void {
  const data = ratingsSchema.parse(ratings);
  if (roleId === null) {
    const { today } = getCompareSettings(db);
    if (today) saveCompare(db, { today: { ...today, ratings: data } });
    return;
  }
  db.update(offers).set({ ratings: data }).where(eq(offers.id, offerId(db, roleId))).run();
}

/** Saves what the user's job pays today: the column every offer is held against. Its currency is the one totals are shown in. */
export function saveToday(db: AppDatabase, input: TodayInput): void {
  const data = todayInputSchema.parse({ ...input, rate: "1" });
  saveCompare(db, { currency: data.currency, today: { ...data, signOn: null, startDate: null, ratings: getCompareSettings(db).today?.ratings ?? {} } });
}

export function clearToday(db: AppDatabase): void {
  saveCompare(db, { today: null });
}

export interface OfferSummary {
  roleId: string;
  company: string;
  role: string;
  look: CompanyLook;
  /** What stands now: the offer with everything they agreed to. */
  terms: OfferTerms & { answerBy: string | null };
  answerTime: string | null;
  ratings: Ratings;
  /** Asks the user has still to make. */
  toAsk: number;
  asks: number;
}

/** Offers the user has not answered yet, the soonest deadline first. Closed and decided jobs are left out. */
export function liveOffers(db: AppDatabase): OfferSummary[] {
  const rows = db
    .select({ offer: offers, title: roles.title, stage: roles.stage, outcome: roles.outcome, company: companies.name, icon: companies.icon, color: companies.color })
    .from(offers)
    .innerJoin(roles, eq(offers.roleId, roles.id))
    .leftJoin(companies, eq(roles.companyId, companies.id))
    .all()
    .filter((r) => r.stage !== "closed" && r.outcome === null);
  const asks = asksFor(db, rows.map((r) => r.offer.id));
  const home = getCompareSettings(db).currency;
  return rows
    .map(({ offer, title, company, icon, color }): OfferSummary => {
      const mine = asks.get(offer.id) ?? [];
      const { answerTime, ratings, currency, base, bonusPct, signOn, equityYear, equityCount, equityNote, matchPct, health, daysOff, location, startDate, answerBy } = offer;
      const rate = currency === home ? 1 : offer.rate;
      const made = { currency, rate, base, bonusPct, signOn, equityYear, equityCount, equityNote, matchPct, health, daysOff, location, startDate, answerBy };
      const terms = agreedTerms(made, mine);
      return {
        roleId: offer.roleId,
        company: company ?? title,
        role: title,
        look: companyLook(company ?? title, icon, color),
        terms,
        // A time belongs to the date it was given with.
        answerTime: terms.answerBy === answerBy ? answerTime : null,
        ratings,
        toAsk: mine.filter((a) => a.status === "to_ask").length,
        asks: mine.length,
      };
    })
    .sort((a, b) => (a.terms.answerBy ?? "9999").localeCompare(b.terms.answerBy ?? "9999") || a.company.localeCompare(b.company));
}

export function liveOfferCount(db: AppDatabase): number {
  return liveOffers(db).length;
}

export interface JobInterviewAhead extends InterviewAhead {
  look: CompanyLook;
}

/** The last interview booked with every open job that has not made an offer: what a deadline can cut short. */
export function interviewsAhead(db: AppDatabase, today: string): JobInterviewAhead[] {
  const held = pausedInterviewIds(db);
  const offered = new Set(db.select({ roleId: offers.roleId }).from(offers).all().map((o) => o.roleId));
  const last = new Map<string, JobInterviewAhead>();
  const rows = db
    .select({ id: interviewRounds.id, name: interviewRounds.name, date: interviewRounds.date, roleId: roles.id, title: roles.title, stage: roles.stage, company: companies.name, icon: companies.icon, color: companies.color })
    .from(interviewRounds)
    .innerJoin(roles, eq(interviewRounds.roleId, roles.id))
    .leftJoin(companies, eq(roles.companyId, companies.id))
    .where(gte(interviewRounds.date, today))
    .orderBy(asc(interviewRounds.date))
    .all();
  for (const r of rows) {
    if (held.has(r.id) || offered.has(r.roleId) || r.stage === "closed") continue;
    last.set(r.roleId, { roleId: r.roleId, company: r.company ?? r.title, look: companyLook(r.company ?? r.title, r.icon, r.color), name: r.name, date: r.date });
  }
  return [...last.values()].sort((a, b) => a.date.localeCompare(b.date));
}
