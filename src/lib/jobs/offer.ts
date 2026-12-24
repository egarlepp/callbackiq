import { addDays, daysBetween, formatDate, isValidIsoDate } from "./calendar";
import type { AskStatus, OfferTerm } from "../db/schema";

/*
 * What an offer is worth and how offers compare. Pure arithmetic on numbers
 * the user typed: before tax, no cost-of-living adjustment, no AI.
 */

// ── What matters ────────────────────────────────────────────────────────────

export const CRITERIA = [
  { key: "pay", label: "Pay", weight: 5 },
  { key: "role", label: "Role and scope", weight: 5 },
  { key: "manager", label: "Manager and team", weight: 4 },
  { key: "growth", label: "Growth", weight: 3 },
  { key: "place", label: "Where I work", weight: 3 },
  { key: "stability", label: "Stability", weight: 2 },
] as const;
export type CriterionKey = (typeof CRITERIA)[number]["key"];
export const CRITERION_KEYS = CRITERIA.map((c) => c.key) as [CriterionKey, ...CriterionKey[]];
/** 1 to 5 per criterion; one left out is not rated yet. */
export type Ratings = Partial<Record<CriterionKey, number>>;
/** 0 (does not count) to 5 per criterion. */
export type Weights = Record<CriterionKey, number>;
export const DEFAULT_WEIGHTS = Object.fromEntries(CRITERIA.map((c) => [c.key, c.weight])) as Weights;

/** 0 to 100, or null until every criterion that counts is rated: a part-rated offer would not compare fairly. */
export function fitScore(ratings: Ratings, weights: Weights): number | null {
  let got = 0;
  let most = 0;
  for (const { key } of CRITERIA) {
    if (!weights[key]) continue;
    const rating = ratings[key];
    if (!rating) return null;
    got += weights[key] * rating;
    most += weights[key] * 5;
  }
  return most ? Math.round((got / most) * 100) : null;
}

/** "Best on role and scope", from the highest rating (the first, when several tie). */
export function bestOn(ratings: Ratings): string | null {
  const top = CRITERIA.reduce<(typeof CRITERIA)[number] | null>((best, c) => ((ratings[c.key] ?? 0) > (best ? (ratings[best.key] ?? 0) : 0) ? c : best), null);
  return top ? `Best on ${top.label.charAt(0).toLowerCase()}${top.label.slice(1)}` : null;
}

// ── Money ───────────────────────────────────────────────────────────────────

/** An offer's terms, or the user's job today. Amounts are in `currency`, a year where that applies. */
export interface OfferTerms {
  currency: string;
  /** One unit of `currency` in the currency offers are compared in. */
  rate: number;
  base: number | null;
  bonusPct: number | null;
  signOn: number | null;
  equityYear: number | null;
  /** How much of the equity's value the user counts, 0 to 100. */
  equityCount: number;
  equityNote: string | null;
  matchPct: number | null;
  health: number | null;
  daysOff: number | null;
  location: string | null;
  startDate: string | null;
}

export interface Worth {
  /** Base plus retirement match, less health cover. */
  sure: number;
  once: number;
  bonus: number;
  equity: number;
  yearOne: number;
  later: number;
  certain: number;
}

/** What the terms are worth, in the offer's own currency unless `rate` is given. */
export function worth(t: OfferTerms, rate = 1): Worth {
  const base = (t.base ?? 0) * rate;
  const sure = base + (base * (t.matchPct ?? 0)) / 100 - (t.health ?? 0) * rate;
  const once = (t.signOn ?? 0) * rate;
  const bonus = (base * (t.bonusPct ?? 0)) / 100;
  const equity = ((t.equityYear ?? 0) * rate * t.equityCount) / 100;
  return { sure, once, bonus, equity, yearOne: sure + once + bonus + equity, later: sure + bonus + equity, certain: sure + once };
}

export const SEGMENTS = [
  { key: "sure", label: "Certain every year", className: "bg-offer-sure" },
  { key: "once", label: "Paid once", className: "bg-offer-once" },
  { key: "bonus", label: "Bonus at target", className: "bg-offer-bonus" },
  { key: "equity", label: "Equity, as you count it", className: "bg-offer-equity" },
] as const satisfies readonly { key: keyof Worth; label: string; className: string }[];

