import type { TranscriptSpeakers } from "../db/schema";

/*
 * Laying out a transcript: sentences, short paragraphs, and who said each
 * part. Everything here only regroups the transcript's own words; nothing adds,
 * drops or rewrites a word, so a speaker label can never change what was said.
 */

/** A paragraph grows to about this many words, then ends at the next sentence end. */
export const PARAGRAPH_TARGET_WORDS = 60;
/** A paragraph is cut here even mid-sentence, for speech with no punctuation. */
export const PARAGRAPH_MAX_WORDS = 110;
/** The name the user goes by in their own transcript. */
export const CANDIDATE_NAME = "You";

const wordsOf = (s: string) => s.split(/\s+/).filter(Boolean);
const endsSentence = (token: string) => /[.!?]["'”’)\]]*$/.test(token);

/**
 * Splits text into sentences, in order, with whitespace collapsed. Blank lines
 * always end a sentence. Joining the result with spaces gives back every word
 * of the text, in order.
 */
export function splitSentences(text: string): string[] {
  const out: string[] = [];
  for (const block of text.split(/\n\s*\n/)) {
    let current: string[] = [];
    for (const token of wordsOf(block)) {
      current.push(token);
      if (endsSentence(token)) {
        out.push(current.join(" "));
        current = [];
      }
    }
    if (current.length) out.push(current.join(" "));
  }
  return out;
}

/**
 * The same sentences as splitSentences, with which of them start a new
 * paragraph (in a recording, a paragraph break is a pause in speech).
 */
export function sentencesWithBreaks(text: string): {
  sentences: string[];
  breakBefore: boolean[];
} {
  const sentences: string[] = [];
  const breakBefore: boolean[] = [];
  for (const block of text.split(/\n\s*\n/)) {
    const inBlock = splitSentences(block);
    inBlock.forEach((sentence, i) => {
      sentences.push(sentence);
      breakBefore.push(i === 0 && sentences.length > 1);
    });
  }
  return { sentences, breakBefore };
}

/**
 * Groups sentences into short paragraphs: each ends at the first sentence end
 * past the target length, and a sentence longer than the cap is cut into
 * pieces. Used for text that has no timings, such as an older import.
 */
export function shortParagraphs(
  sentences: readonly string[],
  target = PARAGRAPH_TARGET_WORDS,
  max = PARAGRAPH_MAX_WORDS,
): string[] {
  const out: string[] = [];
  let current: string[] = [];
  const flush = () => {
    if (current.length) out.push(current.join(" "));
    current = [];
  };
  for (const sentence of sentences) {
    for (const token of wordsOf(sentence)) {
      current.push(token);
      if (current.length >= max) flush();
    }
    if (current.length >= target) flush();
  }
  flush();
  return out;
}

/** Splits a transcript into short paragraphs, keeping the paragraph breaks it already has. */
export function tidyParagraphs(text: string): string[] {
  return text
    .split(/\n\s*\n/)
    .flatMap((block) => shortParagraphs(splitSentences(block)))
    .filter(Boolean);
}

/** The transcript's text with each speaker named where their turn starts. */
export function renderSpeakers(value: TranscriptSpeakers): string {
  const names = new Map(
    value.speakers.map((s) => [s.id, s.name.trim() || "Unknown speaker"]),
  );
  let last: string | null = null;
  return value.parts
    .map((p) => {
      const same = p.speaker === last;
      last = p.speaker;
      return same
        ? p.text
        : `${names.get(p.speaker) ?? "Unknown speaker"}: ${p.text}`;
    })
    .join("\n\n");
}

/** Starting point for naming speakers by hand: short paragraphs, all by one unnamed speaker. */
export function manualSpeakers(text: string): TranscriptSpeakers {
  return {
    speakers: [{ id: "s1", name: "Speaker 1" }],
    parts: tidyParagraphs(text).map((t) => ({ speaker: "s1", text: t })),
    labeledBy: "manual",
  };
}

export interface TurnStart {
  /** Index of the sentence the turn starts at. */
  start: number;
  /** The speaker's key, as given in the speakers list. */
  speaker: string;
}

/**
 * Builds speaker parts from sentences and where each turn starts. Turn starts
 * out of range or out of order are dropped; sentences before the first start
 * go to its speaker. Each turn is then cut into short paragraphs.
 */
export function partsFromTurns(
  sentences: readonly string[],
  starts: readonly TurnStart[],
  speakers: readonly { key: string; name: string }[],
): TranscriptSpeakers {
  const known = new Map<string, string>();
  const used: { id: string; name: string }[] = [];
  const idFor = (key: string) => {
    let id = known.get(key);
    if (!id) {
      id = `s${used.length + 1}`;
      known.set(key, id);
      const name = speakers.find((s) => s.key === key)?.name.trim();
      used.push({ id, name: name || `Speaker ${used.length + 1}` });
    }
    return id;
  };
  const sorted = starts
    .filter(
      (t) =>
        Number.isInteger(t.start) && t.start >= 0 && t.start < sentences.length,
    )
    .sort((a, b) => a.start - b.start)
    .filter((t, i, all) => i === 0 || t.start !== all[i - 1]?.start);
  const turns = sorted.length
    ? sorted
    : [{ start: 0, speaker: speakers[0]?.key ?? "unknown" }];
  const parts: TranscriptSpeakers["parts"] = [];
  let lastSpeaker: string | null = null;
  let buffer: string[] = [];
  const flush = () => {
    if (lastSpeaker && buffer.length)
      for (const text of shortParagraphs(buffer))
        parts.push({ speaker: lastSpeaker, text });
    buffer = [];
  };
  turns.forEach((turn, i) => {
    const from = i === 0 ? 0 : turn.start;
    const to = turns[i + 1]?.start ?? sentences.length;
    const id = idFor(turn.speaker);
    if (id !== lastSpeaker) {
      flush();
      lastSpeaker = id;
    }
    buffer.push(...sentences.slice(from, to));
  });
  flush();
  return { speakers: used, parts, labeledBy: "claude" };
}

/**
 * The parts' words as plain text: one speaker's turn on one line, a blank line
 * between turns. What Claude labels again once the user has edited the words.
 */
export function partsText(value: TranscriptSpeakers): string {
  const turns: string[] = [];
  let last: string | null = null;
  for (const p of value.parts) {
    if (p.speaker === last && turns.length)
      turns[turns.length - 1] += ` ${p.text}`;
    else turns.push(p.text);
    last = p.speaker;
  }
  return turns.join("\n\n");
}

/** True when the parts hold exactly the words of the text, in order. */
export function sameWords(text: string, value: TranscriptSpeakers): boolean {
  const a = wordsOf(text);
  const b = value.parts.flatMap((p) => wordsOf(p.text));
  return a.length === b.length && a.every((w, i) => w === b[i]);
}
