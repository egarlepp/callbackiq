import { randomUUID } from "node:crypto";
import { and, eq, inArray, isNotNull, ne } from "drizzle-orm";
import type { ClaudeClient } from "../ai/client";
import { matchQuestionsWithAi } from "../ai/question-match";
import type { AppDatabase, DbExecutor } from "../db/client";
import { companies, hiringSteps, interviewRounds, roleLikelyQuestions, roles, roundInterviewers } from "../db/schema";
import { formatDate } from "../jobs/calendar";
import { type LikelyChange, type LikelyEdit, likelyKey, type LikelyState, liveChanges, MAX_LIKELY, MAX_LIKELY_CHARS } from "../jobs/likely";
import { roundKind } from "../jobs/round-catalog";
import { CARD_SOURCE_LABELS, interviewPage, type InterviewPage, type QuestionCard } from "./interview-page";
import { readLikely, writeLikely } from "./likely-store";
import { loadAskings, roleKey, roundKinds } from "./patterns";
import { PERSON_DETAIL_LABELS } from "./person-details";
import { kindEdits, roundState } from "./round-requirements";
import { SIMILAR_THRESHOLD, textSimilarity } from "./similar";

/*
 * The user's own hand on an interview's likely questions, and what carries
 * over between interviews. Kept at three levels: this interview (always), the
 * person (their earlier questions come back as suggestions) and the
 * interviewer's role in a kind of round (only what the user saves for it, and
 * what people in that role really asked). Nothing carries over without the
 * user adding it, and a question naming a company stays with that company.
 */

export class LikelyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LikelyError";
  }
}

const GONE = "That question is no longer on this interview. Reload the page and try again.";
/** Suggestions from earlier interviews shown at once, and sent to the AI. */
export const MAX_EARLIER = 6;
const MAX_EVIDENCE = 30;

const cleanWording = (raw: string): string => {
  const text = raw.replace(/\s+/g, " ").trim();
  if (!text) throw new LikelyError("Write the question first.");
  if (text.length > MAX_LIKELY_CHARS) throw new LikelyError(`Keep the question under ${MAX_LIKELY_CHARS} characters.`);
  return text;
};

// ── This interview ──────────────────────────────────────────────────────────

const snapshot = (c: QuestionCard): LikelyEdit => ({
  id: c.ref,
  question: c.question,
  source: c.source,
  detail: c.detail,
  questionId: c.questionId,
  sheetText: c.sheetText,
  personIds: null,
  why: null,
  when: null,
  off: false,
  mine: false,
});

/** Changes one question on the page, starting from its earlier edit when it has one. */
function edit(p: InterviewPage, state: LikelyState, ref: string, change: (e: LikelyEdit) => LikelyEdit): LikelyState {
  const card = p.cards.find((c) => c.ref === ref);
  if (!card) throw new LikelyError(GONE);
  const at = state.edits.findIndex((e) => e.id === ref);
  const next = change(at === -1 ? snapshot(card) : (state.edits[at] as LikelyEdit));
  return { ...state, edits: at === -1 ? [...state.edits, next] : state.edits.map((e, i) => (i === at ? next : e)) };
}

function update(db: AppDatabase, roleId: string, roundId: string, change: (p: InterviewPage, tx: DbExecutor) => LikelyState): void {
  const p = interviewPage(db, roleId, roundId);
  db.transaction((tx) => writeLikely(tx, roundId, change(p, tx)));
}

/** Who asks it: one person on the interview, or null for any of them. */
export function setLikelyAsker(db: AppDatabase, roleId: string, roundId: string, ref: string, personId: string | null): void {
  update(db, roleId, roundId, (p) => {
    if (personId && !p.people.some((x) => x.id === personId)) throw new LikelyError("That person is not on this interview.");
    // The AI's reason was about the earlier match, so it goes.
    return edit(p, p.likely, ref, (e) => ({ ...e, personIds: personId ? [personId] : [], why: "", mine: true }));
  });
}

