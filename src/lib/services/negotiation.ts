import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { ClaudeClient } from "../ai/client";
import { recruiterReply, writeNegotiationDebrief, type NegotiationBrief, type NegotiationDebrief } from "../ai/negotiation";
import type { AppDatabase } from "../db/client";
import { companies, negotiationPractices, offers, roles } from "../db/schema";
import { CALL_KINDS, CHECK_RESULTS, checksFor, MANNERS, MAX_REPLIES, openingLine, scriptedLine, SHARED_TERMS, type CallKind, type CheckOutcome, type Manner, type PracticeTurn, type SharedTerms } from "../jobs/negotiation";
import { agreedTerms, formatTermValue, offeredValue, TERMS } from "../jobs/offer";
import { getOffer, OfferError, type OfferView } from "./offers";

/*
 * Practicing a pay conversation out loud. On your own, the recruiter's lines
 * are ready-made and nothing is sent anywhere. With the AI, each practice has
 * its own agreement: `shared` is a copy of just what the user ticked, `sentTo`
 * is who they agreed to send it to, and the AI is given nothing else. Their
 * lowest number is compared with what they said here, never by the AI.
 *
 * Practices hold spoken pay figures, so Search everywhere leaves them out.
 */

const MESSAGES = {
  PRACTICE_NOT_FOUND: "That practice no longer exists.",
  PRACTICE_ENDED: "That call has ended. Start a new one.",
  NOT_YOUR_TURN: "The recruiter hasn't answered yet.",
  EMPTY_REPLY: "There is no answer to send. Record one, or type it.",
  NOTHING_SAID: "Reply to the recruiter at least once first.",
  NO_CONSENT: "Tick the box to agree before starting with the AI.",
  AI_CHANGED: "The AI picked in Settings is not the one you agreed to for this practice. Pick it again there, or start a new practice.",
  AI_NOT_READY: "No AI service is connected for this. Add one in Settings, AI models, or practice on your own.",
  NO_LINE: "The AI's answer couldn't be used. Ask again.",
  AUDIO: "That recording couldn't be turned into text. Try again, or type your answer.",
  NO_SPEECH_MODEL: "No speech model is set up on this computer. Type your answer, or set one up in Settings, Speech.",
} as const;

export class NegotiationError extends Error {
  constructor(readonly code: keyof typeof MESSAGES) {
    super(MESSAGES[code]);
    this.name = "NegotiationError";
  }
}

/** Names the debrief's background run. */
export const debriefRunKey = (practiceId: string) => `negotiation-debrief:${practiceId}`;

export const MAX_REPLY_CHARS = 4_000;

type PracticeRow = typeof negotiationPractices.$inferSelect;

export interface PracticeView {
  id: string;
  roleId: string;
  role: string;
  company: string | null;
  kind: CallKind;
  manner: Manner;
  shared: SharedTerms | null;
  sentTo: string | null;
  turns: PracticeTurn[];
  over: boolean;
  ended: boolean;
  checks: CheckOutcome[];
  debrief: NegotiationDebrief | null;
  lineKept: boolean;
  createdAt: Date;
}

const replies = (turns: readonly PracticeTurn[]) => turns.filter((t) => t.who === "you").length;
const waiting = (turns: readonly PracticeTurn[]) => turns.at(-1)?.who === "you";

function rowOf(db: AppDatabase, id: string): PracticeRow {
  const row = db.select().from(negotiationPractices).where(eq(negotiationPractices.id, id)).get();
  if (!row) throw new NegotiationError("PRACTICE_NOT_FOUND");
  return row;
}

export function getPractice(db: AppDatabase, id: string): PracticeView | null {
  const row = db
    .select({ p: negotiationPractices, roleId: roles.id, role: roles.title, company: companies.name })
    .from(negotiationPractices)
    .innerJoin(offers, eq(negotiationPractices.offerId, offers.id))
    .innerJoin(roles, eq(offers.roleId, roles.id))
    .leftJoin(companies, eq(roles.companyId, companies.id))
    .where(eq(negotiationPractices.id, id))
    .get();
  if (!row) return null;
  const { p, ...job } = row;
  return { ...job, id: p.id, kind: p.kind, manner: p.manner, shared: p.shared, sentTo: p.sentTo, turns: p.turns, over: p.over, ended: p.endedAt !== null, checks: p.checks, debrief: p.debrief, lineKept: p.lineKept, createdAt: p.createdAt };
}

// ── Setting up ──────────────────────────────────────────────────────────────

