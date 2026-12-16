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

const LINE_TIME = String.raw`\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d+)?`;
const LINE_NAME = String.raw`\p{L}[\p{L}\p{M}\p{N}'’.&\- ]{0,40}?`;
/** "Name: words", optionally with a time before the name or in brackets after it. */
const INLINE_TURN = new RegExp(
  `^(?:[\\[(]?${LINE_TIME}[\\])]?\\s+)?(${LINE_NAME})\\s*(?:[\\[(]${LINE_TIME}[\\])])?\\s*:\\s+(\\S.*)$`,
  "u",
);
/** A line that is only a time and a name (or a name and a time), with the words on the lines after it. */
const HEADER_TURN = new RegExp(
  `^(?:[\\[(]?${LINE_TIME}[\\])]?\\s+(${LINE_NAME})|(${LINE_NAME})\\s+[\\[(]?${LINE_TIME}[\\])]?)\\s*$`,
  "u",
);
/** A speaker's name in a cleaned transcript is a few words at most. */
const MAX_NAME_WORDS = 4;
/** More names than this means the "names" are probably not speakers. */
const MAX_NAMED_SPEAKERS = 8;
/** Lines allowed before the first named line (a title, a date, a note on how it was made). */
const MAX_PREAMBLE_LINES = 6;
/** Fewer named lines than this isn't a transcript with speaker names. */
const MIN_NAMED_LINES = 3;

type NamedLine = { name: string; text: string } | { text: string };

const cleanName = (raw: string) => raw.trim().replace(/\s+/g, " ");
const nameOk = (name: string) =>
  name.length > 0 && name.split(" ").length <= MAX_NAME_WORDS;

function readInline(lines: readonly string[]): NamedLine[] {
  return lines.map((line) => {
    const m = INLINE_TURN.exec(line);
    const name = m ? cleanName(m[1] ?? "") : "";
    return m && nameOk(name) ? { name, text: (m[2] ?? "").trim() } : { text: line };
  });
}

function readHeaders(lines: readonly string[]): NamedLine[] {
  return lines.map((line) => {
    const m = HEADER_TURN.exec(line);
    const name = m ? cleanName(m[1] ?? m[2] ?? "") : "";
    return m && nameOk(name) ? { name, text: "" } : { text: line };
  });
}

const namedCount = (read: readonly NamedLine[]) =>
  read.filter((l) => "name" in l).length;

/** Who the lines before the first turn (a title, a note) are given to. */
export const PREAMBLE_SPEAKER = "Notes";

/**
 * Lines at the top that look named but whose "name" never comes back (such as
 * "Recorded with: Parakeet") are part of the heading, not a turn.
 */
function demoteHeading(read: readonly NamedLine[]): NamedLine[] {
  const counts = new Map<string, number>();
  for (const l of read)
    if ("name" in l) counts.set(l.name.toLowerCase(), (counts.get(l.name.toLowerCase()) ?? 0) + 1);
  let inHeading = true;
  return read.map((l) => {
    if (!inHeading || !("name" in l)) return l;
    if ((counts.get(l.name.toLowerCase()) ?? 0) > 1) {
      inHeading = false;
      return l;
    }
    return { text: `${l.name}: ${l.text}`.trim() };
  });
}

/**
 * Speaker parts from a transcript that already names who said each turn, as a
 * cleaned-up transcript from a meeting tool or one fixed by hand does: lines
 * like "Name: words" (a time before the name is allowed), or a line with a
 * time and a name followed by that person's words. The names and times are
 * taken out; every other word stays, in order. A name that reads "You" is the
 * user. Lines above the first turn (a title, a note) go to a "Notes" speaker
 * the user can rename or delete. Null when the text doesn't look like that: too few named lines, too
 * much text before the first one, one name only, or too many names.
 */
export function speakersFromNamedLines(text: string): TranscriptSpeakers | null {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const inline = readInline(lines);
  const headers = readHeaders(lines);
  const read = demoteHeading(namedCount(headers) > namedCount(inline) ? headers : inline);
  if (namedCount(read) < MIN_NAMED_LINES) return null;
  const first = read.findIndex((l) => "name" in l);
  if (first > MAX_PREAMBLE_LINES) return null;

  const ids = new Map<string, string>();
  const speakers: { id: string; name: string }[] = [];
  const idFor = (raw: string) => {
    const name = raw.toLowerCase() === CANDIDATE_NAME.toLowerCase() ? CANDIDATE_NAME : raw;
    const key = name.toLowerCase();
    let id = ids.get(key);
    if (!id) {
      id = `s${ids.size + 1}`;
      ids.set(key, id);
      speakers.push({ id, name });
    }
    return id;
  };

  const turns: { speaker: string; words: string[] }[] = [];
  const preamble = read.slice(0, first).map((l) => l.text).join(" ");
  if (wordsOf(preamble).length) {
    speakers.push({ id: "s0", name: PREAMBLE_SPEAKER });
    turns.push({ speaker: "s0", words: wordsOf(preamble) });
  }
  let current = idFor((read[first] as { name: string }).name);
  const add = (speaker: string, words: string) => {
    const tokens = wordsOf(words);
    if (!tokens.length) return;
    const last = turns.at(-1);
    if (last?.speaker === speaker) last.words.push(...tokens);
    else turns.push({ speaker, words: tokens });
  };
  for (const line of read.slice(first)) {
    if ("name" in line) current = idFor(line.name);
    add(current, line.text);
  }
  if (ids.size < 2 || ids.size > MAX_NAMED_SPEAKERS) return null;

  return {
    speakers,
    parts: turns.flatMap((t) =>
      shortParagraphs(splitSentences(t.words.join(" "))).map((p) => ({
        speaker: t.speaker,
        text: p,
      })),
    ),
    labeledBy: "text",
  };
}
