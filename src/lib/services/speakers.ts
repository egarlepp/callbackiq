import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import type { ClaudeClient } from "../ai/client";
import { labelSpeakers } from "../ai/label-speakers";
import type { AppDatabase } from "../db/client";
import {
  interviewers,
  roundInterviewers,
  sourceDocuments,
  type TranscriptSpeakers,
} from "../db/schema";
import {
  CANDIDATE_NAME,
  manualSpeakers,
  renderSpeakers,
  sameWords,
  splitSentences,
} from "../ingest/transcript-speakers";

/*
 * Speaker labels on an imported transcript. Claude can label who said what, or
 * the user can name speakers by hand; either way the source's text is rebuilt
 * from the transcript's own words with names at each turn, and the text as
 * imported is kept so the labels can be undone.
 */

export type SpeakerErrorCode =
  | "NOT_FOUND"
  | "NOT_TRANSCRIPT"
  | "NO_TEXT"
  | "CHANGED"
  | "BAD_ASSIGNMENT";

const MESSAGES: Record<SpeakerErrorCode, string> = {
  NOT_FOUND: "That source no longer exists.",
  NOT_TRANSCRIPT: "Speaker labels are for interview transcripts.",
  NO_TEXT: "This source has no text to label.",
  CHANGED:
    "The transcript changed while the labels were being made. Try again.",
  BAD_ASSIGNMENT:
    "Those speaker changes could not be saved. Reload the page and try again.",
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
  return { doc, base };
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

function save(
  db: AppDatabase,
  docId: string,
  base: string,
  value: TranscriptSpeakers,
): void {
  if (!sameWords(base, value)) throw new SpeakerError("CHANGED");
  db.update(sourceDocuments)
    .set({
      speakers: value,
      originalText: base,
      parsedText: renderSpeakers(value),
    })
    .where(eq(sourceDocuments.id, docId))
    .run();
}

/** Has Claude label who said what. Returns how many speakers it found. */
export async function labelTranscriptSpeakers(
  db: AppDatabase,
  client: ClaudeClient,
  docId: string,
): Promise<number> {
  const { base } = transcriptRow(db, docId);
  // The interview's panel and the names typed at import, not everyone at the company.
  const names = speakerNameChoices(db, docId, { company: false }).filter(
    (n) => n !== CANDIDATE_NAME,
  );
  const value = await labelSpeakers(client, {
    sentences: splitSentences(base),
    names: names.slice(0, 20),
  });
  // The text may have been edited or labelled by hand while Claude worked.
  const now = transcriptRow(db, docId);
  if (now.base !== base) throw new SpeakerError("CHANGED");
  save(db, docId, base, value);
  return value.speakers.length;
}

/** Starts naming speakers by hand: the transcript in short paragraphs, all by "Speaker 1". */
export function startManualSpeakers(db: AppDatabase, docId: string): void {
  const { base } = transcriptRow(db, docId);
  save(db, docId, base, manualSpeakers(base));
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
  /** The speaker of each part, in order; the parts' words come from the stored labels, never the browser. */
  assign: z.array(z.string().regex(/^s\d{1,3}$/)).max(20_000),
});
export type SpeakerEdit = z.infer<typeof speakerEditSchema>;

/** Saves who said each part and what each speaker is called. Speakers no part uses are dropped. */
export function saveSpeakerEdit(
  db: AppDatabase,
  docId: string,
  input: SpeakerEdit,
): void {
  const edit = speakerEditSchema.parse(input);
  const { doc, base } = transcriptRow(db, docId);
  const current = doc.speakers;
  if (!current || current.parts.length !== edit.assign.length)
    throw new SpeakerError("BAD_ASSIGNMENT");
  const ids = new Set(edit.speakers.map((s) => s.id));
  if (!edit.assign.every((id) => ids.has(id)))
    throw new SpeakerError("BAD_ASSIGNMENT");
  const used = new Set(edit.assign);
  const value: TranscriptSpeakers = {
    speakers: edit.speakers
      .filter((s) => used.has(s.id))
      .map((s, i) => ({ id: s.id, name: s.name || `Speaker ${i + 1}` })),
    parts: current.parts.map((p, i) => ({
      speaker: edit.assign[i] ?? p.speaker,
      text: p.text,
    })),
    labeledBy: current.labeledBy,
  };
  save(db, docId, base, value);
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
    })
    .where(eq(sourceDocuments.id, docId))
    .run();
}
