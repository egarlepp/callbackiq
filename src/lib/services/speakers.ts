import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import type { ClaudeClient } from "../ai/client";
import { type InterviewSetting, labelSpeakers, TranscriptTooLongError } from "../ai/label-speakers";
import type { AppDatabase } from "../db/client";
import {
  companies,
  interviewRounds,
  interviewers,
  roles,
  roundInterviewers,
  sourceDocuments,
  type SpeakerAudio,
  type TranscriptSpeakers,
} from "../db/schema";
import { partsFingerprint, tidyPartText } from "../ingest/speaker-edits";
import { audioCanLabel, evidenceForWords, partsFromAudio, partsToCheck, wordSides } from "../ingest/speaker-audio";
import { learnFixes, type WordFix } from "../ingest/word-fixes";
import { learnWordFixes } from "./word-fixes";
import {
  CANDIDATE_NAME,
  manualSpeakers,
  partsText,
  renderSpeakers,
  sameWords,
  sentencesWithBreaks,
  speakersFromNamedLines,
} from "../ingest/transcript-speakers";
import { timedWords, timeParts } from "../ingest/transcript-times";

/*
 * Speaker labels on an imported transcript. Claude can label who said what
 * from the text; a recording's loudness can tell the user's voice from the
 * other side (and with Claude, it decides who said each word while Claude
 * names them); or the user can name speakers by hand; either way the source's text is rebuilt
 * from the transcript's own words with names at each turn, and the text as
 * imported is kept so the labels can be undone. Once labeled, the user can
 * also fix words the transcription got wrong; those edits are kept when Claude
 * labels again, and undoing the labels puts back the text as imported.
 */

export type SpeakerErrorCode =
  | "NOT_FOUND"
  | "NOT_TRANSCRIPT"
  | "NO_TEXT"
  | "CHANGED"
  | "BAD_ASSIGNMENT"
  | "NO_LABELER"
  | "NO_NAMES";

const MESSAGES: Record<SpeakerErrorCode, string> = {
  NOT_FOUND: "That source no longer exists.",
  NOT_TRANSCRIPT: "Speaker labels are for interview transcripts.",
  NO_TEXT: "This source has no text to label.",
  CHANGED:
    "The transcript changed in the meantime (new labels or another save). Reload the page and try again.",
  BAD_ASSIGNMENT:
    "Those speaker changes could not be saved. Reload the page and try again.",
  NO_LABELER:
    "Labeling speakers needs your Claude API key (Settings), or a recording where your voice and the other side's can be told apart by loudness. Without either, import a transcript that already names who said what (\"Name: words\" lines, as meeting tools export), or name the speakers yourself.",
  NO_NAMES:
    "This transcript doesn't name who said what on its own lines (\"Name: words\", or a time and a name above each turn), so there are no names to use.",
};

export class SpeakerError extends Error {
  readonly code: SpeakerErrorCode;
  constructor(code: SpeakerErrorCode) {
    super(MESSAGES[code]);
    this.name = "SpeakerError";
    this.code = code;
  }
}

function transcriptRow(db: AppDatabase, docId: string) {
  const doc = db
    .select()
    .from(sourceDocuments)
    .where(eq(sourceDocuments.id, docId))
    .get();
  if (!doc) throw new SpeakerError("NOT_FOUND");
  if (doc.kind !== "transcript") throw new SpeakerError("NOT_TRANSCRIPT");
  const base = (doc.originalText ?? doc.parsedText ?? "").trim();
  if (!base) throw new SpeakerError("NO_TEXT");
  /** The words labels are made from: the user's edited text once they have changed any, else the text as imported. */
  const words = doc.speakers?.textEdited ? partsText(doc.speakers) : base;
  return { doc, base, words };
}

/**
 * Names that can be given to a transcript's speakers: you, then the
 * interview's panel, then the hints typed at import, then everyone else at the
 * company. No name appears twice.
 */