export function setLikelyWording(db: AppDatabase, roleId: string, roundId: string, ref: string, raw: string): void {
  const question = cleanWording(raw);
  update(db, roleId, roundId, (p, tx) => {
    const before = p.cards.find((c) => c.ref === ref)?.question;
    if (before === question) return p.likely;
    if (p.cards.some((c) => c.ref !== ref && likelyKey(c.question) === likelyKey(question))) throw new LikelyError("That question is already on this interview.");
    // Asked questions attached to this one by hand are kept by its wording.
    const matches = tx.select({ m: interviewRounds.questionMatches }).from(interviewRounds).where(eq(interviewRounds.id, roundId)).get()?.m;
    if (matches?.length && before) {
      tx.update(interviewRounds)
        .set({ questionMatches: matches.map((m) => (m.before !== null && likelyKey(m.before) === likelyKey(before) ? { ...m, before: question } : m)) })
        .where(eq(interviewRounds.id, roundId))
        .run();
    }
    // The old wording would otherwise come back as a suggestion.
    const skipped = before ? [...p.likely.skipped, before].slice(-200) : p.likely.skipped;
    return edit(p, { ...p.likely, skipped }, ref, (e) => ({ ...e, question, mine: true }));
  });
}

/** Takes a question off the interview. Returns its wording, for the undo line. */
export function takeOffLikely(db: AppDatabase, roleId: string, roundId: string, ref: string): string {
  let question = "";
  update(db, roleId, roundId, (p) =>
    edit(p, p.likely, ref, (e) => {
      question = e.question;
      return { ...e, off: true, wasMine: e.mine, mine: true };
    }),
  );
  return question;
}

export function putBackLikely(db: AppDatabase, roleId: string, roundId: string, ref: string): void {
  update(db, roleId, roundId, (p) => {
    if (!p.cardsOff.some((c) => c.ref === ref)) throw new LikelyError(GONE);
    return { ...p.likely, edits: p.likely.edits.map((e) => (e.id === ref ? { ...e, off: false, mine: e.wasMine ?? false, wasMine: undefined } : e)) };
  });
}

/** Drops the user's changes to a question, so the AI may match it again. An added question keeps its words. */
export function unlockLikely(db: AppDatabase, roleId: string, roundId: string, ref: string): void {
  update(db, roleId, roundId, (p) => ({
    ...p.likely,
    edits: ref.startsWith("a:") ? p.likely.edits.map((e) => (e.id === ref ? { ...e, mine: false } : e)) : p.likely.edits.filter((e) => e.id !== ref || e.off),
  }));
}

function added(p: InterviewPage, state: LikelyState, q: Pick<LikelyEdit, "question" | "source"> & Partial<LikelyEdit>): LikelyState {
  const key = likelyKey(q.question);
  const live = state.edits.filter((e) => e.id.startsWith("a:") && !e.off);
  if (p.cards.some((c) => likelyKey(c.question) === key) || live.some((e) => likelyKey(e.question) === key)) throw new LikelyError("That question is already on this interview.");
  const onPage = p.cards.length + live.filter((e) => !p.cards.some((c) => c.ref === e.id)).length;
  if (onPage >= MAX_LIKELY) throw new LikelyError(`An interview holds up to ${MAX_LIKELY} likely questions. Take one off first.`);
  return {
    ...state,
    edits: [...state.edits, { id: `a:${randomUUID()}`, detail: null, questionId: null, sheetText: null, personIds: [], why: null, when: null, off: false, mine: false, ...q }],
  };
}

/** Adds the user's own question. `who`: a person's id, null for any of them, or "ai" to have the next match pick. */
export function addLikely(db: AppDatabase, roleId: string, roundId: string, raw: string, who: string | null): void {
  const question = cleanWording(raw);
  update(db, roleId, roundId, (p) => {
    const pick = who === "ai";
    if (who && !pick && !p.people.some((x) => x.id === who)) throw new LikelyError("That person is not on this interview.");
    return added(p, p.likely, { question, source: "yours", personIds: who && !pick ? [who] : [], mine: !pick });
  });
}

// ── What earlier interviews suggest ─────────────────────────────────────────