/**
 * How far the leader's equity must fall, in whole percent, before `other`
 * pays more in year one. Null when no fall is enough, or it has no equity.
 */
export function equityFallToFlip(leader: Worth, other: Worth): number | null {
  const gap = leader.yearOne - other.yearOne;
  if (gap < 0 || leader.equity <= 0 || gap >= leader.equity) return null;
  // The smallest whole percent that puts `other` ahead, not level.
  return Math.floor((gap / leader.equity) * 100 + 1e-9) + 1;
}

export function formatMoney(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: 0 }).format(Math.round(amount));
  } catch {
    return `${currency} ${Math.round(amount).toLocaleString("en-US")}`;
  }
}

/** A number typed by a person: "$240,000", "240k", "15%", "1.2m". Null when it is not one. */
export function parseAmount(text: string): number | null {
  const m = /^(\d+(?:\.\d+)?|\.\d+)([km])?$/i.exec(text.replace(/[\s,$€£%]/g, ""));
  if (!m) return null;
  const n = Number(m[1]) * (m[2] ? (m[2].toLowerCase() === "k" ? 1_000 : 1_000_000) : 1);
  return Number.isFinite(n) ? n : null;
}

// ── Asks ────────────────────────────────────────────────────────────────────

type TermKind = "money" | "percent" | "days" | "date" | "text";
export const TERMS: Record<OfferTerm, { label: string; kind: TermKind; hint: string }> = {
  base: { label: "Base", kind: "money", hint: "240,000 or 240k" },
  bonus: { label: "Bonus", kind: "percent", hint: "a percent of base, such as 20" },
  signOn: { label: "Sign-on", kind: "money", hint: "30,000 or 30k" },
  equity: { label: "Equity a year", kind: "money", hint: "its value a year, such as 50k" },
  daysOff: { label: "Days off", kind: "days", hint: "days a year, such as 25" },
  startDate: { label: "Start date", kind: "date", hint: "a date" },
  answerBy: { label: "Answer by", kind: "date", hint: "a date" },
  location: { label: "Where you work", kind: "text", hint: "such as two days in the office" },
  other: { label: "Something else", kind: "text", hint: "in your own words" },
};

export const ASK_STATUS_LABELS: Record<AskStatus, string> = {
  to_ask: "To ask",
  asked: "Asked, waiting",
  agreed: "Agreed",
  refused: "They said no",
  not_asking: "Not asking",
};

/** An ask's value as it is stored, or null when it does not suit the term. */
export function parseAskValue(term: OfferTerm, text: string): string | null {
  const value = text.trim();
  const { kind } = TERMS[term];
  if (kind === "text") return value || null;
  if (kind === "date") return isValidIsoDate(value) ? value : null;
  const n = parseAmount(value);
  if (n === null || (kind === "percent" && n > 500) || (kind === "days" && n > 366) || n > 1e9) return null;
  return String(n);
}

export function formatTermValue(term: OfferTerm, value: string | null, currency: string): string {
  if (value === null) return "–";
  switch (TERMS[term].kind) {
    case "money":
      return formatMoney(Number(value), currency);
    case "percent":
      return `${value}%`;
    case "days":
      return `${value} days`;
    case "date":
      return formatDate(value);
    case "text":
      return value;
  }
}

export interface AskLike {
  term: OfferTerm;
  value: string;
  status: AskStatus;
}
type Negotiable = OfferTerms & { answerBy: string | null };

/** What they offered for a term, in the form an ask's value takes. */
export function offeredValue(t: Negotiable, term: OfferTerm): string | null {
  const num = (n: number | null) => (n === null ? null : String(n));
  switch (term) {
    case "base":
      return num(t.base);
    case "bonus":
      return num(t.bonusPct);
    case "signOn":
      return num(t.signOn);
    case "equity":
      return num(t.equityYear);
    case "daysOff":
      return num(t.daysOff);
    case "startDate":
      return t.startDate;
    case "answerBy":
      return t.answerBy;
    case "location":
      return t.location;
    case "other":
      return null;
  }
}

