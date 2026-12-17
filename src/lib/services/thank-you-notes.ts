import { noteDetails } from "./person-details";
import { and, asc, eq, inArray, isNotNull } from "drizzle-orm";
import { z } from "zod";
import type { ClaudeClient } from "../ai/client";
import { draftThankYou } from "../ai/thank-you";
import type { AppDatabase } from "../db/client";
import {
  companies,
  interviewRounds,
  interviewers,
  roles,
  roundInterviewers,
  type ThankYouDraft,
} from "../db/schema";
import { companyLook, type CompanyLook } from "../jobs/company-look";
import { interviewerDetail } from "./bank";
import { jobBriefText } from "./job-prep";
import { byWhen, JobError } from "./jobs";

/*
 * Thank-you notes. Each note belongs to one interview (interview_rounds.thank_you,
 * one per interviewer) and is never sent by the app: the user copies it into
 * their own mail and marks it sent. Drafting again replaces only notes that
 * are not marked sent, so a note that went out is never rewritten.
 */

export type ThankYouErrorCode = "NO_DEBRIEF" | "ALL_SENT" | "NOTE_NOT_FOUND";

const MESSAGES: Record<ThankYouErrorCode, string> = {
  NO_DEBRIEF:
    "Write or fill in the debrief first: the notes are drafted from what you discussed.",
  ALL_SENT:
    "Every interviewer's note is marked sent. Mark one as not sent to draft it again.",
  NOTE_NOT_FOUND: "That note no longer exists. Reload the page.",
};

export class ThankYouError extends Error {
  readonly code: ThankYouErrorCode;
  constructor(code: ThankYouErrorCode) {
    super(MESSAGES[code]);
    this.name = "ThankYouError";
    this.code = code;
  }
}

function roundRow(db: AppDatabase, roundId: string) {
  const round = db
    .select()
    .from(interviewRounds)
    .where(eq(interviewRounds.id, roundId))
    .get();
  if (!round) throw new JobError("ROUND_NOT_FOUND");
  return round;
}

interface PanelMember {
  id: string;
  name: string;
}

function roundPanel(db: AppDatabase, roundId: string): PanelMember[] {
  return db
    .select({ id: interviewers.id, name: interviewers.name })
    .from(roundInterviewers)
    .innerJoin(
      interviewers,
      eq(roundInterviewers.interviewerId, interviewers.id),
    )
    .where(eq(roundInterviewers.roundId, roundId))
    .orderBy(asc(interviewers.name))
    .all();
}

const sameName = (a: string, b: string) =>
  a.trim().toLowerCase() === b.trim().toLowerCase();

/** The interviewer a note is for: by id, or by name for notes drafted before ids were kept. */
function memberFor<M extends PanelMember>(
  note: ThankYouDraft,
  panel: readonly M[],
): M | undefined {
  return (
    (note.interviewerId
      ? panel.find((p) => p.id === note.interviewerId)
      : undefined) ?? panel.find((p) => sameName(p.name, note.to))
  );
}

/** Notes in panel order (people first, alphabetically), then any for people no longer on the panel. */
function inPanelOrder(
  notes: readonly ThankYouDraft[],
  panel: readonly PanelMember[],
): ThankYouDraft[] {
  const rank = (n: ThankYouDraft) => {
    const m = memberFor(n, panel);
    return m ? panel.indexOf(m) : panel.length;
  };
  return [...notes]
    .map((n, i) => ({ n, i }))
    .sort((a, b) => rank(a.n) - rank(b.n) || a.i - b.i)
    .map((x) => x.n);
}

const isSent = (n: ThankYouDraft) => Boolean(n.sentAt);

/** The lines each interviewer shared that the user let thank-you notes use. */
function sharedForNotes(db: AppDatabase, people: readonly { id: string; name: string }[]): { name: string; lines: string[] }[] {
  const lines = noteDetails(db, people.map((p) => p.id));
  return people.flatMap((p) => {
    const mine = lines.get(p.id);
    return mine?.length ? [{ name: p.name, lines: mine }] : [];
  });
}