export interface EarlierSuggestion {
  /** Its wording as compared: names it for adding or skipping. */
  key: string;
  question: string;
  questionId: string | null;
  personIds: string[];
  /** "asked": really asked before. "person": on an earlier interview with them. "role": saved for their role. */
  basis: "asked" | "person" | "role";
  /** Where it comes from, for the page. */
  from: string;
  /** The same for the AI: no person's or company's name. */
  evidence: string;
  savedId: string | null;
}

/** Whether a question names this company, by its full name or a distinctive first word. */
export function namesCompany(text: string, company: string | null | undefined): boolean {
  const name = likelyKey(company ?? "");
  if (!name) return false;
  const hay = ` ${likelyKey(text)} `;
  const first = name.split(" ")[0] ?? "";
  return hay.includes(` ${name} `) || (first.length >= 5 && hay.includes(` ${first} `));
}

/** The kind of round an interview is, for matching it with others like it. */
export function likelyRoundKind(db: DbExecutor, round: { id: string; name: string }): { key: string; label: string } {
  return roundKinds(db)(round.id) ?? { key: `own:${round.name.trim().toLowerCase()}`, label: round.name.trim() };
}

/** Everything earlier interviews hold for these people and roles, strongest first: really asked, then what the user kept. */
function earlierQuestions(db: AppDatabase, p: InterviewPage): EarlierSuggestion[] {
  if (!p.people.length) return [];
  const kind = likelyRoundKind(db, p.round);
  const names = new Map(db.select({ id: companies.id, name: companies.name }).from(companies).all().map((c) => [c.id, c.name]));
  const carries = (text: string, companyId: string | null) => !companyId || companyId === p.job.companyId || !namesCompany(text, names.get(companyId));
  const byId = new Map(p.people.map((x) => [x.id, x]));
  const rolesHere = new Map<string, { label: string; ids: string[] }>();
  for (const x of p.people) {
    const k = roleKey(x.role);
    if (k) rolesHere.set(k, { label: x.role?.trim() ?? k, ids: [...(rolesHere.get(k)?.ids ?? []), x.id] });
  }

  const out: EarlierSuggestion[] = [];
  const push = (s: Omit<EarlierSuggestion, "key">) => {
    const key = likelyKey(s.question);
    if (key && !out.some((o) => o.key === key)) out.push({ key, ...s });
  };

  const rounds = new Map(db.select({ id: interviewRounds.id, name: interviewRounds.name, date: interviewRounds.date }).from(interviewRounds).all().map((r) => [r.id, r]));
  const askings = loadAskings(db).filter((a) => a.roundId !== p.round.id && carries(a.question.text, a.companyId));
  for (const a of askings) {
    const person = a.interviewerId ? byId.get(a.interviewerId) : undefined;
    if (!person) continue;
    const at = a.roundId ? rounds.get(a.roundId) : undefined;
    push({
      question: a.question.text,
      questionId: a.questionId,
      personIds: [person.id],
      basis: "asked",
      from: `${person.name} asked you this${at ? ` in ${at.name}, ${formatDate(at.date)}` : " before"}`,
      evidence: `really asked before by P${p.people.indexOf(person) + 1}`,
      savedId: null,
    });
  }
  const times = new Map<string, number>();
  const sameRole = askings.filter((a) => a.role && rolesHere.has(a.role.key) && a.round?.key === kind.key && !(a.interviewerId && byId.has(a.interviewerId)));
  for (const a of sameRole) times.set(a.questionId, (times.get(a.questionId) ?? 0) + 1);
  for (const a of [...sameRole].sort((x, y) => (times.get(y.questionId) ?? 0) - (times.get(x.questionId) ?? 0))) {
    const role = a.role ? rolesHere.get(a.role.key) : undefined;
    if (!role) continue;
    const n = times.get(a.questionId) ?? 1;
    push({
      question: a.question.text,
      questionId: a.questionId,
      personIds: role.ids,
      basis: "asked",
      from: `Really asked by a ${role.label} in the same kind of round (${kind.label})${n > 1 ? `, ${n} times` : ""}`,
      evidence: `really asked by another ${role.label} in the same kind of round${n > 1 ? `, ${n} times` : ""}`,
      savedId: null,
    });
  }

  for (const s of db
    .select()
    .from(roleLikelyQuestions)
    .where(and(inArray(roleLikelyQuestions.roleKey, [...rolesHere.keys()]), eq(roleLikelyQuestions.roundKey, kind.key)))
    .all()) {
    if (s.companyId && s.companyId !== p.job.companyId) continue;
    const role = rolesHere.get(s.roleKey);
    if (!role) continue;
    push({ question: s.question, questionId: s.questionId, personIds: role.ids, basis: "role", from: `You saved this for ${s.roleLabel}, ${s.roundLabel}`, evidence: `saved by the candidate for ${role.label}`, savedId: s.id });
  }

  const met = db
    .select({ personId: roundInterviewers.interviewerId, round: { id: interviewRounds.id, name: interviewRounds.name, date: interviewRounds.date }, likely: interviewRounds.likely, companyId: roles.companyId })
    .from(roundInterviewers)
    .innerJoin(interviewRounds, eq(roundInterviewers.roundId, interviewRounds.id))
    .innerJoin(roles, eq(interviewRounds.roleId, roles.id))
    .where(and(inArray(roundInterviewers.interviewerId, [...byId.keys()]), ne(interviewRounds.id, p.round.id), isNotNull(interviewRounds.likely)))
    .all()
    .sort((a, b) => b.round.date.localeCompare(a.round.date));
  for (const m of met) {
    const person = byId.get(m.personId);
    if (!person) continue;
    const alone = db.select({ id: roundInterviewers.interviewerId }).from(roundInterviewers).where(eq(roundInterviewers.roundId, m.round.id)).all().length === 1;
    for (const e of m.likely?.edits ?? []) {
      if (e.off || !(e.personIds?.includes(person.id) || (alone && !e.personIds?.length)) || !carries(e.question, m.companyId)) continue;
      push({
        question: e.question,
        questionId: e.questionId,
        personIds: [person.id],
        basis: "person",
        from: `On your list for ${person.name} in ${m.round.name}, ${formatDate(m.round.date)}`,
        evidence: `on the candidate's earlier list for P${p.people.indexOf(person) + 1}`,
        savedId: null,
      });
    }
  }
  // One person or the whole panel in that role: "anyone" reads better than naming everybody.
  return out.map((s) => (p.people.length > 1 && s.personIds.length === p.people.length ? { ...s, personIds: [] } : s));
}

