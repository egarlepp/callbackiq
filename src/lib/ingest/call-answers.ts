import { CANDIDATE_NAME } from "./transcript-speakers";
import { ESTIMATE_MS_PER_WORD, transcriptTimes } from "./transcript-times";

/*
 * The user's answers in a labeled call: each run of their own speaker parts,
 * with what was said just before it, when it started and how long it ran.
 * Worked out in code so a lesson about answer length is judged on measured
 * times, not on a model's guess.
 */

/** Shorter turns ("Yes, that works.") are not answers. */
export const MIN_ANSWER_WORDS = 20;
/** Characters of the interviewer's words kept before each answer. */
export const PRIOR_CHARS = 600;

export interface CallAnswer {
  /** Index of the speaker part the answer starts at. */
  part: number;
  startMs: number;
  durationMs: number;
  words: number;
  /** What the other speakers said just before it, the end of it when long. */
  prior: string;
  text: string;
}

const wordCount = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;

export function callAnswers(value: {
  speakers: readonly { id: string; name: string }[];
  parts: readonly { speaker: string; text: string; startMs?: number }[];
}): { answers: CallAnswer[]; exact: boolean } {
  const mine = new Set(value.speakers.filter((s) => s.name === CANDIDATE_NAME).map((s) => s.id));
  const { startMs, exact } = transcriptTimes(value.parts);
  const answers: CallAnswer[] = [];
  let i = 0;
  let prior: string[] = [];
  while (i < value.parts.length) {
    const part = value.parts[i];
    if (!part || !mine.has(part.speaker)) {
      if (part) prior.push(part.text.trim());
      i += 1;
      continue;
    }
    const first = i;
    const texts: string[] = [];
    while (i < value.parts.length && mine.has(value.parts[i]?.speaker ?? "")) {
      texts.push((value.parts[i]?.text ?? "").trim());
      i += 1;
    }
    const text = texts.join(" ").trim();
    const words = wordCount(text);
    if (words >= MIN_ANSWER_WORDS) {
      const start = startMs[first] ?? 0;
      const next = startMs[i];
      const spoken = words * ESTIMATE_MS_PER_WORD;
      // The last answer has no next part to end at, and a recording's gap can't make an answer shorter than its words.
      const durationMs = next !== undefined && next > start ? next - start : spoken;
      answers.push({ part: first, startMs: start, durationMs, words, prior: prior.join(" ").slice(-PRIOR_CHARS).trim(), text });
    }
    prior = [];
  }
  return { answers, exact };
}

/** "1 min 52 s", or "48 s". */
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m ? `${m} min ${String(s).padStart(2, "0")} s` : `${s} s`;
}
