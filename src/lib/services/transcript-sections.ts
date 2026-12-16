import { and, asc, eq, isNotNull } from "drizzle-orm";
import type { ClaudeClient } from "../ai/client";
import { splitSections } from "../ai/transcript-sections";
import type { AppDatabase } from "../db/client";
import { calendarLinks, hiringSteps, interviewRounds, type RunOfShowSegment, sourceDocuments, type TranscriptSections } from "../db/schema";
import { partsFingerprint } from "../ingest/speaker-edits";
import { compareRunOfShow, sectionViews, type SectionView, type ShowRow } from "../ingest/transcript-sections";
import { transcriptTimes } from "../ingest/transcript-times";
import { type CallLength, callLengthOf } from "../jobs/call-length";
import { defaultRunOfShow } from "../jobs/run-of-show";

/*
 * The run of show a call actually had. Claude splits a labelled transcript
 * into its sections and matches each to the plan for the interview; the
 * interview page and Who said what show the plan beside what happened.
 */

export type SectionsErrorCode = "NOT_FOUND" | "NOT_LABELLED" | "CHANGED";

const MESSAGES: Record<SectionsErrorCode, string> = {
  NOT_FOUND: "That transcript no longer exists.",
  NOT_LABELLED: "Label who said what first: the sections are made from the labelled transcript.",
  CHANGED: "The transcript changed while Claude was reading it. Run it again.",
};

export class SectionsError extends Error {
  readonly code: SectionsErrorCode;
  constructor(code: SectionsErrorCode) {
    super(MESSAGES[code]);
    this.name = "SectionsError";
    this.code = code;
  }
}

/** The run of show for an interview: the user's plan, else the one suggested from its name. */
export function plannedRunOfShow(db: AppDatabase, roundId: string | null): { round: string | null; planned: RunOfShowSegment[] } {
  if (!roundId) return { round: null, planned: [] };
  const round = db.select({ name: interviewRounds.name, runOfShow: interviewRounds.runOfShow }).from(interviewRounds).where(eq(interviewRounds.id, roundId)).get();
  if (!round) return { round: null, planned: [] };
  return { round: round.name, planned: round.runOfShow?.length ? round.runOfShow : defaultRunOfShow(round.name) };
}

/**
 * How long an interview's call is: the length from its calendar invite or the
 * one typed when it was booked, else the minutes planned for its round, else
 * its run of show's total. Null with none of them.
 */
export function callLength(db: AppDatabase, roundId: string | null): CallLength | null {
  if (!roundId) return null;
  const round = db.select({ minutes: interviewRounds.durationMinutes }).from(interviewRounds).where(eq(interviewRounds.id, roundId)).get();
  if (!round) return null;
  const link = db.select({ start: calendarLinks.start, end: calendarLinks.end }).from(calendarLinks).where(eq(calendarLinks.roundId, roundId)).get();
  const fromInvite = Boolean(link?.end && round.minutes !== null && Math.round((link.end.getTime() - link.start.getTime()) / 60_000) === round.minutes);
  const step = db.select({ minutes: hiringSteps.minutes }).from(hiringSteps).where(eq(hiringSteps.interviewRoundId, roundId)).get();
  const planMinutes = plannedRunOfShow(db, roundId).planned.reduce((n, s) => n + s.minutes, 0);
  return callLengthOf(round.minutes ?? step?.minutes ?? null, fromInvite, planMinutes);
}

function labelledDoc(db: AppDatabase, docId: string) {
  const doc = db.select().from(sourceDocuments).where(eq(sourceDocuments.id, docId)).get();
  if (!doc || doc.kind !== "transcript") throw new SectionsError("NOT_FOUND");
  if (!doc.speakers?.parts.length) throw new SectionsError("NOT_LABELLED");
  return { doc, speakers: doc.speakers };
}