const alike = (a: string, b: string) => likelyKey(a) === likelyKey(b) || textSimilarity(a, b) >= SIMILAR_THRESHOLD;

/** Questions from earlier interviews that this one does not have yet, for the user to add or skip. */
export function earlierSuggestions(db: AppDatabase, p: InterviewPage): EarlierSuggestion[] {
  if (p.isPast) return [];
  const have = [...p.cards.map((c) => c.question), ...p.cardsOff.map((c) => c.question), ...p.likely.skipped, ...p.likely.changes.filter((c) => c.kind === "add").map((c) => c.question)];
  const out: EarlierSuggestion[] = [];
  for (const s of earlierQuestions(db, p)) {
    if (out.length >= MAX_EARLIER) break;
    if ([...have, ...out.map((o) => o.question)].some((h) => alike(h, s.question))) continue;
    out.push(s);
  }
  return out;
}

export function addEarlier(db: AppDatabase, roleId: string, roundId: string, key: string): void {
  const p = interviewPage(db, roleId, roundId);
  const s = earlierSuggestions(db, p).find((x) => x.key === key);
  if (!s) throw new LikelyError(GONE);
  writeLikely(db, roundId, added(p, p.likely, { question: s.question, source: s.basis === "asked" ? "asked_before" : "earlier", questionId: s.questionId, personIds: s.personIds, why: s.from }));
}

export function skipEarlier(db: AppDatabase, roleId: string, roundId: string, key: string): void {
  const p = interviewPage(db, roleId, roundId);
  const s = earlierSuggestions(db, p).find((x) => x.key === key);
  if (s) writeLikely(db, roundId, { ...p.likely, skipped: [...p.likely.skipped, s.question].slice(-200) });
}

