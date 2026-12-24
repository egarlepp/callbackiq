import { and, asc, count, desc, eq, inArray, isNotNull, or } from "drizzle-orm";
import { DEFAULT_REGIONS } from "../questions/regions";
import sharp from "sharp";
import { z } from "zod";
import type { UnlockedContext } from "../app/runtime";
import type { AppDatabase } from "../db/client";
import { answerLibrary, companies, encryptedFiles, facts, roles, sourceDocuments, userProfile } from "../db/schema";
import { isSavedJob } from "../jobs/open-closed";
import { listJobs } from "./jobs";

/*
 * The user of the app: name, headline, photo and the numbers at the top of
 * the Profile page. One row, id "me". The photo is stored encrypted like any
 * other file and served only to this app's own pages. Nothing on this row is
 * sent to Claude.
 */

const ME = "me";

/** Regions offered on the Profile form: the shared region list (src/lib/questions/regions.ts). Free text is allowed too. */
export const PROFILE_REGIONS: readonly string[] = DEFAULT_REGIONS;

export interface UserProfileView {
  name: string | null;
  headline: string | null;
  location: string | null;
  regions: string[];
  targetRole: string | null;
  about: string | null;
  githubUrl: string | null;
  portfolioUrl: string | null;
  hasPhoto: boolean;
  /** Changes when the photo changes, so the browser does not show an old one. */
  photoVersion: string | null;
}

export function getUserProfile(db: AppDatabase): UserProfileView {
  const row = db.select().from(userProfile).where(eq(userProfile.id, ME)).get();
  return {
    name: row?.name ?? null,
    headline: row?.headline ?? null,
    location: row?.location ?? null,
    regions: row?.regions ?? [],
    targetRole: row?.targetRole ?? null,
    about: row?.about ?? null,
    githubUrl: row?.githubUrl ?? null,
    portfolioUrl: row?.portfolioUrl ?? null,
    hasPhoto: Boolean(row?.photoFileId),
    photoVersion: row?.photoFileId ? row.photoFileId.slice(0, 8) : null,
  };
}

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === "" ? null : v));

const GITHUB_USER = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;

/**
 * A GitHub profile as typed: "octocat", "@octocat", "github.com/octocat" or the full URL.
 * Normalized to https://github.com/<user>; anything else (a repo path, another host) is refused.
 */
export function normalizeGithubUrl(raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  const bare = v.replace(/^@/, "");
  if (GITHUB_USER.test(bare)) return `https://github.com/${bare}`;
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(v) ? v : `https://${v}`);
  } catch {
    return null;
  }
  if (!/^(www\.)?github\.com$/i.test(url.hostname)) return null;
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts.length !== 1 || !GITHUB_USER.test(parts[0] ?? "")) return null;
  return `https://github.com/${parts[0]}`;
}

/** A portfolio address: http(s) only, no user name or password in it. "site.dev" becomes https://site.dev/. */
export function normalizePortfolioUrl(raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(v) ? v : `https://${v}`);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password || !url.hostname.includes(".")) return null;
  url.hash = "";
  return url.toString();
}

const linkField = (normalize: (raw: string) => string | null, message: string) =>
  z
    .string()
    .max(300)
    .default("")
    .transform((v, ctx) => {
      if (!v.trim()) return null;
      const out = normalize(v);
      if (!out) ctx.addIssue({ code: "custom", message });
      return out;
    });

export const profileEditSchema = z.object({
  name: optionalText(120),
  headline: optionalText(200),
  location: optionalText(120),
  regions: z.array(z.string().trim().min(1).max(40)).max(12),
  targetRole: optionalText(200),
  about: optionalText(1500),
  githubUrl: linkField(normalizeGithubUrl, "use your GitHub user name or https://github.com/your-name"),
  portfolioUrl: linkField(normalizePortfolioUrl, "use a web address starting with https://"),
});
export type ProfileEdit = z.infer<typeof profileEditSchema>;