/**
 * Drafts thank-you notes with Claude from the debrief (or, before it is
 * saved, Claude's debrief draft) and the job brief, one per interviewer who
 * has no note marked sent. Notes marked sent are kept as they are. Returns how
 * many notes were drafted.
 */
export async function writeThankYou(
  db: AppDatabase,
  client: ClaudeClient,
  roundId: string,
  now: Date = new Date(),
): Promise<number> {
  const round = roundRow(db, roundId);
  const source = round.debrief ?? round.debriefDraft;
  if (!source || !(source.topics.trim() || source.wentWell?.trim()))
    throw new ThankYouError("NO_DEBRIEF");
  const panel = roundPanel(db, roundId);
  const kept = (round.thankYou ?? []).filter(isSent);
  const targets = panel.filter(
    (p) => !kept.some((k) => memberFor(k, panel)?.id === p.id),
  );
  if (kept.length && !targets.length) throw new ThankYouError("ALL_SENT");
  const result = await draftThankYou(client, {
    roundName: round.name,
    date: round.date,
    interviewers: targets.map((p) => p.name),
    topics: source.topics,
    wentWell: source.wentWell ?? "",
    nextSteps: source.nextSteps,
    jobBrief: jobBriefText(db, round.roleId),
    shared: sharedForNotes(db, targets),
  });
  const fresh: ThankYouDraft[] = result.drafts.map((d) => ({
    ...d,
    interviewerId: targets.find((p) => sameName(p.name, d.to))?.id ?? null,
    sentAt: null,
  }));
  db.update(interviewRounds)
    .set({
      thankYou: inPanelOrder([...kept, ...fresh], panel),
      thankYouModel: result.model,
      thankYouAt: now,
    })
    .where(eq(interviewRounds.id, roundId))
    .run();
  return fresh.length;
}

/**
 * Adds a blank note for each interviewer who has none yet (or one addressed
 * to "Interviewer" when nobody is recorded), for writing a note by hand.
 * Returns how many were added.
 */
export function startThankYouNotes(
  db: AppDatabase,
  roundId: string,
  now: Date = new Date(),
): number {
  const round = roundRow(db, roundId);
  const panel = roundPanel(db, roundId);
  const notes = round.thankYou ?? [];
  const missing = panel.filter(
    (p) => !notes.some((n) => memberFor(n, panel)?.id === p.id),
  );
  const added: ThankYouDraft[] = missing.length
    ? missing.map((p) => ({
        to: p.name,
        subject: "Thank you",
        body: "",
        interviewerId: p.id,
        sentAt: null,
      }))
    : notes.length
      ? []
      : [
          {
            to: "Interviewer",
            subject: "Thank you",
            body: "",
            interviewerId: null,
            sentAt: null,
          },
        ];
  if (!added.length) return 0;
  db.update(interviewRounds)
    .set({
      thankYou: inPanelOrder([...notes, ...added], panel),
      thankYouAt: round.thankYouAt ?? now,
    })
    .where(eq(interviewRounds.id, roundId))
    .run();
  return added.length;
}

const editSchema = z.array(
  z.object({
    subject: z.string().trim().max(150),
    body: z.string().trim().max(3000),
  }),
);

/**
 * Saves the user's edits to a round's notes, matched by position. Who each
 * note is for and whether it was sent are kept from the stored note.
 */
export function saveThankYouEdits(
  db: AppDatabase,
  roundId: string,
  edits: readonly { subject: string; body: string }[],
): void {
  const round = roundRow(db, roundId);
  const notes = round.thankYou ?? [];
  const parsed = editSchema.parse(edits);
  if (parsed.length !== notes.length) throw new ThankYouError("NOTE_NOT_FOUND");
  db.update(interviewRounds)
    .set({
      thankYou: notes.map((n, i) => ({
        ...n,
        subject: parsed[i]?.subject ?? n.subject,
        body: parsed[i]?.body ?? n.body,
      })),
    })
    .where(eq(interviewRounds.id, roundId))
    .run();
}

