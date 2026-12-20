import { and, asc, desc, eq, inArray, isNotNull } from "drizzle-orm";
import { z } from "zod";
import type { ClaudeClient } from "../ai/client";
import { mergeSources, researchCompany, researchDetails, researchMore, type ResearchExtras } from "../ai/research-company";
import { detailsToFill, readDetails, type ResearchDetails } from "../companies/company-details";
import type { AppDatabase } from "../db/client";
import { companies, researchBriefAdditions, researchBriefs, roles, type BriefSource } from "../db/schema";
import { companySections, type CompanySections } from "../research/brief-picks";
import { BRIEF_TOPICS, isBriefTopic, phraseHeading } from "../research/brief-topics";
import { upsertCompany } from "./sources";

/*
 * Company research briefs. A brief is written only when the user asks, and
 * kept in the encrypted database with its sources and date, so the web is
 * not searched again until they ask for a fresh one.
 */

export type ResearchErrorCode = "COMPANY_NOT_FOUND" | "BRIEF_NOT_FOUND" | "NOTHING_TO_RESEARCH";

const RESEARCH_MESSAGES: Record<ResearchErrorCode, string> = {
  COMPANY_NOT_FOUND: "That company no longer exists.",
  BRIEF_NOT_FOUND: "That research brief no longer exists. Write a fresh one first.",
  NOTHING_TO_RESEARCH: "Pick a topic or type something to search for.",
};

export class ResearchError extends Error {
  readonly code: ResearchErrorCode;
  constructor(code: ResearchErrorCode) {
    super(RESEARCH_MESSAGES[code]);
    this.name = "ResearchError";
    this.code = code;
  }
}

export const companyNameSchema = z.string().trim().min(1, "Enter the company's name").max(120);

export function addCompany(db: AppDatabase, name: string): string {
  const id = upsertCompany(db, companyNameSchema.parse(name));
  if (!id) throw new ResearchError("COMPANY_NOT_FOUND");
  return id;
}

/**
 * Writes a fresh brief, with any extra topics and search phrase as extra
 * sections. Older briefs for the company are kept, newest shown first. The
 * About card details it finds fill only the company's empty ones; a detail
 * the user typed is never replaced (the company page offers the difference).
 */
export async function writeBrief(db: AppDatabase, client: ClaudeClient, companyId: string, roleId: string | null, extras?: ResearchExtras): Promise<string> {
  const company = db.select().from(companies).where(eq(companies.id, companyId)).get();
  if (!company) throw new ResearchError("COMPANY_NOT_FOUND");
  const role = roleId ? db.select({ id: roles.id, title: roles.title }).from(roles).where(eq(roles.id, roleId)).get() : undefined;
  const result = await researchCompany(client, {
    company: company.name,
    roleTitle: role?.title ?? null,
    extras,
  });
  return db.transaction((tx) => {
    const id = tx
      .insert(researchBriefs)
      .values({
        companyId,
        roleId: role?.id ?? null,
        briefMarkdown: result.markdown,
        sources: result.sources,
        model: result.model,
        searchCount: result.searchCount,
        hq: result.hq,
        details: { ...result.details },
      })
      .returning({ id: researchBriefs.id })
      .get().id;
    // Read again: the user may have edited the company during the minute the research took.
    const now = tx.select().from(companies).where(eq(companies.id, companyId)).get();
    if (now) {
      const fill = detailsToFill(now, result.details);
      tx.update(companies)
        .set({ ...fill, foundDetails: { ...result.details }, foundDetailsAt: new Date() })
        .where(eq(companies.id, companyId))
        .run();
    }
    return id;
  });
}

/**
 * Looks up only the About card details (a few web searches, no brief) and
 * fills the company's empty ones, like a brief does. For companies whose brief
 * was written before briefs carried details, or to refresh them.
 */
export async function fillCompanyDetails(db: AppDatabase, client: ClaudeClient, companyId: string): Promise<number> {
  const company = db.select({ name: companies.name }).from(companies).where(eq(companies.id, companyId)).get();
  if (!company) throw new ResearchError("COMPANY_NOT_FOUND");
  const { details } = await researchDetails(client, company.name);
  const now = db.select().from(companies).where(eq(companies.id, companyId)).get();
  if (!now) throw new ResearchError("COMPANY_NOT_FOUND");
  const fill = detailsToFill(now, details);
  db.update(companies)
    .set({ ...fill, foundDetails: { ...details }, foundDetailsAt: new Date() })
    .where(eq(companies.id, companyId))
    .run();
  return Object.keys(fill).length;
}