export function speakerNameChoices(
  db: AppDatabase,
  docId: string,
  opts: { company?: boolean } = {},
): string[] {
  const doc = db
    .select()
    .from(sourceDocuments)
    .where(eq(sourceDocuments.id, docId))
    .get();
  if (!doc) return [CANDIDATE_NAME];
  const panel = doc.roundId
    ? db
        .select({ name: interviewers.name })
        .from(roundInterviewers)
        .innerJoin(
          interviewers,
          eq(roundInterviewers.interviewerId, interviewers.id),
        )
        .where(eq(roundInterviewers.roundId, doc.roundId))
        .orderBy(asc(interviewers.name))
        .all()
        .map((p) => p.name)
    : [];
  const company =
    doc.companyId && opts.company !== false
      ? db
          .select({ name: interviewers.name })
          .from(interviewers)
          .where(eq(interviewers.companyId, doc.companyId))
          .orderBy(asc(interviewers.name))
          .all()
          .map((p) => p.name)
      : [];
  const seen = new Set<string>();
  return [CANDIDATE_NAME, ...panel, ...doc.interviewerHints, ...company].filter(
    (n) => {
      const key = n.trim().toLowerCase();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    },
  );
}

/** Stores the labels. `base` is the text as imported, kept for undo; `words` what the labels must hold word for word, unless the user edited the text. */
function save(
  db: AppDatabase,
  docId: string,
  base: string,
  value: TranscriptSpeakers,
  words: string = base,
): void {
  if (!value.textEdited && !sameWords(words, value))
    throw new SpeakerError("CHANGED");
  const doc = db
    .select({ wordTimes: sourceDocuments.wordTimes })
    .from(sourceDocuments)
    .where(eq(sourceDocuments.id, docId))
    .get();
  const timed = timeParts(value, timedWords(base, doc?.wordTimes));
  db.update(sourceDocuments)
    .set({
      speakers: timed,
      originalText: base,
      parsedText: renderSpeakers(timed),
    })
    .where(eq(sourceDocuments.id, docId))
    .run();
}

const wordsOf = (s: string) => s.split(/\s+/).filter(Boolean);

/**
 * The recording's loudness (and voices, once separated) for each of `words`
 * (the text labels are made from), when the loudness or the voices can tell
 * the two sides apart. Null otherwise.
 */
function audioEvidence(
  doc: { speakerAudio: SpeakerAudio | null; wordTimes: number[] | null },
  base: string,
  words: string,
) {
  const audio = doc.speakerAudio;
  if (!audio || !audioCanLabel(audio) || !doc.wordTimes) return null;
  const evidence = evidenceForWords(wordsOf(words), wordsOf(base), audio, doc.wordTimes);
  return evidence ? { ...evidence, fit: audio.fit } : null;
}

/** True when the transcript's recording can tell its speakers apart without Claude. */
export function canLabelFromAudio(db: AppDatabase, docId: string): boolean {
  try {
    const { doc, base, words } = transcriptRow(db, docId);
    return audioEvidence(doc, base, words) !== null;
  } catch {
    return false;
  }
}

/** What the interview was, for Claude: company, job, round and who on the panel does what. */
function interviewSetting(
  db: AppDatabase,
  doc: { companyId: string | null; roleId: string | null; roundId: string | null },
  names: readonly string[],
): InterviewSetting {
  const company = doc.companyId
    ? db.select({ name: companies.name }).from(companies).where(eq(companies.id, doc.companyId)).get()?.name
    : null;
  const job = doc.roleId
    ? db.select({ title: roles.title }).from(roles).where(eq(roles.id, doc.roleId)).get()?.title
    : null;
  const round = doc.roundId
    ? db.select({ name: interviewRounds.name }).from(interviewRounds).where(eq(interviewRounds.id, doc.roundId)).get()?.name
    : null;
  const wanted = new Set(names.map((n) => n.trim().toLowerCase()));
  const people = doc.companyId
    ? db
        .select({ name: interviewers.name, role: interviewers.interviewRole, title: interviewers.title })
        .from(interviewers)
        .where(eq(interviewers.companyId, doc.companyId))
        .all()
        .filter((p) => wanted.has(p.name.trim().toLowerCase()))
    : [];
  return { company, job, round, people };
}

export interface LabelOutcome {
  /** How many speakers were found. */
  speakers: number;
  /** How many parts are marked for the user to check. */
  toCheck: number;
  method: TranscriptSpeakers["labeledBy"];
}

/**
 * Labels who said what. With a measured recording, the audio decides who
 * said each word and marks what it can't settle; Claude (when there is a
 * client) names the speakers and splits the other side between interviewers.
 * Without usable audio, Claude labels from the text alone.
 */
