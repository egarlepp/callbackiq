import { eq } from "drizzle-orm";
import { DEFAULT_GAP, enforceStoredAnswer } from "../ai/suggest-answer";
import type { AppDatabase } from "../db/client";
import { answerLibrary, facts, type CitedSentence } from "../db/schema";
import { FROM_YOUR_ANSWER_GAP } from "./answer-cleanup";
import { findSimilar } from "./dedup";
import { LibraryError, verifiedFactIds } from "./library";
import { addFact, listFacts, verifyFacts } from "./profile";

/*
 * What is missing from a best answer, one plain ask per sentence, and the
 * ways to settle each: confirm the sentence as it is (or corrected), use a fact
 * already on the profile, type other proof, or drop the sentence. No AI: the asks are the gap notes saved with
 * the answer, and the matching facts are found on this computer.
 */

export interface GapFact {
  id: string;
  text: string;
  verified: boolean;
}

export interface AnswerGap {
  /** Which sentence, and its number among the gaps. */
  index: number;
  n: number;
  sentence: string;
  /** What to supply, in plain words. */
  ask: string;
  /** Facts on the profile that may already back it, closest first. */
  suggestions: GapFact[];
}

const SUGGESTION_THRESHOLD = 0.3;
const MAX_SUGGESTIONS = 2;
/** What a cleaned-up answer leaves where a figure is missing. */
const BLANK = "___";

function askFor(s: CitedSentence): string {
  if (s.gap === FROM_YOUR_ANSWER_GAP) return "Confirm this is true. It comes from your own answer";
  if (s.gap && s.gap !== DEFAULT_GAP) return s.gap.charAt(0).toUpperCase() + s.gap.slice(1);
  if (s.factIds.length) return "The fact behind this was deleted or is no longer verified. Say what is true now";
  return "Say what backs this up";
}

export function listGaps(db: AppDatabase, answer: readonly CitedSentence[]): AnswerGap[] {
  const verified = verifiedFactIds(db);
  const open = answer.flatMap((s, index) => (s.gap || s.factIds.some((id) => !verified.has(id)) ? [{ s, index }] : []));
  if (!open.length) return [];
  // An unverified fact flagged as similar to another waits for that decision on the Profile.
  const usable = listFacts(db).filter((f) => f.verified || !f.similarToId);
  const byId = new Map(usable.map((f) => [f.id, f]));
  return open.map(({ s, index }, i) => {
    const cited = s.factIds.filter((id) => !verified.has(id) && byId.has(id));
    const own = new Set(s.factIds);
    const close = findSimilar(
      s.text,
      usable.filter((f) => !own.has(f.id)).map((f) => ({ id: f.id, text: f.text })),
      { threshold: SUGGESTION_THRESHOLD, limit: MAX_SUGGESTIONS },
    ).map((m) => m.id);
    return {
      index,
      n: i + 1,
      sentence: s.text,
      ask: askFor(s),
      suggestions: [...cited, ...close].slice(0, MAX_SUGGESTIONS).flatMap((id) => {
        const f = byId.get(id);
        return f ? [{ id: f.id, text: f.text, verified: f.verified }] : [];
      }),
    };
  });
}

/** Which sentence a fix is for; its text is checked, so a fix never lands on a sentence that moved. */
export interface GapTarget {
  entryId: string;
  index: number;
  sentence: string;
}

/**
 * Changes one sentence and checks the whole answer again. Other sentences'
 * needs-a-re-check flag stays: only this one was looked at.
 */
function changeSentence(db: AppDatabase, target: GapTarget, change: (s: CitedSentence) => CitedSentence | null): number {
  const entry = db.select().from(answerLibrary).where(eq(answerLibrary.id, target.entryId)).get();
  if (!entry) throw new LibraryError("ENTRY_NOT_FOUND");
  const current = entry.answer[target.index];
  if (!current || current.text !== target.sentence) throw new LibraryError("ANSWER_CHANGED");
  const next = change(current);
  const answer = entry.answer.flatMap((s, i) => (i === target.index ? (next ? [next] : []) : [s]));
  const checked = enforceStoredAnswer(answer, verifiedFactIds(db), entry.methodology);
  if (!checked.sentences.length) throw new LibraryError("EMPTY_ANSWER");
  const verified = entry.status === "verified" && checked.gaps === 0;
  db.update(answerLibrary)
    .set({ answer: checked.sentences, status: verified ? "verified" : "draft", verifiedAt: verified ? entry.verifiedAt : null })
    .where(eq(answerLibrary.id, entry.id))
    .run();
  return checked.gaps;
}

/** Cites a fact for the sentence, with its reworded text when the user corrected it or filled in a blank. */
function cite(db: AppDatabase, target: GapTarget, factId: string, reworded: string | null): number {
  const verified = verifiedFactIds(db);
  return changeSentence(db, target, (s) => {
    const text = reworded?.trim() || s.text;
    if (text.includes(BLANK)) throw new LibraryError("BLANK_LEFT");
    return { ...s, text, factIds: [...new Set([...s.factIds.filter((id) => verified.has(id)), factId])], gap: null, framing: false };
  });
}

/**
 * The user says the sentence is true: it becomes a verified fact on their
 * profile, word for word, and is its own proof. `text` is the sentence as they
 * left it, so a correction changes the answer and the fact together. A verified
 * fact with the same words is cited instead of saved twice. Returns the gaps left.
 */
export function confirmSentence(db: AppDatabase, target: GapTarget, text: string): number {
  const said = text.replace(/\s+/g, " ").trim();
  return db.transaction(() => {
    const same = listFacts(db, { verified: true }).find((f) => f.text.toLowerCase() === said.toLowerCase());
    return cite(db, target, same?.id ?? addFact(db, ownFact(said)), said);
  });
}

/** Saves other proof the user typed as a verified fact on their profile and cites it. Returns the gaps left. */
export function fillGapWithNewFact(db: AppDatabase, target: GapTarget, factText: string, reworded: string | null = null): number {
  return db.transaction(() => cite(db, target, addFact(db, ownFact(factText)), reworded));
}

/** Cites a fact already on the profile, verifying it first: pressing the button says it is true. Returns the gaps left. */
export function fillGapWithFact(db: AppDatabase, target: GapTarget, factId: string, reworded: string | null = null): number {
  return db.transaction(() => {
    const fact = db.select({ verified: facts.verified }).from(facts).where(eq(facts.id, factId)).get();
    if (!fact || (!fact.verified && verifyFacts(db, [factId]) === 0)) throw new LibraryError("FACT_NOT_FOUND");
    return cite(db, target, factId, reworded);
  });
}

export function dropSentence(db: AppDatabase, target: GapTarget): number {
  return changeSentence(db, target, () => null);
}

/** A fact typed beside an answer. Its kind can be changed on the Profile. */
export function ownFact(text: string): { type: "metric" | "other"; text: string } {
  return { type: /\d/.test(text) ? "metric" : "other", text };
}