function noteAt(
  db: AppDatabase,
  roundId: string,
  index: number,
): { notes: ThankYouDraft[]; note: ThankYouDraft } {
  const notes = roundRow(db, roundId).thankYou ?? [];
  const note = Number.isInteger(index) ? notes[index] : undefined;
  if (!note) throw new ThankYouError("NOTE_NOT_FOUND");
  return { notes, note };
}

/** Marks a note sent on `today` (YYYY-MM-DD), or back to a draft. Returns who it is for. */
export function setThankYouSent(
  db: AppDatabase,
  roundId: string,
  index: number,
  sent: boolean,
  today: string,
): string {
  const { notes, note } = noteAt(db, roundId, index);
  const next = notes.map((n, i) =>
    i === index ? { ...n, sentAt: sent ? today : null } : n,
  );
  db.update(interviewRounds)
    .set({ thankYou: next })
    .where(eq(interviewRounds.id, roundId))
    .run();
  return note.to;
}

/** Deletes one note. Returns who it was for. */
export function deleteThankYou(
  db: AppDatabase,
  roundId: string,
  index: number,
): string {
  const { notes, note } = noteAt(db, roundId, index);
  const next = notes.filter((_, i) => i !== index);
  db.update(interviewRounds)
    .set(
      next.length
        ? { thankYou: next }
        : { thankYou: null, thankYouAt: null, thankYouModel: null },
    )
    .where(eq(interviewRounds.id, roundId))
    .run();
  return note.to;
}

// ── All notes ───────────────────────────────────────────────────────────────

export interface ThankYouRow {
  roundId: string;
  roleId: string;
  /** Position of the note within its interview, as the edit forms number them. */
  index: number;
  companyId: string | null;
  company: string | null;
  look: CompanyLook;
  jobTitle: string;
  roundName: string;
  /** Position in the job's interviews by date, 1 = earliest, as on the job page. */
  roundNumber: number;
  date: string;
  time: string | null;
  to: string;
  /** "VP Sales · Hiring manager", when known. */
  toDetail: string | null;
  /** The recipient's record, when the note is to someone on the panel. */
  toPersonId: string | null;
  subject: string;
  body: string;
  sentAt: string | null;
  draftedAt: Date | null;
}

/** Every thank-you note across all jobs, newest interview first. */
export function thankYouIndex(db: AppDatabase): ThankYouRow[] {
  const rounds = db
    .select({
      round: interviewRounds,
      jobTitle: roles.title,
      companyId: companies.id,
      company: companies.name,
      icon: companies.icon,
      color: companies.color,
    })
    .from(interviewRounds)
    .innerJoin(roles, eq(interviewRounds.roleId, roles.id))
    .leftJoin(companies, eq(roles.companyId, companies.id))
    .where(isNotNull(interviewRounds.thankYou))
    .all()
    .filter((r) => r.round.thankYou?.length);
  if (!rounds.length) return [];

  const roleIds = [...new Set(rounds.map((r) => r.round.roleId))];
  const numbers = new Map<string, number>();
  const all = db
    .select({
      id: interviewRounds.id,
      roleId: interviewRounds.roleId,
      date: interviewRounds.date,
      time: interviewRounds.time,
    })
    .from(interviewRounds)
    .where(inArray(interviewRounds.roleId, roleIds))
    .all()
    .sort(byWhen);
  const seen = new Map<string, number>();
  for (const r of all) {
    const n = (seen.get(r.roleId) ?? 0) + 1;
    seen.set(r.roleId, n);
    numbers.set(r.id, n);
  }

  const roundIds = rounds.map((r) => r.round.id);
  const people = db
    .select({
      roundId: roundInterviewers.roundId,
      id: interviewers.id,
      name: interviewers.name,
      title: interviewers.title,
      role: interviewers.interviewRole,
      profile: interviewers.profile,
    })
    .from(roundInterviewers)
    .innerJoin(
      interviewers,
      eq(roundInterviewers.interviewerId, interviewers.id),
    )
    .where(and(inArray(roundInterviewers.roundId, roundIds)))
    .all();

  return rounds
    .flatMap(({ round, jobTitle, companyId, company, icon, color }) => {
      const panel = people.filter((p) => p.roundId === round.id);
      return (round.thankYou ?? []).map((note, index): ThankYouRow => {
        const who = memberFor(note, panel);
        return {
          roundId: round.id,
          roleId: round.roleId,
          index,
          companyId,
          company,
          look: companyLook(company ?? jobTitle, icon, color),
          jobTitle,
          roundName: round.name,
          roundNumber: numbers.get(round.id) ?? 1,
          date: round.date,
          time: round.time,
          to: note.to,
          toDetail: who
            ? interviewerDetail(who.title, who.role, who.profile)
            : null,
          toPersonId: who?.id ?? null,
          subject: note.subject,
          body: note.body,
          sentAt: note.sentAt ?? null,
          draftedAt: round.thankYouAt,
        };
      });
    })
    .sort((a, b) => byWhen(b, a) || a.index - b.index);
}