export async function labelTranscriptSpeakers(
  db: AppDatabase,
  client: ClaudeClient | null,
  docId: string,
): Promise<LabelOutcome> {
  const { base, words, doc } = transcriptRow(db, docId);
  const edited = doc.speakers?.textEdited === true;
  const audio = audioEvidence(doc, base, words);
  if (!client && !audio) throw new SpeakerError("NO_LABELER");
  // The interview's panel and the names typed at import, not everyone at the company.
  const names = speakerNameChoices(db, docId, { company: false }).filter(
    (n) => n !== CANDIDATE_NAME,
  );
  let claude: TranscriptSpeakers | null = null;
  if (client) {
    const { sentences, breakBefore } = sentencesWithBreaks(words);
    try {
      claude = await labelSpeakers(client, {
        sentences,
        breakBefore,
        names: names.slice(0, 20),
        setting: interviewSetting(db, doc, names.slice(0, 20)),
      });
    } catch (err) {
      // Too long for Claude in one go: the recording can still label it on its own.
      if (!(audio && err instanceof TranscriptTooLongError)) throw err;
    }
  }
  // The text may have been edited or labeled by hand while Claude worked.
  const now = transcriptRow(db, docId);
  if (now.base !== base || now.words !== words)
    throw new SpeakerError("CHANGED");
  const value = audio
    ? partsFromAudio(wordsOf(words), wordSides(audio.levels, audio.startsMs, audio.fit, audio.voiceLoud), {
        claude,
        voiceLoud: audio.voiceLoud,
        otherName: names.length === 1 ? names[0] : null,
        startsMs: audio.startsMs,
      })
    : claude;
  if (!value || !sameWords(words, value)) throw new SpeakerError("CHANGED");
  save(db, docId, base, edited ? { ...value, textEdited: true } : value, words);
  return { speakers: value.speakers.length, toCheck: partsToCheck(value), method: value.labeledBy };
}

/**
 * Whether the transcript as imported already names who said each turn, so
 * those names can be used without Claude or a recording.
 */
export function hasNamedLines(db: AppDatabase, docId: string): boolean {
  try {
    return speakersFromNamedLines(transcriptRow(db, docId).base) !== null;
  } catch {
    return false;
  }
}

/**
 * Uses the names already in the imported text (a cleaned-up transcript). The
 * names and times come out of the words, so the transcript counts as edited:
 * labeling again works from the words alone, and Undo puts back the text as
 * imported, names and all.
 */
export function applyNamedLines(db: AppDatabase, docId: string): LabelOutcome {
  const { base } = transcriptRow(db, docId);
  const value = speakersFromNamedLines(base);
  if (!value) throw new SpeakerError("NO_NAMES");
  save(db, docId, base, { ...value, textEdited: true });
  return { speakers: value.speakers.length, toCheck: 0, method: value.labeledBy };
}

/** Starts naming speakers by hand: the transcript in short paragraphs, all by "Speaker 1". */
export function startManualSpeakers(db: AppDatabase, docId: string): void {
  const { base } = transcriptRow(db, docId);
  save(db, docId, base, manualSpeakers(base));
}

/**
 * Keeps the audio's confidence and check mark on each part the user left as
 * it was. A part whose speaker or words changed has been decided by the
 * user, so its mark goes. Parts are matched in order by their words, so a
 * deleted part doesn't shift the marks onto its neighbors.
 */
export function carryMarks(
  before: TranscriptSpeakers["parts"],
  after: { speaker: string; text: string }[],
): TranscriptSpeakers["parts"] {
  let j = 0;
  return after.map((p) => {
    for (let k = j; k < Math.min(before.length, j + 4); k += 1) {
      const old = before[k];
      if (old?.text !== p.text) continue;
      j = k + 1;
      if (old.speaker !== p.speaker) return p;
      return {
        ...p,
        ...(old.confidence !== undefined ? { confidence: old.confidence } : {}),
        ...(old.review ? { review: old.review } : {}),
      };
    }
    return p;
  });
}