/** Has Claude split the call into its sections against the plan. Returns how many sections it found. */
export async function splitTranscriptSections(db: AppDatabase, client: ClaudeClient, docId: string): Promise<number> {
  const { doc, speakers } = labelledDoc(db, docId);
  const partsKey = partsFingerprint(speakers.parts);
  const { round, planned } = plannedRunOfShow(db, doc.roundId);
  const names = new Map(speakers.speakers.map((s) => [s.id, s.name]));
  const times = transcriptTimes(speakers.parts);
  const sections = await splitSections(client, {
    parts: speakers.parts.map((p) => ({ name: names.get(p.speaker) ?? "", text: p.text })),
    startMs: times.startMs,
    exact: times.exact,
    planned,
    round,
  });
  const now = labelledDoc(db, docId);
  if (partsFingerprint(now.speakers.parts) !== partsKey) throw new SectionsError("CHANGED");
  const value: TranscriptSections = { planned, sections, partsKey, createdAt: new Date().toISOString() };
  db.update(sourceDocuments).set({ sections: value }).where(eq(sourceDocuments.id, docId)).run();
  return sections.length;
}

export interface TranscriptShow {
  docId: string;
  title: string;
  /** Who said what is set, so the call can be split. */
  labelled: boolean;
  /** Null until Claude has split the call. */
  sections: SectionView[] | null;
  rows: ShowRow[];
  plannedMinutes: number;
  actualMinutes: number;
  /** Minutes the call ran past its length. */
  overtimeMinutes: number;
  /** When the call's slot ended, in ms into the transcript; null with no length and no plan. */
  slotEndMs: number | null;
  /** The length over time is measured against, and where it came from. */
  call: CallLength | null;
  /** Times came from a recording rather than the word count. */
  exact: boolean;
  /** The speaker parts changed after the call was split, so sections may sit a little off. */
  outdated: boolean;
  /** The plan changed after the call was split. */
  planChanged: boolean;
}

/** A transcript's sections set beside the plan they were compared with. */
export function transcriptShow(
  doc: Pick<typeof sourceDocuments.$inferSelect, "id" | "title" | "speakers" | "sections">,
  currentPlan: readonly RunOfShowSegment[] | null = null,
  call: CallLength | null = null,
): TranscriptShow {
  const parts = doc.speakers?.parts ?? [];
  const base = { docId: doc.id, title: doc.title, labelled: parts.length > 0 };
  if (!doc.sections || !parts.length) {
    return { ...base, sections: null, rows: [], plannedMinutes: 0, actualMinutes: 0, overtimeMinutes: 0, slotEndMs: null, call, exact: transcriptTimes(parts).exact, outdated: false, planChanged: false };
  }
  const { views, exact } = sectionViews(doc.sections.sections, parts);
  // A booked length wins; with none, the plan the call was split against stands in.
  const booked = call && call.source !== "plan" ? call : null;
  const compared = compareRunOfShow(doc.sections.planned, views, booked?.minutes ?? null);
  const planTotal = doc.sections.planned.reduce((n, s) => n + s.minutes, 0);
  return {
    ...base,
    sections: views,
    ...compared,
    call: booked ?? (planTotal > 0 ? { minutes: planTotal, source: "plan" } : null),
    exact,
    outdated: partsFingerprint(parts) !== doc.sections.partsKey,
    planChanged: currentPlan !== null && JSON.stringify(currentPlan) !== JSON.stringify(doc.sections.planned),
  };
}

/** Every transcript filed under an interview, with its sections against the plan. */
export function roundShows(db: AppDatabase, roundId: string): TranscriptShow[] {
  const { planned } = plannedRunOfShow(db, roundId);
  const call = callLength(db, roundId);
  return db
    .select({ id: sourceDocuments.id, title: sourceDocuments.title, speakers: sourceDocuments.speakers, sections: sourceDocuments.sections })
    .from(sourceDocuments)
    .where(and(eq(sourceDocuments.roundId, roundId), eq(sourceDocuments.kind, "transcript"), isNotNull(sourceDocuments.parsedText)))
    .orderBy(asc(sourceDocuments.createdAt))
    .all()
    .map((d) => transcriptShow(d, planned, call));
}
