import { eq } from "drizzle-orm";
import { AiError, type ClaudeClient } from "../ai/client";
import { extractFacts, type ExtractedFact } from "../ai/extract-facts";
import type { UnlockedContext } from "../app/runtime";
import { sourceDocuments, type FactType } from "../db/schema";
import { linkedInProfileToMarkdown, profileFilesOnly, readLinkedInExport, type LinkedInProfile } from "../ingest/linkedin";
import { extractDocumentText } from "../ingest/parse";
import type { DedupeCandidate } from "./fact-dedupe";
import { addImportedFacts } from "./fact-import";
import { storeProfileDocument } from "./sources";

/*
 * LinkedIn import for the Profile page. Two inputs:
 *  - the data export ZIP: read on this computer into facts, one per role,
 *    degree, certificate, skill and so on. Only the free-text parts (job
 *    descriptions and the About section) go to Claude, and only when the user
 *    ticks the box; otherwise each line of a description becomes a fact.
 *  - the profile PDF from "Save to PDF": unstructured text, so Claude reads it
 *    like a CV, after contact details are stripped.
 * Every fact lands unverified, so nothing can be cited until the user checks
 * it. Facts already in the profile word for word are skipped; similar ones are
 * added and flagged for the user to decide (src/lib/services/fact-import.ts).
 */

export interface LinkedInImportResult {
  docId: string;
  added: number;
  /** Already in the profile word for word: not added. */
  skipped: number;
  /** Added, flagged as similar to a fact already there. */
  similar: number;
  /** Claude was asked to split descriptions but failed; descriptions were split by line instead. */
  claudeFailed: boolean;
}

export interface FactCandidate extends DedupeCandidate {
  sourceQuote: string;
}

/** The limit the fact editor allows; longer recommendation quotes are cut with an ellipsis. */
const MAX_FACT_CHARS = 1000;
const clip = (s: string, max = MAX_FACT_CHARS) => (s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`);
const span = (from: string, to: string, open = "present") => [from, to || (from ? open : "")].filter(Boolean).join(" to ");
const join = (parts: string[], sep = ", ") => parts.filter((p) => p.trim()).join(sep);

/** Splits a job description into its lines and bullets. Short fragments are dropped. */
export function descriptionLines(description: string): string[] {
  return description
    .split(/\r?\n|(?:^|\s)[•▪◦·]\s+/)
    .map((l) => l.replace(/^\s*(?:[-*–—•▪◦·]|\d+[.)])\s+/, "").trim())
    .filter((l) => l.length >= 15);
}

/**
 * Facts from the structured parts of the export, built without Claude. With
 * includeFreeText, job descriptions and the About section are split by line;
 * without it they are left for Claude.
 */
export function linkedInCandidates(p: LinkedInProfile, opts: { includeFreeText: boolean }): FactCandidate[] {
  const out: FactCandidate[] = [];
  const push = (type: FactType, text: string, sourceQuote: string, keys?: string[]) => {
    if (text.trim().length >= 3) out.push({ type, text: clip(text.trim()), sourceQuote: clip(sourceQuote.trim(), 2000), keys });
  };

  if (p.headline) push("other", `LinkedIn headline: ${p.headline}`, p.headline);
  for (const x of p.positions) {
    const role = join([x.title, x.company], " at ");
    const when = span(x.startedOn, x.finishedOn);
    push("role", `${role}${when ? `, ${when}` : ""}${x.location ? ` (${x.location})` : ""}.`, join([x.title, x.company, when, x.location], " · "), [x.title, x.company]);
    if (opts.includeFreeText) {
      for (const line of descriptionLines(x.description)) {
        push(/\d/.test(line) ? "metric" : "achievement", `At ${x.company || "this employer"}${x.title ? `, as ${x.title}` : ""}: ${line}`, line);
      }
    }
  }
  if (opts.includeFreeText) {
    for (const para of p.summary.split(/\n\s*\n/).map((s) => s.trim()).filter((s) => s.length >= 15)) {
      push("other", `From the LinkedIn About section: ${para}`, para);
    }
  }
  for (const e of p.education) {
    const when = span(e.start, e.end, "");
    push("education", `${join([e.degree, e.school])}${when ? ` (${when})` : ""}.`, join([e.degree, e.school, when], " · "), [e.degree, e.school]);
  }
  for (const c of p.certifications) {
    push("education", `Certification: ${c.name}${c.authority ? `, issued by ${c.authority}` : ""}${c.startedOn ? ` (${c.startedOn})` : ""}.`, join([c.name, c.authority, c.startedOn], " · "), [c.name]);
  }
  for (const s of p.skills) push("skill", `Skill: ${s}`, s, [s]);
  for (const l of p.languages) push("skill", `Language: ${l.name}${l.proficiency ? ` (${l.proficiency})` : ""}`, join([l.name, l.proficiency], " · "), [l.name]);
  for (const h of p.honors) push("other", `Honor: ${h.title}${h.issuedOn ? ` (${h.issuedOn})` : ""}${h.description ? `. ${h.description}` : ""}`, join([h.title, h.issuedOn, h.description], " · "), [h.title]);
  for (const x of p.projects) {
    const when = span(x.startedOn, x.finishedOn, "");
    push("other", `Project: ${x.title}${when ? ` (${when})` : ""}${x.description ? `. ${x.description}` : ""}`, join([x.title, when, x.description], " · "), [x.title]);
  }
  for (const v of p.volunteering) {
    const when = span(v.startedOn, v.finishedOn);
    push("other", `Volunteer${v.role ? ` ${v.role}` : ""} at ${v.organization}${when ? `, ${when}` : ""}.`, join([v.role, v.organization, when], " · "), [v.organization]);
  }
  for (const r of p.recommendations) {
    // Someone else's words: kept as an attributed quote, never as a claim in the user's voice.
    const who = join([r.author, join([r.jobTitle, r.company], " at ")]);
    const head = `${who} wrote in a LinkedIn recommendation${r.date ? ` (${r.date.split(" ")[0]})` : ""}: "`;
    push("recommendation", `${head}${clip(r.text, MAX_FACT_CHARS - head.length - 1)}"`, r.text, [r.author, r.text.split(/\s+/).slice(0, 8).join(" ")]);
  }
  return out;
}

