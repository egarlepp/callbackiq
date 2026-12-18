import { eq } from "drizzle-orm";
import { parseDigestText, writeDigest, type DigestKind } from "../ai/brief-digest";
import type { ClaudeClient } from "../ai/client";
import type { AppDatabase } from "../db/client";
import { roles } from "../db/schema";
import { debriefSourceText, modeOf, questionsSourceText, researchSourceText, sourceHash, weightOf, type BriefDigests, type JobBriefInput } from "../jobs/brief";
import { JobError } from "./jobs";
import { jobBriefInput } from "./job-prep";

/*
 * The digests behind What Claude sees: which long sources need one, writing
 * them with Claude, and saving the user's own edits. Digests live on the job
 * (roles.brief_digests), keyed by source, each with a hash of the text it was
 * written from, so a changed source shows as out of date.
 */

export interface DigestTarget {
  key: string;
  kind: DigestKind;
  label: string;
  round: string | null;
  source: string;
}

/** Every source a digest can be written for, digest mode or not. */
export function digestTargets(input: JobBriefInput): DigestTarget[] {
  const out: DigestTarget[] = [];
  for (const d of input.debriefs) {
    const source = debriefSourceText(d);
    if (source) out.push({ key: `debrief:${d.roundId}`, kind: "debrief", label: `Debrief: ${d.round}`, round: d.round, source });
  }
  if (input.questions?.length) out.push({ key: "questions", kind: "questions", label: "Questions they asked", round: null, source: questionsSourceText(input.questions) });
  if (input.researchMarkdown?.trim()) out.push({ key: "research", kind: "research", label: "Company research", round: null, source: researchSourceText(input.researchMarkdown) });
  return out;
}

const SECTION_OF: Record<DigestKind, "debriefs" | "questions" | "research"> = { debrief: "debriefs", questions: "questions", research: "research" };

/** Sources in a switched-on digest section whose digest is missing or out of date. */
export function dueDigests(db: AppDatabase, roleId: string): DigestTarget[] {
  const input = jobBriefInput(db, roleId);
  if (!input) throw new JobError("JOB_NOT_FOUND");
  const stored = input.digests ?? {};
  return digestTargets(input).filter((t) => {
    const section = SECTION_OF[t.kind];
    if (weightOf(input.settings, input.excluded, section) === "off" || modeOf(input.settings, section) !== "digest") return false;
    return stored[t.key]?.sourceHash !== sourceHash(t.source);
  });
}

function saveDigests(db: AppDatabase, roleId: string, change: (current: BriefDigests) => BriefDigests): void {
  const row = db.select({ digests: roles.briefDigests }).from(roles).where(eq(roles.id, roleId)).get();
  if (!row) throw new JobError("JOB_NOT_FOUND");
  db.update(roles).set({ briefDigests: change(row.digests ?? {}) }).where(eq(roles.id, roleId)).run();
}

/**
 * Writes the due digests one by one (or only `keys`), saving each as it
 * comes back, so a failure part way keeps the ones already written.
 */
export async function writeBriefDigests(db: AppDatabase, client: ClaudeClient, roleId: string, keys?: readonly string[]): Promise<number> {
  const input = jobBriefInput(db, roleId);
  if (!input) throw new JobError("JOB_NOT_FOUND");
  const due = dueDigests(db, roleId).filter((t) => !keys || keys.includes(t.key));
  let written = 0;
  for (const t of due) {
    const { lines, model } = await writeDigest(client, { kind: t.kind, jobTitle: input.title, company: input.company, round: t.round, source: t.source });
    if (!lines.length) continue;
    saveDigests(db, roleId, (cur) => ({ ...cur, [t.key]: { lines, sourceHash: sourceHash(t.source), model, at: new Date().toISOString() } }));
    written++;
  }
  return written;
}

/** Saves the user's own wording of a digest ("Label: text" lines). An empty text removes the digest. */
export function saveDigestEdit(db: AppDatabase, roleId: string, key: string, text: string): void {
  const input = jobBriefInput(db, roleId);
  if (!input) throw new JobError("JOB_NOT_FOUND");
  const target = digestTargets(input).find((t) => t.key === key);
  if (!target) throw new JobError("JOB_NOT_FOUND");
  const lines = parseDigestText(text);
  saveDigests(db, roleId, (cur) => {
    const next = Object.fromEntries(Object.entries(cur).filter(([k]) => k !== key));
    if (lines.length) next[key] = { lines, sourceHash: sourceHash(target.source), model: cur[key]?.model ?? null, at: new Date().toISOString(), edited: true };
    return next;
  });
}
