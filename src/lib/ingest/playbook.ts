import { z } from "zod";
import { checkSentence } from "../ai/suggest-answer";
import type { AnswerPart, CitedSentence, QuestionCategory } from "../db/schema";
import { LiteralSyntaxError, readLiteral } from "./js-literal";

/*
 * Reads an interview playbook saved as a single HTML page whose questions sit
 * in a `const DATA = {...}` block: sections (themes) of questions, each with
 * the round it came up in, a model answer (or numbered story steps) and an
 * optional outcome-first version that matches the Demo methodology.
 *
 * Runs on this computer and never sends anything anywhere. The data block is
 * read as a literal, never run, so a page with code in place of data is
 * rejected rather than executed.
 */

export class PlaybookFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PlaybookFormatError";
  }
}

export const MAX_PLAYBOOK_QUESTIONS = 300;

const text = z.string().max(20_000);
/** A story step: [label, what to say, coaching note?, check-in flag?]. */
const stepSchema = z.array(z.union([text, z.number(), z.boolean(), z.null()])).min(2);
const artSchema = z.object({
  lead: text.optional(),
  proof: text.optional(),
  check: text.optional(),
  more: text.optional(),
  land: text.optional(),
  story: z.boolean().optional(),
  head: text.optional(),
  circle: text.optional(),
});
const questionSchema = z.object({
  id: z.string().max(200).optional(),
  q: z.string().trim().min(3).max(1000),
  src: z.string().max(200).optional(),
  a: text.optional(),
  steps: z.array(stepSchema).max(40).optional(),
  art: artSchema.optional(),
});
const sectionSchema = z.object({
  id: z.string().max(200).optional(),
  title: z.string().trim().min(1).max(200),
  qs: z.array(questionSchema).max(MAX_PLAYBOOK_QUESTIONS),
});
/** [label, text, isNew?] */
const pairSchema = z.array(z.union([text, z.number(), z.boolean(), z.null()])).min(2);
const dataSchema = z.object({
  sections: z.array(sectionSchema).min(1).max(100),
  /** Proof points: [label, text, isNew?]. */
  proof: z.array(pairSchema).max(200).optional(),
  /** Lessons learned: [headline, text]. */
  lessons: z.array(pairSchema).max(200).optional(),
  /** Answer upgrades: [question, round, what happened, stronger answer]. */
  upgrades: z.array(pairSchema).max(200).optional(),
});

export interface PlaybookProofPoint {
  label: string;
  text: string;
  /** The playbook marks recent proof points as new. */
  isNew?: boolean;
}
export interface PlaybookLesson {
  title: string;
  text: string;
}
export interface PlaybookUpgrade {
  question: string;
  askedIn: string[];
  whatHappened: string;
  stronger: string;
}

export interface PlaybookQuestion {
  question: string;
  /** The playbook section, such as "Motivation and fit". */
  theme: string;
  /** Rounds this came up in, such as "Technical round". */
  askedIn: string[];
  category: QuestionCategory;
  /** The playbook's "current way" answer, for Classic. */
  classic: CitedSentence[];
  /** The outcome-first ("Article way") answer, for Demo, when the playbook has one. */
  demo: CitedSentence[] | null;
  /** Coaching notes around the answer, such as "Stop at 60 seconds". */
  tips: string[];
}

export interface Playbook {
  title: string | null;
  questions: PlaybookQuestion[];
  proof: PlaybookProofPoint[];
  lessons: PlaybookLesson[];
  upgrades: PlaybookUpgrade[];
}

const DATA_DECL = /\b(?:const|let|var)\s+DATA\s*=\s*/;

/** True when the HTML looks like a playbook this reader understands. */
export function isPlaybookHtml(html: string): boolean {
  return DATA_DECL.test(html);
}

function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Math.min(Number(d), 0x10ffff)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(Math.min(parseInt(h, 16), 0x10ffff)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/** Placeholders the playbook marks for the candidate to fill in. */
const DETAIL = /\[Your detail:([^\]]*)\]/i;
const TAILOR = /\[(?:Tailor|Callback):([^\]]*)\]|\[([^\]:]+)\]/i;

/**
 * Splits `"quoted answer" coaching note` into the spoken part and the note.
 * Text that does not open with a quote is all spoken.
 */
export function splitSpoken(raw: string): { spoken: string; note: string } {
  const s = raw.trim();
  if (s.startsWith('"') || s.startsWith("“")) {
    const close = Math.max(s.lastIndexOf('"'), s.lastIndexOf("”"));
    if (close > 0) return { spoken: s.slice(1, close).trim(), note: s.slice(close + 1).trim() };
  }
  return { spoken: s, note: "" };
}