/** The terms once the asks with one of these statuses are met. */
export function withAsks<T extends Negotiable>(terms: T, asks: readonly AskLike[], statuses: readonly AskStatus[]): T {
  const out = { ...terms };
  for (const a of asks) {
    if (!statuses.includes(a.status)) continue;
    if (a.term === "base") out.base = Number(a.value);
    else if (a.term === "bonus") out.bonusPct = Number(a.value);
    else if (a.term === "signOn") out.signOn = Number(a.value);
    else if (a.term === "equity") out.equityYear = Number(a.value);
    else if (a.term === "daysOff") out.daysOff = Number(a.value);
    else if (a.term === "startDate") out.startDate = a.value;
    else if (a.term === "answerBy") out.answerBy = a.value;
    else if (a.term === "location") out.location = a.value;
  }
  return out;
}

/** What stands now: the offer with everything they agreed to. */
export const agreedTerms = <T extends Negotiable>(terms: T, asks: readonly AskLike[]): T => withAsks(terms, asks, ["agreed"]);
/** The offer if they say yes to every ask that is still alive. */
export const hopedTerms = <T extends Negotiable>(terms: T, asks: readonly AskLike[]): T => withAsks(terms, asks, ["agreed", "asked", "to_ask"]);

// ── Deadlines ───────────────────────────────────────────────────────────────

/** An answer due within this many days is shown as urgent. */
export const SOON_DAYS = 7;

export function daysLeftLabel(today: string, date: string): string {
  const n = daysBetween(today, date);
  if (n < 0) return n === -1 ? "1 day late" : `${-n} days late`;
  if (n === 0) return "Due today";
  return n === 1 ? "1 day left" : `${n} days left`;
}

export interface DeadlineOffer {
  roleId: string;
  company: string;
  answerBy: string | null;
}
export interface InterviewAhead {
  roleId: string;
  company: string;
  name: string;
  date: string;
}

const MIN_DAYS = 14;
const MAX_DAYS = 28;

/** The days the Deadlines card draws: from today to just past the last date that matters, four weeks at most. */
export function deadlineDays(today: string, dates: readonly string[]): string[] {
  const last = Math.max(0, ...dates.map((d) => daysBetween(today, d)));
  const count = Math.min(MAX_DAYS, Math.max(MIN_DAYS, last + 3));
  return Array.from({ length: count }, (_, i) => addDays(today, i));
}

/** The first offer due before another job's last booked interview, with a date worth asking for. */
export function deadlineClash(offers: readonly DeadlineOffer[], interviews: readonly InterviewAhead[], today: string) {
  const due = offers.filter((o): o is DeadlineOffer & { answerBy: string } => o.answerBy !== null && o.answerBy >= today).sort((a, b) => a.answerBy.localeCompare(b.answerBy));
  for (const offer of due) {
    const later = interviews.filter((i) => i.roleId !== offer.roleId && i.date >= offer.answerBy).sort((a, b) => a.date.localeCompare(b.date));
    const interview = later[0];
    if (interview) return { offer, interview, days: daysBetween(offer.answerBy, interview.date), askFor: addDays(interview.date, 3) };
  }
  return null;
}

// ── Asking for time ─────────────────────────────────────────────────────────

/** A ready-made note asking for more time, for the user to edit and send. Written here, not by the AI. */
export function moreTimeNote(o: { company: string; role: string; answerBy: string | null; askFor: string | null; sender: string | null }): string {
  const by = o.answerBy ? `by ${formatDate(o.answerBy)}` : "soon";
  const until = o.askFor ? formatDate(o.askFor) : "[date]";
  return [
    "Hi [name],",
    `Thank you again for the offer for the ${o.role} role. I'm excited about ${o.company} and I want to give you a considered answer.`,
    `You asked me to answer ${by}. Would you be able to give me until ${until}? That lets me go through everything properly and come back to you with a clear decision.`,
    "If the date can't move, let me know and we can talk it through.",
    `Best,\n${o.sender ?? "[your name]"}`,
  ].join("\n\n");
}