// ── The role ────────────────────────────────────────────────────────────────

/** The interviewer roles a question on the page can be saved for. */
export function rolesFor(p: InterviewPage, card: Pick<QuestionCard, "personIds">): { key: string; label: string }[] {
  const askers = p.people.length === 1 ? p.people : p.people.filter((x) => card.personIds.includes(x.id));
  const out = new Map<string, string>();
  for (const x of askers) {
    const key = roleKey(x.role);
    if (key && x.role) out.set(key, x.role.trim());
  }
  return [...out].map(([key, label]) => ({ key, label }));
}

/** Keeps a question for its asker's role in this kind of round, or stops keeping it. Returns the roles it was for. */
export function saveLikelyForRole(db: AppDatabase, roleId: string, roundId: string, ref: string, on: boolean): string[] {
  const p = interviewPage(db, roleId, roundId);
  const card = p.cards.find((c) => c.ref === ref);
  if (!card) throw new LikelyError(GONE);
  const forRoles = rolesFor(p, card);
  if (!forRoles.length) throw new LikelyError("Pick who asks it first, and give that person a role on the company page.");
  const kind = likelyRoundKind(db, p.round);
  const questionKey = likelyKey(card.question);
  db.transaction((tx) => {
    for (const r of forRoles) {
      if (!on) {
        tx.delete(roleLikelyQuestions).where(and(eq(roleLikelyQuestions.roleKey, r.key), eq(roleLikelyQuestions.roundKey, kind.key), eq(roleLikelyQuestions.questionKey, questionKey))).run();
        continue;
      }
      tx.insert(roleLikelyQuestions)
        .values({
          roleKey: r.key,
          roleLabel: r.label,
          roundKey: kind.key,
          roundLabel: kind.label,
          question: card.question,
          questionKey,
          questionId: card.questionId,
          companyId: namesCompany(card.question, p.job.company) ? p.job.companyId : null,
        })
        .onConflictDoNothing()
        .run();
    }
  });
  return forRoles.map((r) => r.label);
}

/** Stops suggesting a question saved for a role, everywhere. */
export function forgetRoleQuestion(db: AppDatabase, id: string): void {
  db.delete(roleLikelyQuestions).where(eq(roleLikelyQuestions.id, id)).run();
}

/** The questions on the page already saved for every role that would ask them, by ref. */
export function savedForRole(db: AppDatabase, p: InterviewPage): Set<string> {
  const kind = likelyRoundKind(db, p.round);
  const saved = new Set(db.select({ r: roleLikelyQuestions.roleKey, q: roleLikelyQuestions.questionKey }).from(roleLikelyQuestions).where(eq(roleLikelyQuestions.roundKey, kind.key)).all().map((s) => `${s.r}|${s.q}`));
  return new Set(
    p.cards.flatMap((c) => {
      const forRoles = rolesFor(p, c);
      return forRoles.length && forRoles.every((r) => saved.has(`${r.key}|${likelyKey(c.question)}`)) ? [c.ref] : [];
    }),
  );
}

// ── The AI's match ──────────────────────────────────────────────────────────

/** What the round's own requirements say, for the match: what it tests, its agenda, how it is judged and questions to expect. */
function requirementLines(db: AppDatabase, roundId: string): { kindLabel: string | null; lines: string[] } {
  const step = db.select({ kind: hiringSteps.kind, requirements: hiringSteps.requirements }).from(hiringSteps).where(eq(hiringSteps.interviewRoundId, roundId)).get();
  if (!step) return { kindLabel: null, lines: [] };
  const kind = roundKind(step.kind);
  const s = roundState(kind, step.requirements, kindEdits(db));
  return {
    kindLabel: kind?.label ?? null,
    lines: [
      ...(s.tests ? [`What it tests: ${s.tests}`] : []),
      ...s.agenda.map((a) => `Agenda: ${a.name}${a.minutes ? ` (${a.minutes} min)` : ""}${a.note ? `, ${a.note}` : ""}`),
      ...s.playbook.judged.map((l) => `Judged on: ${l}`),
      ...s.questions.map((q) => `A question to expect: ${q.text}`),
    ],
  };
}