/** Sentences of a spoken answer. Bracketed placeholders are never split. */
export function splitSentences(spoken: string): string[] {
  const out: string[] = [];
  let buf = "";
  let depth = 0;
  for (let i = 0; i < spoken.length; i += 1) {
    const c = spoken[i] as string;
    buf += c;
    if (c === "[") depth += 1;
    else if (c === "]") depth = Math.max(0, depth - 1);
    // A placeholder that ends a sentence inside its brackets ("[Tailor: why them.]") ends the sentence too.
    const closesSentence = c === "]" && depth === 0 && /[.!?]$/.test(buf.slice(0, -1));
    if (depth === 0 && (c === "." || c === "!" || c === "?" || closesSentence)) {
      // Keep a closing quote with its sentence.
      while (spoken[i + 1] === '"' || spoken[i + 1] === "'" || spoken[i + 1] === "”") {
        buf += spoken[i + 1];
        i += 1;
      }
      const next = spoken.slice(i + 1);
      // A sentence ends at a stop followed by a space and a capital, digit, quote or placeholder.
      if (/^\s+["'“[(A-Z0-9$#]/.test(next)) {
        out.push(buf.trim());
        buf = "";
      }
    }
  }
  if (buf.trim()) out.push(buf.trim());
  return out.filter((s) => s.replace(/["'“”]/g, "").trim().length > 0);
}

function sentence(text: string, part?: AnswerPart): CitedSentence {
  const detail = DETAIL.exec(text);
  const tailor = detail ? null : TAILOR.exec(text);
  const gap = detail
    ? `Your detail:${detail[1]}`.trim()
    : tailor
      ? `Tailor for each company: ${(tailor[1] ?? tailor[2] ?? "").trim()}`
      : null;
  return checkSentence({ text, factIds: [], gap, framing: false, part: part ?? null }, part ? "demo" : "classic");
}

function spokenSentences(raw: string | undefined, tips: string[], part?: AnswerPart): CitedSentence[] {
  if (!raw?.trim()) return [];
  const { spoken, note } = splitSpoken(raw);
  if (note) tips.push(note);
  return splitSentences(spoken).map((s) => sentence(s, part));
}

/** "Hiring manager and executive rounds" becomes two rounds; anything else is kept as written. */
export function splitRounds(src: string | undefined): string[] {
  const s = src?.trim();
  if (!s) return [];
  const m = /^(.+?) and (.+?) rounds$/i.exec(s);
  if (!m) return [s];
  const cap = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);
  return [`${cap((m[1] as string).trim())} round`, `${cap((m[2] as string).trim())} round`];
}

const THEME_CATEGORY: { test: RegExp; category: QuestionCategory }[] = [
  { test: /motivation|fit\b|why/i, category: "motivation" },
  { test: /technical|product depth/i, category: "technical" },
  { test: /stor(y|ies)|lost/i, category: "behavioral" },
];

/** A first guess at the question type; the review screen lets the user change it. */
export function guessCategory(question: string, theme: string): QuestionCategory {
  const q = question.trim();
  if (/^what questions do you have|^do you have any questions|questions for (me|us)\??$/i.test(q)) return "closing";
  if (/^(tell me about a time|describe a time|give me an example|tell me about a (deal|decision|situation|mistake|failure|conflict)|walk me through a time)/i.test(q)) return "behavioral";
  for (const t of THEME_CATEGORY) if (t.test.test(theme)) return t.category;
  if (/^(how would you|what would you|if you|what will you|what's your plan|how will you|imagine)/i.test(q) || /first (30|60|90|100) days|twelve months|12 months/i.test(q)) {
    return "situational";
  }
  return "behavioral";
}

type Step = z.infer<typeof stepSchema>;
const stepText = (s: Step, i: number) => (typeof s[i] === "string" ? (s[i] as string) : "");

/** Demo parts for the labelled steps of a lost-deal story. */
function storyPart(label: string): AnswerPart {
  return /rule|result/i.test(label) ? "proof" : "how";
}

function classicAnswer(q: z.infer<typeof questionSchema>, tips: string[]): CitedSentence[] {
  if (q.steps?.length) {
    const out: CitedSentence[] = [];
    for (const step of q.steps) {
      out.push(...spokenSentences(stepText(step, 1), tips));
      const more = stepText(step, 2).trim();
      if (more) tips.push(`${stepText(step, 0)}: ${more}`);
    }
    return out;
  }
  return spokenSentences(q.a, tips);
}

function demoAnswer(q: z.infer<typeof questionSchema>, tips: string[]): CitedSentence[] | null {
  const art = q.art;
  if (!art) return null;
  const out: CitedSentence[] = [];
  if (art.story && q.steps?.length) {
    out.push(...spokenSentences(art.head, tips, "headline"));
    let why = "";
    for (const step of q.steps) {
      const label = stepText(step, 0);
      if (/^the result$/i.test(label)) continue;
      if (/why it matters/i.test(label)) {
        why = stepText(step, 1);
        continue;
      }
      out.push(...spokenSentences(stepText(step, 1), [], storyPart(label)));
      if (/^the lesson$/i.test(label)) out.push(...spokenSentences(art.check, tips, "handoff"));
    }
    out.push(...spokenSentences(art.circle, tips, "handoff"));
    out.push(...spokenSentences(why, [], "handoff"));
  } else {
    out.push(...spokenSentences(art.lead, tips, "headline"));
    out.push(...spokenSentences(art.proof, tips, "proof"));
    out.push(...spokenSentences(art.check, tips, "handoff"));
    out.push(...spokenSentences(art.more, tips, "how"));
    out.push(...spokenSentences(art.land, tips, "handoff"));
  }
  return out.length ? out : null;
}

/** Reads the playbook's questions out of its HTML. Throws PlaybookFormatError when the page is not one. */
export function parsePlaybookHtml(html: string): Playbook {
  const m = DATA_DECL.exec(html);
  if (!m) throw new PlaybookFormatError("This HTML page has no playbook data in it. Save it as text or PDF and import that instead.");
  let raw: unknown;
  try {
    raw = readLiteral(html, m.index + m[0].length).value;
  } catch (err) {
    if (err instanceof LiteralSyntaxError) throw new PlaybookFormatError("The playbook's data could not be read. It may have been changed by hand.");
    throw err;
  }
  const parsed = dataSchema.safeParse(raw);
  if (!parsed.success) throw new PlaybookFormatError("The playbook's data is not in the expected shape (sections with questions).");

  const titleMatch = /<title[^>]*>([^<]{1,200})<\/title>/i.exec(html);
  const seen = new Set<string>();
  const questions: PlaybookQuestion[] = [];
  for (const section of parsed.data.sections) {
    for (const q of section.qs) {
      const key = normalizeQuestion(q.q);
      if (seen.has(key)) continue;
      seen.add(key);
      if (questions.length >= MAX_PLAYBOOK_QUESTIONS) throw new PlaybookFormatError(`The playbook has more than ${MAX_PLAYBOOK_QUESTIONS} questions.`);
      const tips: string[] = [];
      const classic = classicAnswer(q, tips);
      const demo = demoAnswer(q, tips);
      questions.push({
        question: q.q.trim(),
        theme: section.title.trim(),
        askedIn: splitRounds(q.src),
        category: guessCategory(q.q, section.title),
        classic,
        demo,
        tips: [...new Set(tips.map((t) => t.trim()).filter(Boolean))],
      });
    }
  }
  if (!questions.length) throw new PlaybookFormatError("The playbook has no questions in it.");
  const str = (row: z.infer<typeof pairSchema>, i: number) => (typeof row[i] === "string" ? (row[i] as string).trim() : "");
  const proof = (parsed.data.proof ?? []).map((r) => ({ label: str(r, 0), text: str(r, 1), isNew: r[2] === true || r[2] === 1 || (typeof r[2] === "string" && /^(new|true|1)$/i.test(r[2].trim())) }))
    .filter((p) => p.text);
  const lessons = (parsed.data.lessons ?? []).map((r) => ({ title: str(r, 0), text: str(r, 1) })).filter((l) => l.title);
  const upgrades = (parsed.data.upgrades ?? [])
    .map((r) => ({ question: str(r, 0), askedIn: splitRounds(str(r, 1)), whatHappened: str(r, 2), stronger: str(r, 3) }))
    .filter((u) => u.question && u.stronger);
  return { title: titleMatch ? decodeEntities(titleMatch[1] as string).trim() : null, questions, proof, lessons, upgrades };
}

/** Lower case, single spaces, no trailing punctuation: how a playbook question is matched to one already in the bank. */
export function normalizeQuestion(q: string): string {
  return q
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, " ")
    .replace(/[\s.?!]+$/, "")
    .trim();
}

/** True when an answer or note still holds a "[Your detail: …]" placeholder. */
export function needsDetail(texts: readonly string[]): boolean {
  return texts.some((t) => DETAIL.test(t));
}

/** True when an answer still holds a "[Tailor: …]", "[Callback: …]" or bare "[…]" placeholder. */
export function needsTailoring(texts: readonly string[]): boolean {
  return texts.some((t) => TAILOR.test(t.replace(/\[Your detail:[^\]]*\]/gi, "")));
}

const MATCH_STOP = new Set(
  "a an and are as at be but by can do does did for from had has have how i in is it its me my of on or our tell that the their them they this to was we what when where which who why will with you your about some".split(" "),
);

function contentWords(text: string): Set<string> {
  return new Set(
    normalizeQuestion(text)
      .replace(/[^a-z0-9' ]+/g, " ")
      .split(" ")
      .filter((w) => w.length > 2 && !MATCH_STOP.has(w)),
  );
}

/**
 * Picks the question an answer upgrade belongs to: the same wording, or the
 * question that holds at least half of the upgrade's content words.
 * Returns the index into `candidates`, or -1 when none is close enough.
 */
export function matchUpgradeQuestion(upgradeQuestion: string, candidates: readonly string[]): number {
  const key = normalizeQuestion(upgradeQuestion);
  const exact = candidates.findIndex((c) => normalizeQuestion(c) === key);
  if (exact >= 0) return exact;
  const words = contentWords(upgradeQuestion);
  if (words.size === 0) return -1;
  let best = -1;
  let bestScore = 0;
  candidates.forEach((c, i) => {
    const other = contentWords(c);
    let hit = 0;
    for (const w of words) if (other.has(w)) hit += 1;
    const score = hit / words.size;
    if (score > bestScore) {
      best = i;
      bestScore = score;
    }
  });
  return bestScore >= 0.5 ? best : -1;
}