/** One interview's heading details for its thank-you page. */
export function thankYouRound(db: AppDatabase, roundId: string) {
  const row = db
    .select({
      round: interviewRounds,
      jobTitle: roles.title,
      company: companies.name,
      companyId: companies.id,
      icon: companies.icon,
      color: companies.color,
    })
    .from(interviewRounds)
    .innerJoin(roles, eq(interviewRounds.roleId, roles.id))
    .leftJoin(companies, eq(roles.companyId, companies.id))
    .where(eq(interviewRounds.id, roundId))
    .get();
  if (!row) return null;
  const panel = db
    .select({
      id: interviewers.id,
      name: interviewers.name,
      title: interviewers.title,
      role: interviewers.interviewRole,
      profile: interviewers.profile,
    })
    .from(roundInterviewers)
    .innerJoin(
      interviewers,
      eq(roundInterviewers.interviewerId, interviewers.id),
    )
    .where(eq(roundInterviewers.roundId, roundId))
    .orderBy(asc(interviewers.name))
    .all();
  const number =
    db
      .select({
        id: interviewRounds.id,
        date: interviewRounds.date,
        time: interviewRounds.time,
      })
      .from(interviewRounds)
      .where(eq(interviewRounds.roleId, row.round.roleId))
      .all()
      .sort(byWhen)
      .findIndex((r) => r.id === roundId) + 1;
  return {
    round: row.round,
    number,
    jobTitle: row.jobTitle,
    company: row.company,
    companyId: row.companyId,
    look: companyLook(row.company ?? row.jobTitle, row.icon, row.color),
    people: panel.map((p) => ({
      name: p.name,
      detail: interviewerDetail(p.title, p.role, p.profile),
    })),
  };
}

/** Who each note is for, with their title, in the order of the round's notes. */
export function noteRecipients(
  db: AppDatabase,
  roundId: string,
): (string | null)[] {
  const round = roundRow(db, roundId);
  const panel = db
    .select({
      id: interviewers.id,
      name: interviewers.name,
      title: interviewers.title,
      role: interviewers.interviewRole,
      profile: interviewers.profile,
    })
    .from(roundInterviewers)
    .innerJoin(
      interviewers,
      eq(roundInterviewers.interviewerId, interviewers.id),
    )
    .where(eq(roundInterviewers.roundId, roundId))
    .all();
  return (round.thankYou ?? []).map((n) => {
    const who = memberFor(n, panel);
    return who ? interviewerDetail(who.title, who.role, who.profile) : null;
  });
}
