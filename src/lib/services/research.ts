import { asc, desc, eq, inArray, isNotNull } from "drizzle-orm";
import { z } from "zod";
import type { ClaudeClient } from "../ai/client";
import { researchCompany } from "../ai/research-company";
import type { AppDatabase } from "../db/client";
import { companies, researchBriefs, roles, type BriefSource } from "../db/schema";
import { upsertCompany } from "./sources";

/*
 * Company research briefs. A brief is written only when the user asks, and
 * kept in the encrypted database with its sources and date, so the web is
 * not searched again until they ask for a fresh one.
 */

export type ResearchErrorCode = "COMPANY_NOT_FOUND";

export class ResearchError extends Error {
  readonly code: ResearchErrorCode;
  constructor(code: ResearchErrorCode) {
    super("That company no longer exists.");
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

/** Writes a fresh brief. Older briefs for the company are kept, newest shown first. */
export async function writeBrief(db: AppDatabase, client: ClaudeClient, companyId: string, roleId: string | null): Promise<string> {
  const company = db.select().from(companies).where(eq(companies.id, companyId)).get();
  if (!company) throw new ResearchError("COMPANY_NOT_FOUND");
  const role = roleId ? db.select({ id: roles.id, title: roles.title }).from(roles).where(eq(roles.id, roleId)).get() : undefined;
  const result = await researchCompany(client, { company: company.name, roleTitle: role?.title ?? null });
  const id = db
    .insert(researchBriefs)
    .values({
      companyId,
      roleId: role?.id ?? null,
      briefMarkdown: result.markdown,
      sources: result.sources,
      model: result.model,
      searchCount: result.searchCount,
      hq: result.hq,
    })
    .returning({ id: researchBriefs.id })
    .get().id;
  // Fills the company's HQ only while it is empty; one the user typed is never replaced.
  if (result.hq && !company.hq?.trim()) db.update(companies).set({ hq: result.hq }).where(eq(companies.id, companyId)).run();
  return id;
}

export function saveCompanyNotes(db: AppDatabase, companyId: string, notes: string): void {
  const trimmed = notes.replace(/\r\n/g, "\n").trim().slice(0, 20_000);
  db.update(companies).set({ notes: trimmed || null }).where(eq(companies.id, companyId)).run();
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
    .select({ companyId: researchBriefs.companyId, at: researchBriefs.fetchedAt })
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

export interface BriefView {
  id: string;
  markdown: string;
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
    .all()
    .map(({ brief: b, roleTitle }) => ({
      id: b.id,
      markdown: b.briefMarkdown,
      // Rows written before sources carried a cited flag count as cited.
      sources: b.sources.map((s) => ({ ...s, cited: s.cited ?? true })),
      model: b.model,
      searchCount: b.searchCount,
      hq: b.hq,
      roleTitle,
      fetchedAt: b.fetchedAt,
    }));
  return {
    company: { id: company.id, name: company.name, notes: company.notes },
    roles: db.select({ id: roles.id, title: roles.title }).from(roles).where(eq(roles.companyId, companyId)).orderBy(asc(roles.title)).all(),
    briefs,
  };
}