/** Researches extra topics and a phrase and adds them to a brief as extra sections. */
export async function addToBrief(db: AppDatabase, client: ClaudeClient, companyId: string, briefId: string, extras: ResearchExtras): Promise<string> {
  if (extras.topics.length === 0 && !extras.phrase) throw new ResearchError("NOTHING_TO_RESEARCH");
  const brief = db
    .select({ id: researchBriefs.id, roleId: researchBriefs.roleId })
    .from(researchBriefs)
    .where(and(eq(researchBriefs.id, briefId), eq(researchBriefs.companyId, companyId)))
    .get();
  if (!brief) throw new ResearchError("BRIEF_NOT_FOUND");
  const company = db.select({ name: companies.name }).from(companies).where(eq(companies.id, companyId)).get();
  if (!company) throw new ResearchError("COMPANY_NOT_FOUND");
  const role = brief.roleId ? db.select({ title: roles.title }).from(roles).where(eq(roles.id, brief.roleId)).get() : undefined;
  const result = await researchMore(client, {
    company: company.name,
    roleTitle: role?.title ?? null,
    extras,
  });
  // The brief may have been deleted while the search ran; the addition goes with it.
  if (!db.select({ id: researchBriefs.id }).from(researchBriefs).where(eq(researchBriefs.id, briefId)).get()) throw new ResearchError("BRIEF_NOT_FOUND");
  return db
    .insert(researchBriefAdditions)
    .values({
      briefId,
      topics: [...extras.topics],
      phrase: extras.phrase,
      markdown: result.markdown,
      sources: result.sources,
      model: result.model,
      searchCount: result.searchCount,
    })
    .returning({ id: researchBriefAdditions.id })
    .get().id;
}

export function deleteBriefAddition(db: AppDatabase, companyId: string, additionId: string): void {
  const row = db
    .select({ id: researchBriefAdditions.id })
    .from(researchBriefAdditions)
    .innerJoin(researchBriefs, eq(researchBriefAdditions.briefId, researchBriefs.id))
    .where(and(eq(researchBriefAdditions.id, additionId), eq(researchBriefs.companyId, companyId)))
    .get();
  if (row) db.delete(researchBriefAdditions).where(eq(researchBriefAdditions.id, additionId)).run();
}

export function saveCompanyNotes(db: AppDatabase, companyId: string, notes: string): void {
  const trimmed = notes.replace(/\r\n/g, "\n").trim().slice(0, 20_000);
  db.update(companies)
    .set({ notes: trimmed || null })
    .where(eq(companies.id, companyId))
    .run();
}

export function deleteBrief(db: AppDatabase, briefId: string): void {
  db.delete(researchBriefs).where(eq(researchBriefs.id, briefId)).run();
}

export interface CompanySummary {
  id: string;
  name: string;
  roles: string[];
  lastBriefAt: Date | null;
  hasNotes: boolean;
}

export function listResearchCompanies(db: AppDatabase): CompanySummary[] {
  const rows = db.select().from(companies).orderBy(asc(companies.name)).all();
  if (rows.length === 0) return [];
  const ids = rows.map((c) => c.id);
  const latest = new Map<string, Date>();
  for (const b of db
    .select({
      companyId: researchBriefs.companyId,
      at: researchBriefs.fetchedAt,
    })
    .from(researchBriefs)
    .where(inArray(researchBriefs.companyId, ids))
    .orderBy(desc(researchBriefs.fetchedAt))
    .all()) {
    if (!latest.has(b.companyId)) latest.set(b.companyId, b.at);
  }
  const roleNames = new Map<string, string[]>();
  for (const r of db.select({ companyId: roles.companyId, title: roles.title }).from(roles).where(isNotNull(roles.companyId)).all()) {
    if (r.companyId) roleNames.set(r.companyId, [...(roleNames.get(r.companyId) ?? []), r.title]);
  }
  return rows.map((c) => ({
    id: c.id,
    name: c.name,
    roles: roleNames.get(c.id) ?? [],
    lastBriefAt: latest.get(c.id) ?? null,
    hasNotes: Boolean(c.notes?.trim()),
  }));
}

export interface BriefAdditionView {
  id: string;
  /** What was asked: topic labels and the phrase's heading. */
  asked: string[];
  markdown: string;
  sources: BriefSource[];
  searchCount: number | null;
  createdAt: Date;
}

