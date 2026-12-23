import { and, desc, eq, ne } from "drizzle-orm";
import type { ClaudeClient } from "../ai/client";
import { MAX_INSIGHT_FACTS, personInsightsWithAi } from "../ai/person-insights";
import type { AppDatabase } from "../db/client";
import { companies, facts, interviewers, roundInterviewers } from "../db/schema";
import { PERSON_DETAIL_LABELS } from "../people/detail-kinds";
import { detailsForPeople } from "./person-details";

/* What the AI makes of an interviewer, kept with their LinkedIn summary. */

export class PersonInsightsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PersonInsightsError";
  }
}

/** Reads one person's saved summary into background lines, what they care about and common ground. */
export async function readPersonInsights(db: AppDatabase, client: ClaudeClient, personId: string, now: Date = new Date()): Promise<void> {
  const row = db.select({ p: interviewers, company: companies.name }).from(interviewers).leftJoin(companies, eq(interviewers.companyId, companies.id)).where(eq(interviewers.id, personId)).get();
  if (!row) throw new PersonInsightsError("That person is no longer in the app.");
  const { p } = row;
  if (!p.profile) throw new PersonInsightsError(`Add ${p.name}'s LinkedIn PDF first.`);
  const insights = await personInsightsWithAi(
    client,
    {
      name: p.name,
      role: p.interviewRole,
      title: p.title,
      company: row.company,
      profile: p.profile,
      // Personal details (family, plans, hobbies) stay on this computer.
      shared: (detailsForPeople(db, [p.id]).get(p.id) ?? []).filter((d) => d.kind !== "personal").map((d) => `${PERSON_DETAIL_LABELS[d.kind]}: ${d.detail}`),
      facts: db
        .select({ id: facts.id, text: facts.text })
        .from(facts)
        .where(and(eq(facts.verified, true), ne(facts.type, "recommendation")))
        .orderBy(desc(facts.createdAt))
        .limit(MAX_INSIGHT_FACTS)
        .all(),
    },
    now,
  );
  // The profile may have been replaced or removed while the model worked.
  const latest = db.select({ profile: interviewers.profile, at: interviewers.profileAt }).from(interviewers).where(eq(interviewers.id, personId)).get();
  if (!latest?.profile || latest.at?.getTime() !== p.profileAt?.getTime()) return;
  db.update(interviewers).set({ profile: { ...latest.profile, insights } }).where(eq(interviewers.id, personId)).run();
}

/** Reads everyone on an interview who has a LinkedIn summary, or just one of them. Returns how many were read. */
export async function readRoundInsights(db: AppDatabase, client: ClaudeClient, roundId: string, personId: string | null, now: Date = new Date()): Promise<number> {
  const ids = db
    .select({ id: interviewers.id, profile: interviewers.profile })
    .from(roundInterviewers)
    .innerJoin(interviewers, eq(roundInterviewers.interviewerId, interviewers.id))
    .where(eq(roundInterviewers.roundId, roundId))
    .all()
    .filter((x) => x.profile && (!personId || x.id === personId))
    .map((x) => x.id);
  if (!ids.length) throw new PersonInsightsError("Add their LinkedIn PDF first.");
  for (const id of ids) await readPersonInsights(db, client, id, now);
  return ids.length;
}

export const NO_INSIGHTS = "What they care about and common ground could not be read; use Read with AI on the interview page.";

/** After a LinkedIn PDF is read. The summary is already saved, so a failure here only leaves these lines out. */
export async function tryPersonInsights(db: AppDatabase, client: ClaudeClient, personId: string): Promise<boolean> {
  try {
    await readPersonInsights(db, client, personId);
    return true;
  } catch {
    return false;
  }
}