export function saveUserProfile(db: AppDatabase, input: ProfileEdit): void {
  const value = { ...input, regions: [...new Set(input.regions)] };
  db.insert(userProfile)
    .values({ id: ME, ...value })
    .onConflictDoUpdate({ target: userProfile.id, set: { ...value, updatedAt: new Date() } })
    .run();
}

// ── Photo ────────────────────────────────────────────────────────────────────

export const MAX_PHOTO_BYTES = 20 * 1024 * 1024;

export class PhotoError extends Error {
  constructor(readonly code: "EMPTY" | "TOO_LARGE" | "NOT_AN_IMAGE") {
    super(code);
  }
}

/** The image type from the file's first bytes. The browser's claimed type is not trusted. */
export function sniffImageType(data: Uint8Array): "image/png" | "image/jpeg" | "image/webp" | null {
  const at = (i: number) => data[i];
  if (data.length >= 8 && at(0) === 0x89 && at(1) === 0x50 && at(2) === 0x4e && at(3) === 0x47) return "image/png";
  if (data.length >= 3 && at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return "image/jpeg";
  if (data.length >= 12) {
    const ascii = (from: number, to: number) => String.fromCharCode(...data.subarray(from, to));
    if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  }
  return null;
}

/** Encrypts the photo into the vault and drops the one it replaces. */
/** Side of the stored square photo: sharp at 2x the largest place it is shown (144px on Profile). */
export const PHOTO_SIZE = 512;
// Refuse decompression bombs: 50 megapixels covers any phone camera.
const MAX_PHOTO_PIXELS = 50_000_000;

/**
 * Turns an upload into a small square WebP: rotated the way the camera held it,
 * cropped to a square that keeps the top of the frame (where the face is in a
 * portrait), and scaled down with a full-quality filter so the browser never
 * has to shrink a huge photo itself, which is what made it look grainy.
 * The output carries no metadata (no GPS, camera or date).
 */
export async function squarePhoto(data: Buffer): Promise<Buffer> {
  try {
    return await sharp(data, { limitInputPixels: MAX_PHOTO_PIXELS, failOn: "error" })
      .autoOrient()
      .resize(PHOTO_SIZE, PHOTO_SIZE, { fit: "cover", position: "north", fastShrinkOnLoad: false, withoutEnlargement: false })
      .webp({ quality: 90, smartSubsample: true })
      .toBuffer();
  } catch {
    throw new PhotoError("NOT_AN_IMAGE");
  }
}

export async function setProfilePhoto(ctx: UnlockedContext, data: Buffer): Promise<void> {
  if (data.length === 0) throw new PhotoError("EMPTY");
  if (data.length > MAX_PHOTO_BYTES) throw new PhotoError("TOO_LARGE");
  if (!sniffImageType(data)) throw new PhotoError("NOT_AN_IMAGE");
  const square = await squarePhoto(data);
  const mimeType = "image/webp";
  const { db } = ctx.database;
  const before = db.select({ fileId: userProfile.photoFileId }).from(userProfile).where(eq(userProfile.id, ME)).get()?.fileId ?? null;
  const stored = await ctx.files.put(square);
  try {
    db.transaction((tx) => {
      tx.insert(encryptedFiles)
        .values({ id: stored.id, originalName: "profile-photo", mimeType, sizeBytes: stored.sizeBytes, sha256: stored.sha256 })
        .run();
      tx.insert(userProfile)
        .values({ id: ME, photoFileId: stored.id })
        .onConflictDoUpdate({ target: userProfile.id, set: { photoFileId: stored.id, updatedAt: new Date() } })
        .run();
      if (before) tx.delete(encryptedFiles).where(eq(encryptedFiles.id, before)).run();
    });
  } catch (err) {
    await ctx.files.remove(stored.id);
    throw err;
  }
  if (before) await ctx.files.remove(before);
}

export async function removeProfilePhoto(ctx: UnlockedContext): Promise<void> {
  const { db } = ctx.database;
  const before = db.select({ fileId: userProfile.photoFileId }).from(userProfile).where(eq(userProfile.id, ME)).get()?.fileId ?? null;
  if (!before) return;
  db.transaction((tx) => {
    tx.update(userProfile).set({ photoFileId: null, updatedAt: new Date() }).where(eq(userProfile.id, ME)).run();
    tx.delete(encryptedFiles).where(eq(encryptedFiles.id, before)).run();
  });
  await ctx.files.remove(before);
}

/** The stored photo's file id and type, for the route that serves it. */
export function profilePhotoFile(db: AppDatabase): { fileId: string; mimeType: string } | null {
  return (
    db
      .select({ fileId: encryptedFiles.id, mimeType: encryptedFiles.mimeType })
      .from(userProfile)
      .innerJoin(encryptedFiles, eq(encryptedFiles.id, userProfile.photoFileId))
      .where(eq(userProfile.id, ME))
      .get() ?? null
  );
}

// ── Numbers, proof points, career and imports ─────────────────────────────

export interface ProfileStats {
  verifiedFacts: number;
  factsToVerify: number;
  proofPoints: number;
  bestAnswers: number;
  /** Jobs past Saved, closed ones included. */
  jobsApplied: number;
  /** Mean rounds reached per job, booked or known from a transcript; null with no jobs. */
  avgRound: number | null;
}

export function profileStats(db: AppDatabase, today: string): ProfileStats {
  const factRows = db.select({ verified: facts.verified, n: count() }).from(facts).groupBy(facts.verified).all();
  const verifiedFacts = factRows.find((r) => r.verified)?.n ?? 0;
  const factsToVerify = factRows.find((r) => !r.verified)?.n ?? 0;
  const proofPoints = db.select({ n: count() }).from(facts).where(isNotNull(facts.proofLabel)).get()?.n ?? 0;
  const bestAnswers = db.select({ n: count() }).from(answerLibrary).where(eq(answerLibrary.status, "verified")).get()?.n ?? 0;
  const jobs = listJobs(db, today).filter((j) => !isSavedJob(j));
  const avgRound = jobs.length ? Math.round((jobs.reduce((sum, j) => sum + j.rounds, 0) / jobs.length) * 10) / 10 : null;
  return { verifiedFacts, factsToVerify, proofPoints, bestAnswers, jobsApplied: jobs.length, avgRound };
}

/** Facts to verify, for the count on the header's photo menu. */
export function factsToVerifyCount(db: AppDatabase): number {
  return db.select({ n: count() }).from(facts).where(eq(facts.verified, false)).get()?.n ?? 0;
}

export interface ProofPointView {
  id: string;
  label: string;
  text: string;
  isNew: boolean;
  verified: boolean;
}

/** Proof points in the order they were imported. The label is cut from the front of the text when it repeats it. */
export function listProofPoints(db: AppDatabase): ProofPointView[] {
  return db
    .select({ id: facts.id, label: facts.proofLabel, text: facts.text, isNew: facts.proofNew, verified: facts.verified })
    .from(facts)
    .where(isNotNull(facts.proofLabel))
    .orderBy(asc(facts.createdAt))
    .all()
    .map((f) => {
      const label = f.label ?? "";
      const prefix = `${label}: `;
      return { id: f.id, label, text: f.text.startsWith(prefix) ? f.text.slice(prefix.length) : f.text, isNew: f.isNew, verified: f.verified };
    });
}

/** The latest year a role fact mentions; "present" and "now" count as the current job. */
export function roleRecency(text: string): number {
  if (/\b(present|now|current(ly)?)\b/i.test(text)) return 9999;
  const years = [...text.matchAll(/\b(19|20)\d{2}\b/g)].map((m) => Number(m[0]));
  return years.length ? Math.max(...years) : 0;
}

export interface CareerItem {
  id: string;
  text: string;
  verified: boolean;
}

/** Role facts, the current or most recent job first. */
export function careerTimeline(db: AppDatabase): CareerItem[] {
  return db
    .select({ id: facts.id, text: facts.text, verified: facts.verified, createdAt: facts.createdAt })
    .from(facts)
    .where(eq(facts.type, "role"))
    .all()
    .sort((a, b) => roleRecency(b.text) - roleRecency(a.text) || b.createdAt.getTime() - a.createdAt.getTime())
    .map(({ id, text, verified }) => ({ id, text, verified }));
}

export interface ProfileImport {
  id: string;
  title: string;
  kind: "cv" | "linkedin" | "playbook" | "web";
  status: string;
  createdAt: Date;
  /** Facts that still point at this import. */
  facts: number;
  verifiedFacts: number;
  /** The stored original, when there is one. */
  fileId: string | null;
  fileName: string | null;
  sizeBytes: number | null;
  /** Jobs that use this CV (CVs only). */
  jobs: { id: string; title: string; company: string | null }[];
}

/** CV, LinkedIn, GitHub/portfolio and playbook imports that added facts, newest first. */
export function profileImports(db: AppDatabase): ProfileImport[] {
  const docs = db
    .select({
      id: sourceDocuments.id,
      title: sourceDocuments.title,
      kind: sourceDocuments.kind,
      format: sourceDocuments.format,
      status: sourceDocuments.status,
      createdAt: sourceDocuments.createdAt,
      fileId: sourceDocuments.fileId,
      fileName: encryptedFiles.originalName,
      sizeBytes: encryptedFiles.sizeBytes,
    })
    .from(sourceDocuments)
    .leftJoin(encryptedFiles, eq(sourceDocuments.fileId, encryptedFiles.id))
    .where(or(inArray(sourceDocuments.kind, ["cv", "linkedin", "web_profile"]), and(eq(sourceDocuments.kind, "answers"), eq(sourceDocuments.format, "html"))))
    .orderBy(desc(sourceDocuments.createdAt))
    .all();
  if (!docs.length) return [];
  const ids = docs.map((d) => d.id);
  const counts = new Map<string, { all: number; verified: number }>();
  for (const r of db
    .select({ docId: facts.sourceDocId, verified: facts.verified, n: count() })
    .from(facts)
    .where(inArray(facts.sourceDocId, ids))
    .groupBy(facts.sourceDocId, facts.verified)
    .all()) {
    if (!r.docId) continue;
    const c = counts.get(r.docId) ?? { all: 0, verified: 0 };
    c.all += r.n;
    if (r.verified) c.verified += r.n;
    counts.set(r.docId, c);
  }
  const jobs = new Map<string, ProfileImport["jobs"]>();
  for (const r of db
    .select({ docId: roles.cvDocId, id: roles.id, title: roles.title, company: companies.name })
    .from(roles)
    .leftJoin(companies, eq(roles.companyId, companies.id))
    .where(inArray(roles.cvDocId, ids))
    .orderBy(asc(roles.title))
    .all()) {
    if (!r.docId) continue;
    jobs.set(r.docId, [...(jobs.get(r.docId) ?? []), { id: r.id, title: r.title, company: r.company }]);
  }
  return docs.map((d) => ({
    id: d.id,
    title: d.title,
    kind: d.kind === "answers" ? "playbook" : d.kind === "web_profile" ? "web" : (d.kind as "cv" | "linkedin"),
    status: d.status,
    createdAt: d.createdAt,
    facts: counts.get(d.id)?.all ?? 0,
    verifiedFacts: counts.get(d.id)?.verified ?? 0,
    fileId: d.fileId,
    fileName: d.fileName,
    sizeBytes: d.sizeBytes,
    jobs: jobs.get(d.id) ?? [],
  }));
}