/**
 * Has the AI match the likely questions to the people on the interview.
 * Reasons and what it made of each person are kept right away; changes to the
 * list wait for the user. Returns how many changes it suggests.
 */
export async function matchLikely(db: AppDatabase, client: ClaudeClient, roleId: string, roundId: string, now: Date = new Date()): Promise<number> {
  const p = interviewPage(db, roleId, roundId);
  const { kindLabel, lines } = requirementLines(db, roundId);
  const others = db.select({ id: companies.id, name: companies.name }).from(companies).all().filter((c) => c.id !== p.job.companyId);
  const result = await matchQuestionsWithAi(
    client,
    {
      jobTitle: p.job.title,
      company: p.job.company,
      jobDescription: p.job.jobDescription?.text ?? null,
      roundName: p.round.name,
      kindLabel: kindLabel ?? likelyRoundKind(db, p.round).label,
      plan: p.runOfShow,
      requirements: lines,
      people: p.people.map((x) => ({
        id: x.id,
        name: x.name,
        role: x.role,
        title: x.title,
        profile: x.profile,
        // Personal details (family, plans, hobbies) say nothing about what someone asks, so they stay on this computer.
        shared: (p.shared[x.id] ?? []).filter((d) => d.kind !== "personal").map((d) => `${PERSON_DETAIL_LABELS[d.kind]}: ${d.detail}`),
      })),
      questions: p.cards.map((c) => ({
        ref: c.ref,
        question: c.question,
        sourceLabel: CARD_SOURCE_LABELS[c.source],
        personIds: c.personIds,
        locked: c.mine,
        unassigned: c.source === "yours" && !c.mine,
      })),
      evidence: earlierQuestions(db, p)
        .slice(0, MAX_EVIDENCE)
        .map((s) => ({ question: s.question, from: s.evidence })),
      unwanted: [...p.cardsOff.map((c) => c.question), ...p.likely.skipped],
    },
    (text) => others.some((c) => namesCompany(text, c.name)),
  );
  // Read again: the user may have edited the questions while the model worked. liveChanges() drops what no longer fits.
  writeLikely(db, roundId, { ...readLikely(db, roundId), changes: result.changes, notes: result.notes, people: result.people, matchedAt: now.toISOString() });
  return result.changes.length;
}

export function waitingChanges(p: InterviewPage): LikelyChange[] {
  return liveChanges(p.likely, p.cards, p.people);
}

/** Accepts some of the AI's suggestions, or all with null. Returns how many changed the list. */
export function acceptChanges(db: AppDatabase, roleId: string, roundId: string, ids: readonly string[] | null): number {
  const p = interviewPage(db, roleId, roundId);
  const picked = waitingChanges(p).filter((c) => !ids || ids.includes(c.id));
  let state = p.likely;
  let n = 0;
  db.transaction((tx) => {
    for (const c of picked) {
      if (c.kind === "add") state = added(p, state, { question: c.question, source: "ai", personIds: c.personIds, why: c.why, when: c.when });
      else if (c.kind === "move") state = edit(p, state, c.ref ?? "", (e) => ({ ...e, personIds: c.personIds, why: c.why, when: c.when }));
      else state = edit(p, state, c.ref ?? "", (e) => ({ ...e, off: true, wasMine: false }));
      n += 1;
    }
    writeLikely(tx, roundId, { ...state, changes: ids ? state.changes.filter((c) => !ids.includes(c.id)) : [] });
  });
  return n;
}

/** Skips some of the AI's suggestions, or all with null. A skipped new question is not suggested again. */
export function skipChanges(db: AppDatabase, roleId: string, roundId: string, ids: readonly string[] | null): void {
  const p = interviewPage(db, roleId, roundId);
  const gone = p.likely.changes.filter((c) => !ids || ids.includes(c.id));
  writeLikely(db, roundId, {
    ...p.likely,
    changes: p.likely.changes.filter((c) => !gone.includes(c)),
    skipped: [...p.likely.skipped, ...gone.filter((c) => c.kind === "add").map((c) => c.question)].slice(-200),
  });
}
