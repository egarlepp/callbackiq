/*
 * What sits on top of an interview's worked-out likely questions: the user's
 * edits, the AI changes they accepted, the AI's reasons, and suggestions still
 * waiting. The worked-out list (earlier interviews, cheat sheet, job
 * description) can change under it, so each edit keeps its own copy of the
 * question and is found again by the original wording.
 */

/** Where a likely question on the page comes from. */
export type LikelySource = "asked_before" | "job_description" | "cheat_sheet" | "knockout" | "ai" | "yours" | "earlier";

export interface LikelyEdit {
  /** likelyRef() of the original wording for a worked-out question, or "a:" and an id for an added one. */
  id: string;
  question: string;
  source: LikelySource;
  detail: string | null;
  questionId: string | null;
  sheetText: string | null;
  /** Who asks it, once changed; empty = any of them. Null keeps the worked-out match. */
  personIds: string[] | null;
  /** Null shows the AI's latest reason; an empty string shows none (it no longer fits the user's change). */
  why: string | null;
  when: string | null;
  /** Taken off this interview. */
  off: boolean;
  /** Set by the user: the AI never changes it. */
  mine: boolean;
  /** Whether it was the user's before they took it off, for putting it back. */
  wasMine?: boolean;
}

export interface LikelyChange {
  id: string;
  kind: "add" | "move" | "off";
  /** The question it changes; null for a new one. */
  ref: string | null;
  question: string;
  personIds: string[];
  why: string;
  when: string;
}

/** What the AI made of one person for this round, from what the app holds on them. */
export interface LikelyPersonNote {
  lens: string;
  cares: string[];
}

export interface LikelyState {
  edits: LikelyEdit[];
  /** AI suggestions waiting for a yes or no. */
  changes: LikelyChange[];
  /** The AI's reason and moment for questions it left as they are, by ref. */
  notes: Record<string, { why: string; when: string }>;
  people: Record<string, LikelyPersonNote>;
  /** Suggestions the user skipped, so they are not offered again on this interview. */
  skipped: string[];
  matchedAt: string | null;
}

/** Likely questions one interview can hold. */
export const MAX_LIKELY = 30;
export const MAX_LIKELY_CHARS = 400;

export const emptyLikely = (): LikelyState => ({ edits: [], changes: [], notes: {}, people: {}, skipped: [], matchedAt: null });

export const likelyKey = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N} ]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
export const likelyRef = (question: string) => `q:${likelyKey(question)}`;

/** The fields of a question on the page that an edit can change or fill. */
export interface LikelyCard {
  ref: string;
  key: string;
  question: string;
  source: LikelySource;
  detail: string | null;
  questionId: string | null;
  sheetText: string | null;
  personIds: string[];
  why: string | null;
  when: string | null;
  mine: boolean;
}

/**
 * The questions the page shows: the worked-out ones with the edits on top,
 * then the added ones. People no longer on the interview drop off a match.
 */
export function applyLikely(base: readonly LikelyCard[], state: LikelyState, people: readonly { id: string }[]): { cards: LikelyCard[]; off: LikelyCard[] } {
  const panel = new Set(people.map((p) => p.id));
  const onPanel = (ids: readonly string[]) => ids.filter((id) => panel.has(id));
  const edits = new Map(state.edits.map((e) => [e.id, e]));
  const added = state.edits.filter((e) => !e.off && e.id.startsWith("a:"));
  const addedText = new Set(added.map((e) => likelyKey(e.question)));
  const cards: LikelyCard[] = [];
  const off: LikelyCard[] = [];
  const show = (c: LikelyCard, e: LikelyEdit | undefined): LikelyCard => {
    const note = state.notes[c.ref];
    return {
      ...c,
      question: e?.question ?? c.question,
      personIds: onPanel(e?.personIds ?? c.personIds),
      why: (e?.why ?? note?.why) || null,
      when: (e?.when ?? note?.when) || null,
      mine: e?.mine ?? false,
    };
  };
  const fromEdit = (e: LikelyEdit): LikelyCard =>
    show({ ref: e.id, key: e.id, question: e.question, source: e.source, detail: e.detail, questionId: e.questionId, sheetText: e.sheetText, personIds: [], why: null, when: null, mine: e.mine }, e);

  const seen = new Set<string>();
  for (const c of base) {
    const e = edits.get(c.ref);
    seen.add(c.ref);
    if (!e && addedText.has(likelyKey(c.question))) continue;
    (e?.off ? off : cards).push(show(c, e));
  }
  for (const e of state.edits) {
    if (seen.has(e.id)) continue;
    // A worked-out question that is gone from its source stays only when the user made it theirs.
    if (e.off) {
      if (e.id.startsWith("a:")) off.push(fromEdit(e));
    } else if (e.id.startsWith("a:") || e.mine) cards.push(fromEdit(e));
  }
  return { cards, off };
}

/** The waiting suggestions that still make sense: the question is there, is not the user's own, and would change. */
export function liveChanges(state: LikelyState, cards: readonly LikelyCard[], people: readonly { id: string }[]): LikelyChange[] {
  const panel = new Set(people.map((p) => p.id));
  const byRef = new Map(cards.map((c) => [c.ref, c]));
  const texts = new Set(cards.map((c) => likelyKey(c.question)));
  return state.changes.flatMap((ch) => {
    const personIds = ch.personIds.filter((id) => panel.has(id));
    if (ch.kind === "add") return texts.has(likelyKey(ch.question)) ? [] : [{ ...ch, personIds }];
    const card = ch.ref ? byRef.get(ch.ref) : undefined;
    if (!card || card.mine) return [];
    if (ch.kind === "move" && sameIds(personIds, card.personIds)) return [];
    return [{ ...ch, personIds, question: card.question }];
  });
}

export const sameIds = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.includes(x));