/** The free-text parts of the export, laid out so Claude knows which role each line belongs to. */
export function linkedInFreeText(p: LinkedInProfile): string {
  const parts: string[] = [];
  if (p.summary) parts.push(`## About\n${p.summary}`);
  for (const x of p.positions) {
    if (!x.description) continue;
    parts.push(`## ${join([x.title, x.company], " at ")} (${span(x.startedOn, x.finishedOn)})\n${x.description}`);
  }
  return parts.join("\n\n");
}

/** Removes email addresses, phone numbers and web links before profile text leaves this computer. */
export function redactContactDetails(text: string): string {
  return text
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "[email removed]")
    .replace(/\b(?:https?:\/\/|www\.)\S+/gi, "[link removed]")
    .replace(/\b(?:[a-z]{2,3}\.)?linkedin\.com\/\S*/gi, "[link removed]")
    .replace(/(?<![\w/])\+?\d[\d\s().-]{7,}\d(?![\w/])/g, (m) => (m.replace(/\D/g, "").length >= 9 ? "[phone removed]" : m));
}

/** Adds candidates as unverified facts on the import, skipping exact repeats and flagging look-alikes. */
export function insertFacts(ctx: UnlockedContext, docId: string, candidates: readonly FactCandidate[]): { added: number; skipped: number; similar: number } {
  const { db } = ctx.database;
  return db.transaction((tx) => {
    const r = addImportedFacts(tx, docId, candidates);
    tx.update(sourceDocuments)
      .set({ status: r.added ? "parsed" : "reviewed", errorCode: null })
      .where(eq(sourceDocuments.id, docId))
      .run();
    return { added: r.added, skipped: r.same, similar: r.similar };
  });
}

export const fromExtracted = (f: ExtractedFact): FactCandidate => ({ type: f.type, text: clip(f.text), sourceQuote: clip(f.sourceQuote, 2000) });

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Imports a LinkedIn data export. Only the profile files are kept (encrypted);
 * the rest of the ZIP is dropped. With a client, job descriptions and the
 * About section are sent to Claude to be split into atomic facts.
 */
export async function importLinkedInExport(
  ctx: UnlockedContext,
  input: { fileName: string; data: Uint8Array },
  client: ClaudeClient | null,
): Promise<LinkedInImportResult> {
  const profile = readLinkedInExport(input.data);
  const freeText = linkedInFreeText(profile);
  let claudeFacts: FactCandidate[] | null = null;
  let claudeFailed = false;
  if (client && freeText.trim()) {
    try {
      // Roles and education come from the CSV columns; keep Claude to what the free text adds.
      claudeFacts = (await extractFacts(client, freeText)).filter((f) => f.type !== "role" && f.type !== "education").map(fromExtracted);
    } catch (err) {
      if (!(err instanceof AiError)) throw err;
      claudeFailed = true;
    }
  }
  const candidates = [...linkedInCandidates(profile, { includeFreeText: claudeFacts === null }), ...(claudeFacts ?? [])];
  const docId = await storeProfileDocument(ctx, {
    kind: "linkedin",
    title: `LinkedIn export (${today()})`,
    fileName: "linkedin-profile-files.zip",
    original: Buffer.from(profileFilesOnly(input.data)),
    text: linkedInProfileToMarkdown(profile),
  });
  return { docId, ...insertFacts(ctx, docId, candidates), claudeFailed };
}

/** Imports the PDF from LinkedIn's "Save to PDF". Claude reads it, after contact details are removed. */
export async function importLinkedInPdf(
  ctx: UnlockedContext,
  input: { fileName: string; data: Buffer },
  client: ClaudeClient,
): Promise<LinkedInImportResult> {
  const { text } = await extractDocumentText(input.data, input.fileName);
  const clean = redactContactDetails(text);
  const extracted = (await extractFacts(client, clean)).map(fromExtracted);
  const docId = await storeProfileDocument(ctx, {
    kind: "linkedin",
    title: `LinkedIn profile PDF (${today()})`,
    fileName: input.fileName,
    original: input.data,
    text: clean,
  });
  return { docId, ...insertFacts(ctx, docId, extracted), claudeFailed: false };
}