/** What each tick would send, in words: the offer as it stands now, and the asks still open. */
export function shareable(offer: OfferView): { terms: NonNullable<SharedTerms["terms"]>; asks: NonNullable<SharedTerms["asks"]> } {
  const now = agreedTerms(offer, offer.asks);
  return {
    terms: SHARED_TERMS.flatMap((term) => {
      const value = offeredValue(now, term);
      return value === null ? [] : [{ label: TERMS[term].label, value: formatTermValue(term, value, offer.currency) }];
    }),
    asks: offer.asks.filter((a) => a.status === "to_ask" || a.status === "asked").map((a) => ({ label: a.label, value: formatTermValue(a.term, a.value, offer.currency), reason: a.reason })),
  };
}

export const practiceInputSchema = z.object({
  kind: z.enum(CALL_KINDS),
  manner: z.enum(MANNERS),
  /** Null to practice on your own. */
  ai: z.object({ consent: z.boolean(), sentTo: z.string().min(1), terms: z.boolean(), asks: z.boolean(), rival: z.boolean() }).nullable(),
});
export type PracticeInput = z.input<typeof practiceInputSchema>;

/** Starts a call. The recruiter's first line is ready-made either way, so nothing is sent before the user speaks. */
export function startPractice(db: AppDatabase, roleId: string, input: PracticeInput): string {
  const { kind, manner, ai } = practiceInputSchema.parse(input);
  if (ai && !ai.consent) throw new NegotiationError("NO_CONSENT");
  const offer = getOffer(db, roleId);
  if (!offer) throw new OfferError("OFFER_NOT_FOUND");
  const all = shareable(offer);
  const turns: PracticeTurn[] = [{ who: "recruiter", text: openingLine(kind, manner), seconds: null }];
  return db
    .insert(negotiationPractices)
    .values({
      offerId: offer.id,
      kind,
      manner,
      turns,
      shared: ai ? { terms: ai.terms ? all.terms : null, asks: ai.asks ? all.asks : null, rival: ai.rival } : null,
      sentTo: ai?.sentTo ?? null,
    })
    .returning({ id: negotiationPractices.id })
    .get().id;
}

// ── The call ────────────────────────────────────────────────────────────────

/** Refuses a call that is over, before a recording is turned into text for it. */
export function requireYourTurn(db: AppDatabase, id: string): PracticeRow {
  const row = rowOf(db, id);
  if (row.endedAt || row.over) throw new NegotiationError("PRACTICE_ENDED");
  if (waiting(row.turns)) throw new NegotiationError("NOT_YOUR_TURN");
  return row;
}

/** Saves what the user said. On their own, the recruiter's next ready-made line follows at once. */
export function addReply(db: AppDatabase, id: string, text: string, seconds: number | null): void {
  const row = requireYourTurn(db, id);
  const said = text.trim().slice(0, MAX_REPLY_CHARS);
  if (!said) throw new NegotiationError("EMPTY_REPLY");
  const turns: PracticeTurn[] = [...row.turns, { who: "you", text: said, seconds: seconds !== null && Number.isFinite(seconds) && seconds > 0 ? Math.min(Math.round(seconds), 3_600) : null }];
  const n = replies(turns);
  if (row.shared === null) turns.push({ who: "recruiter", text: scriptedLine(row.kind, n), seconds: null });
  db.update(negotiationPractices)
    .set({ turns, over: row.shared === null && n >= MAX_REPLIES })
    .where(eq(negotiationPractices.id, id))
    .run();
}

/** Everything the AI is given about a practice: the job's name, what was ticked, and the call so far. */
function briefFor(db: AppDatabase, id: string, sendingTo: string): NegotiationBrief {
  const p = getPractice(db, id);
  if (!p) throw new NegotiationError("PRACTICE_NOT_FOUND");
  if (!p.shared) throw new NegotiationError("NO_CONSENT");
  if (p.sentTo !== sendingTo) throw new NegotiationError("AI_CHANGED");
  return { role: p.role, company: p.company, kind: p.kind, manner: p.manner, shared: p.shared, turns: p.turns };
}

