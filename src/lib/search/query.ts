/*
 * The text side of Search everywhere: turning what was typed into a full-text
 * query, and picking the line of a long text to show. Pure functions, safe to
 * import in the browser.
 */

/** Around each matched word. Control characters, so they never clash with real text (indexed text has them removed). */
export const SEARCH_OPEN = "\u0002";
export const SEARCH_CLOSE = "\u0003";
const MARK = new RegExp(`([${SEARCH_OPEN}${SEARCH_CLOSE}])`);

/** Longest query read. The rest is ignored. */
export const SEARCH_MAX = 200;
const MAX_WORDS = 12;
/** Longest excerpt shown, and how much of it comes before the first match. */
const EXCERPT_CHARS = 220;
const EXCERPT_LEAD = 70;

const quote = (word: string, prefix: boolean) => `"${word}"${prefix ? "*" : ""}`;

/** "running" to "run": a doubled last letter goes too. */
const undouble = (stem: string) => (/([bdfgklmnprt])\1$/.test(stem) ? stem.slice(0, -1) : stem);

/**
 * Beginnings that other forms of a word share: "negotiating" also looks for
 * words starting with "negotiat". A light touch on purpose, so a half-typed
 * word still matches and results stay easy to predict.
 */
function otherForms(word: string): string[] {
  if (word.length < 5) return [];
  if (word.endsWith("ies")) return [`${word.slice(0, -3)}y`];
  if (word.endsWith("y")) return [`${word.slice(0, -1)}ies`];
  if (/(ch|sh|x|ss)es$/.test(word)) return [word.slice(0, -2)];
  if (/[^su]s$/.test(word)) return [word.slice(0, -1)];
  const stem = /^(.{3,})(?:ing|ion|ed)$/.exec(word)?.[1];
  return stem ? [undouble(stem)] : [];
}

/**
 * The full-text query for typed words, or null when there is nothing to look
 * for. Every word must match somewhere in a record. Each is quoted, so quotes,
 * AND or brackets in what was typed are never read as search syntax.
 */
export function matchQuery(input: string): string | null {
  const words = (input.slice(0, SEARCH_MAX).normalize("NFC").toLowerCase().match(/[\p{L}\p{N}\p{M}]+/gu) ?? []).slice(0, MAX_WORDS);
  if (!words.length) return null;
  return words
    .map((word, i) => {
      // The last word may still be being typed; a short earlier one ("art") must not match "article".
      const typing = i === words.length - 1 && word.length > 1;
      const forms = [quote(word, typing || word.length > 3), ...otherForms(word).map((f) => quote(f, true))];
      return forms.length > 1 ? `(${forms.join(" OR ")})` : (forms[0] as string);
    })
    .join(" AND ");
}

export interface MarkedPiece {
  text: string;
  hit: boolean;
}

/** Splits marked text into plain and matched pieces, for rendering as elements rather than markup. */
export function splitMarks(marked: string): MarkedPiece[] {
  const out: MarkedPiece[] = [];
  let hit = false;
  for (const piece of marked.split(MARK)) {
    if (piece === SEARCH_OPEN) hit = true;
    else if (piece === SEARCH_CLOSE) hit = false;
    else if (piece) out.push({ text: piece, hit });
  }
  return out;
}

/** Shortens a marked line to a window that starts a little before its first match. */
function excerptOf(line: string): string {
  const pieces = splitMarks(line);
  const plain = pieces.map((p) => p.text).join("");
  if (plain.length <= EXCERPT_CHARS) return line;
  const firstHit = pieces.slice(0, pieces.findIndex((p) => p.hit)).reduce((n, p) => n + p.text.length, 0);
  let from = Math.max(0, Math.min(firstHit - EXCERPT_LEAD, plain.length - EXCERPT_CHARS));
  if (from > 0) {
    const space = plain.indexOf(" ", from);
    if (space >= 0 && space < firstHit) from = space + 1;
  }
  let to = Math.min(plain.length, from + EXCERPT_CHARS);
  if (to < plain.length) {
    const space = plain.lastIndexOf(" ", to);
    if (space > firstHit) to = space;
  }
  let at = 0;
  let out = "";
  for (const p of pieces) {
    const text = p.text.slice(Math.max(0, from - at), Math.max(0, to - at));
    at += p.text.length;
    if (text) out += p.hit ? `${SEARCH_OPEN}${text}${SEARCH_CLOSE}` : text;
  }
  return `${from > 0 ? "…" : ""}${out}${to < plain.length ? "…" : ""}`;
}

/** The line of a marked text with the most different matched words (the first such line), shortened to an excerpt. */
export function bestLine(marked: string): { line: number; excerpt: string } | null {
  let best: { line: number; words: number; text: string } | null = null;
  marked.split("\n").forEach((text, line) => {
    if (!text.includes(SEARCH_OPEN)) return;
    const words = new Set(splitMarks(text).flatMap((p) => (p.hit ? [p.text.toLowerCase()] : []))).size;
    if (!best || words > best.words) best = { line, words, text };
  });
  const found = best as { line: number; text: string } | null;
  return found ? { line: found.line, excerpt: excerptOf(found.text) } : null;
}