export interface BriefView {
  id: string;
  markdown: string;
  /** Research added later, oldest first. */
  additions: BriefAdditionView[];
  /** The brief's own sources and its additions', without duplicates. */
  allSources: BriefSource[];
  /** Every About card detail the brief found (only the HQ on briefs from before details). */
  details: ResearchDetails;
  sources: BriefSource[];
  model: string | null;
  searchCount: number | null;
  /** The headquarters this brief's searches found. */
  hq: string | null;
  roleTitle: string | null;
  fetchedAt: Date;
}

export interface CompanyResearch {
  company: { id: string; name: string; notes: string | null };
  roles: { id: string; title: string }[];
  briefs: BriefView[];
}

export function getCompanyResearch(db: AppDatabase, companyId: string): CompanyResearch | null {
  const company = db.select().from(companies).where(eq(companies.id, companyId)).get();
  if (!company) return null;
  const briefs = db
    .select({ brief: researchBriefs, roleTitle: roles.title })
    .from(researchBriefs)
    .leftJoin(roles, eq(researchBriefs.roleId, roles.id))
    .where(eq(researchBriefs.companyId, companyId))
    .orderBy(desc(researchBriefs.fetchedAt))
    .all();
  const additions = briefAdditions(
    db,
    briefs.map((b) => b.brief.id),
  );
  const views = briefs.map(({ brief: b, roleTitle }) => {
    // Rows written before sources carried a cited flag count as cited.
    const sources = b.sources.map((s) => ({ ...s, cited: s.cited ?? true }));
    const added = additions.get(b.id) ?? [];
    return {
      id: b.id,
      markdown: b.briefMarkdown,
      additions: added,
      allSources: mergeSources(
        [...sources, ...added.flatMap((a) => a.sources)].filter((x) => x.cited),
        [...sources, ...added.flatMap((a) => a.sources)].filter((x) => !x.cited),
        80,
      ),
      details: readDetails(b.details, b.hq),
      sources,
      model: b.model,
      searchCount: b.searchCount,
      hq: b.hq,
      roleTitle,
      fetchedAt: b.fetchedAt,
    };
  });
  return {
    company: { id: company.id, name: company.name, notes: company.notes },
    roles: db.select({ id: roles.id, title: roles.title }).from(roles).where(eq(roles.companyId, companyId)).orderBy(asc(roles.title)).all(),
    briefs: views,
  };
}

/** Each brief's additions, oldest first. */
function briefAdditions(db: AppDatabase, briefIds: string[]): Map<string, BriefAdditionView[]> {
  const out = new Map<string, BriefAdditionView[]>();
  if (briefIds.length === 0) return out;
  for (const a of db
    .select()
    .from(researchBriefAdditions)
    .where(inArray(researchBriefAdditions.briefId, briefIds))
    .orderBy(asc(researchBriefAdditions.createdAt))
    .all()) {
    const view: BriefAdditionView = {
      id: a.id,
      asked: [...a.topics.filter(isBriefTopic).map((t) => BRIEF_TOPICS[t].label), ...(a.phrase ? [phraseHeading(a.phrase)] : [])],
      markdown: a.markdown,
      sources: a.sources.map((s) => ({ ...s, cited: s.cited ?? true })),
      searchCount: a.searchCount,
      createdAt: a.createdAt,
    };
    out.set(a.briefId, [...(out.get(a.briefId) ?? []), view]);
  }
  return out;
}

const addedFmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });

/** How a section Dig deeper added is marked wherever it shows. */
export function addedNote(at: Date): string {
  return `Added ${addedFmt.format(at)}`;
}

/** The company's newest brief with what Dig deeper added to it, oldest first; null when there is no brief. */
export interface LatestBrief {
  id: string;
  markdown: string;
  fetchedAt: Date;
  sources: BriefSource[];
  additions: BriefAdditionView[];
}

export function latestBrief(db: AppDatabase, companyId: string | null): LatestBrief | null {
  if (!companyId) return null;
  const brief = db.select().from(researchBriefs).where(eq(researchBriefs.companyId, companyId)).orderBy(desc(researchBriefs.fetchedAt)).get();
  if (!brief) return null;
  return {
    id: brief.id,
    markdown: brief.briefMarkdown,
    fetchedAt: brief.fetchedAt,
    sources: brief.sources.map((s) => ({ ...s, cited: s.cited ?? true })),
    additions: briefAdditions(db, [brief.id]).get(brief.id) ?? [],
  };
}

/** A brief's sections, its own and the added ones, as a job chooses among them. */
export function latestBriefSections(brief: LatestBrief): CompanySections {
  return companySections(
    brief.markdown,
    brief.additions.map((a) => ({ markdown: a.markdown, note: addedNote(a.createdAt) })),
  );
}