/** Has the AI answer the user's last reply. Safe to run again after a failure. */
export async function answerAsRecruiter(db: AppDatabase, client: ClaudeClient, id: string, sendingTo: string): Promise<void> {
  const before = rowOf(db, id);
  if (before.endedAt || !waiting(before.turns)) return;
  const reply = await recruiterReply(client, briefFor(db, id, sendingTo), MAX_REPLIES - replies(before.turns));
  if (!reply) throw new NegotiationError("NO_LINE");
  // The user may have ended the call, or asked twice, while the AI was thinking.
  const now = rowOf(db, id);
  if (now.endedAt || !waiting(now.turns) || now.turns.length !== before.turns.length) return;
  db.update(negotiationPractices)
    .set({ turns: [...now.turns, { who: "recruiter", text: reply.line, seconds: null }], over: reply.done })
    .where(eq(negotiationPractices.id, id))
    .run();
}

/** Ends the call. One where the user never spoke is thrown away; returns whether it was kept. */
export function endPractice(db: AppDatabase, id: string, now: Date = new Date()): boolean {
  const row = rowOf(db, id);
  if (!replies(row.turns)) {
    db.delete(negotiationPractices).where(eq(negotiationPractices.id, id)).run();
    return false;
  }
  if (!row.endedAt) db.update(negotiationPractices).set({ endedAt: now }).where(eq(negotiationPractices.id, id)).run();
  return true;
}

// ── How it went ─────────────────────────────────────────────────────────────

export async function debriefPractice(db: AppDatabase, client: ClaudeClient, id: string, sendingTo: string): Promise<void> {
  const brief = briefFor(db, id, sendingTo);
  if (!replies(brief.turns)) throw new NegotiationError("NOTHING_SAID");
  const { checks, debrief } = await writeNegotiationDebrief(client, brief);
  db.update(negotiationPractices).set({ checks, debrief }).where(eq(negotiationPractices.id, id)).run();
}

/** Saves the checklist the user ticked themselves after a practice on their own. */
export function saveOwnChecks(db: AppDatabase, id: string, results: Readonly<Record<string, unknown>>): void {
  const row = rowOf(db, id);
  if (row.shared !== null) return;
  const checks = checksFor(row.kind).flatMap((c): CheckOutcome[] => {
    const result = z.enum(CHECK_RESULTS).safeParse(results[c.key]);
    return result.success ? [{ key: c.key, result: result.data, note: null }] : [];
  });
  db.update(negotiationPractices).set({ checks }).where(eq(negotiationPractices.id, id)).run();
}

export function keepLine(db: AppDatabase, id: string, keep: boolean): void {
  if (!rowOf(db, id).debrief?.say) return;
  db.update(negotiationPractices).set({ lineKept: keep }).where(eq(negotiationPractices.id, id)).run();
}

export function deletePractice(db: AppDatabase, id: string): void {
  if (db.delete(negotiationPractices).where(eq(negotiationPractices.id, id)).run().changes === 0) throw new NegotiationError("PRACTICE_NOT_FOUND");
}

/** The lines the user kept from debriefs, for the real call. */
export function keptLines(db: AppDatabase, offerId: string): { practiceId: string; line: string }[] {
  return db
    .select({ practiceId: negotiationPractices.id, debrief: negotiationPractices.debrief })
    .from(negotiationPractices)
    .where(and(eq(negotiationPractices.offerId, offerId), eq(negotiationPractices.lineKept, true)))
    .orderBy(desc(negotiationPractices.createdAt))
    .all()
    .flatMap((p) => (p.debrief?.say ? [{ practiceId: p.practiceId, line: p.debrief.say }] : []));
}

export interface PracticeSummary {
  id: string;
  company: string;
  kind: CallKind;
  manner: Manner;
  withAi: boolean;
  ended: boolean;
  met: number;
  checked: number;
  createdAt: Date;
}

/** Practices about these jobs' offers, newest first. */
export function listPractices(db: AppDatabase, roleIds: readonly string[], limit = 20): PracticeSummary[] {
  if (!roleIds.length) return [];
  return db
    .select({ p: negotiationPractices, title: roles.title, company: companies.name })
    .from(negotiationPractices)
    .innerJoin(offers, eq(negotiationPractices.offerId, offers.id))
    .innerJoin(roles, eq(offers.roleId, roles.id))
    .leftJoin(companies, eq(roles.companyId, companies.id))
    .where(inArray(roles.id, [...roleIds]))
    .orderBy(desc(negotiationPractices.createdAt))
    .limit(limit)
    .all()
    .map(({ p, title, company }) => ({
      id: p.id,
      company: company ?? title,
      kind: p.kind,
      manner: p.manner,
      withAi: p.shared !== null,
      ended: p.endedAt !== null,
      met: p.checks.filter((c) => c.result === "yes").length,
      checked: p.checks.length,
      createdAt: p.createdAt,
    }));
}