export const speakerEditSchema = z.object({
  speakers: z
    .array(
      z.object({
        id: z.string().regex(/^s\d{1,3}$/),
        name: z.string().trim().max(120),
      }),
    )
    .min(1)
    .max(40),
  /** The speaker of each part, in order. */
  assign: z.array(z.string().regex(/^s\d{1,3}$/)).min(1).max(20_000),
  /** Each part's words, when the user edited them. Left out: the stored words stay as they are. */
  texts: z.array(z.string().max(20_000)).max(20_000).optional(),
  /** partsFingerprint of the parts the editor loaded, so a save over newer labels is refused. */
  loaded: z.string().max(40).optional(),
  /** Each part's check mark as the editor has it (null: checked or never marked). Left out: marks follow the parts as before. */
  reviews: z.array(z.enum(["unclear", "disagree", "voice"]).nullable()).max(20_000).optional(),
});
export type SpeakerEdit = z.infer<typeof speakerEditSchema>;

/**
 * Saves who said each part, what each speaker is called and, when given, each
 * part's words. Speakers no part uses are dropped, and so are parts left empty.
 * Words the user fixed (a few words changed to a few others) go on their
 * word-fix list for later imports; returns how many fixes were new.
 */
export function saveSpeakerEdit(
  db: AppDatabase,
  docId: string,
  input: SpeakerEdit,
): number {
  const edit = speakerEditSchema.parse(input);
  const { doc, base, words } = transcriptRow(db, docId);
  const current = doc.speakers;
  if (!current) throw new SpeakerError("BAD_ASSIGNMENT");
  if (edit.loaded !== undefined && edit.loaded !== partsFingerprint(current.parts))
    throw new SpeakerError("CHANGED");
  const texts = edit.texts?.map(tidyPartText);
  if (texts ? texts.length !== edit.assign.length : current.parts.length !== edit.assign.length)
    throw new SpeakerError("BAD_ASSIGNMENT");
  const ids = new Set(edit.speakers.map((s) => s.id));
  if (!edit.assign.every((id) => ids.has(id)))
    throw new SpeakerError("BAD_ASSIGNMENT");
  if (edit.reviews && edit.reviews.length !== edit.assign.length)
    throw new SpeakerError("BAD_ASSIGNMENT");
  const edited = edit.assign.map((speaker, i) => ({
    speaker,
    text: texts?.[i] ?? current.parts[i]?.text ?? "",
    review: edit.reviews?.[i] ?? null,
  }));
  const kept = edited.filter((p) => p.text);
  const carried = carryMarks(
    current.parts,
    kept.map(({ speaker, text }) => ({ speaker, text })),
  );
  // The editor's marks win when it sent them: it knows which parts the user checked or split.
  const parts = edit.reviews
    ? carried.map(({ review: _, ...p }, i) => {
        const review = kept[i]?.review;
        return review ? { ...p, review } : p;
      })
    : carried;
  if (!parts.length) throw new SpeakerError("NO_TEXT");
  const textEdited =
    current.textEdited === true ||
    parts.length !== current.parts.length ||
    parts.some((p, i) => p.text !== current.parts[i]?.text);
  const used = new Set(parts.map((p) => p.speaker));
  const value: TranscriptSpeakers = {
    speakers: edit.speakers
      .filter((s) => used.has(s.id))
      .map((s, i) => ({ id: s.id, name: s.name || `Speaker ${i + 1}` })),
    parts,
    labeledBy: current.labeledBy,
    ...(textEdited ? { textEdited: true } : {}),
  };
  save(db, docId, base, value, words);
  // Learn word fixes part by part, where the parts still line up one to one.
  const fixes: WordFix[] = [];
  if (texts && parts.length === current.parts.length)
    parts.forEach((p, i) => {
      const before = current.parts[i]?.text;
      if (before !== undefined && before !== p.text) fixes.push(...learnFixes(before, p.text));
    });
  return fixes.length ? learnWordFixes(db, docId, doc.companyId, fixes) : 0;
}

/** Takes the speaker labels off and puts back the text as imported. */
export function clearSpeakers(db: AppDatabase, docId: string): void {
  const doc = db
    .select()
    .from(sourceDocuments)
    .where(eq(sourceDocuments.id, docId))
    .get();
  if (!doc) throw new SpeakerError("NOT_FOUND");
  if (!doc.speakers && doc.originalText === null) return;
  db.update(sourceDocuments)
    .set({
      speakers: null,
      parsedText: doc.originalText ?? doc.parsedText,
      originalText: null,
      // Sections point at speaker parts, which are gone now.
      sections: null,
    })
    .where(eq(sourceDocuments.id, docId))
    .run();
}
