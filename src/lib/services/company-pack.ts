import { createHash } from "node:crypto";
import path from "node:path";
import { and, asc, eq, isNotNull, ne, sql } from "drizzle-orm";
import type { ClaudeClient } from "../ai/client";
import { readPack } from "../ai/pack-highlights";
import type { UnlockedContext } from "../app/runtime";
import { companies, companyPackAssessments, companyPackItems, encryptedFiles, type PackHighlights, type PackItemKind, type PackRead } from "../db/schema";
import type { AppDatabase } from "../db/client";
import { DOCUMENT_EXTENSIONS, extractDocumentText } from "../ingest/parse";
import { checkUrl, safeDownload, SafeFetchError, type SafeDownload, type SafeFetchOptions } from "../ingest/safe-fetch";
import { htmlToText } from "../ingest/web-profile";
import { deleteCompany } from "./companies";

/*
 * A company's interview pack: the general guide it gives every candidate, as
 * files, links and pasted text. It is kept once, with the company, and shown
 * on each of its jobs. Links are read on this computer when they are added; a
 * link to a PDF or picture is saved as an encrypted copy so it opens in the app.
 */

export const MAX_PACK_FILE_BYTES = 20 * 1024 * 1024;
export const MAX_PACK_LINKS = 10;
const MAX_TEXT = 200_000;
const MAX_TITLE = 200;
/** Less text than this is a page that needs a sign-in or draws itself with JavaScript. */
const MIN_PAGE_TEXT = 40;

/** File types the browser can show in the page. The type comes from the file's name and never from the upload. */
const TYPES: Record<string, string> = {
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".txt": "text/plain",
  ".md": "text/markdown",
  ".markdown": "text/markdown",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};
const INLINE = new Set(["application/pdf", "image/png", "image/jpeg", "image/webp", "image/gif"]);

export class PackError extends Error {}

/** How an item opens inside the page. */
export type PackView = "pdf" | "image" | "link" | "text" | "none";

export interface PackItemView {
  id: string;
  kind: PackItemKind;
  title: string;
  view: PackView;
  url: string | null;
  fileName: string | null;
  sizeBytes: number | null;
  /** Where the item's file (or, with ?text=1, its text) is served to this app's own pages. */
  href: string;
  /** Whether there is text to read; the page asks for it with ?text=1 when the item is opened. */
  hasText: boolean;
  frameable: boolean | null;
  readNote: string | null;
  createdAt: Date;
  /** When its content was last read: added, read again or replaced. */
  readAt: Date;
}

export interface CompanyPack {
  items: PackItemView[];
  assessment: { highlights: PackHighlights; read: PackRead[]; model: string | null; at: Date; outdated: boolean } | null;
}

function viewOf(kind: PackItemKind, mimeType: string | null, text: string | null): PackView {
  if (mimeType === "application/pdf") return "pdf";
  if (mimeType?.startsWith("image/")) return "image";
  if (kind === "link") return "link";
  return text ? "text" : "none";
}

export function companyPack(db: AppDatabase, companyId: string): CompanyPack {
  const rows = db
    .select({ item: companyPackItems, fileName: encryptedFiles.originalName, mimeType: encryptedFiles.mimeType, size: encryptedFiles.sizeBytes })
    .from(companyPackItems)
    .leftJoin(encryptedFiles, eq(companyPackItems.fileId, encryptedFiles.id))
    .where(eq(companyPackItems.companyId, companyId))
    .orderBy(asc(companyPackItems.createdAt), asc(sql`${companyPackItems}.rowid`))
    .all();
  const items = rows.map(
    ({ item: i, fileName, mimeType, size }): PackItemView => ({
      id: i.id,
      kind: i.kind,
      title: i.title,
      view: viewOf(i.kind, mimeType, i.text),
      url: i.url,
      fileName,
      sizeBytes: size,
      href: `/api/companies/${encodeURIComponent(companyId)}/pack/${encodeURIComponent(i.id)}`,
      hasText: Boolean(i.text),
      frameable: i.frameable,
      readNote: i.readNote,
      createdAt: i.createdAt,
      readAt: i.readAt,
    }),
  );
  const a = db.select().from(companyPackAssessments).where(eq(companyPackAssessments.companyId, companyId)).get();
  if (!a) return { items, assessment: null };
  const readIds = new Set(a.read.map((r) => r.id));
  const readable = rows.map((r) => r.item).filter((i) => i.text);
  const outdated =
    a.read.some((r) => !readable.some((i) => i.id === r.id)) || readable.some((i) => !readIds.has(i.id) || i.readAt.getTime() > a.createdAt.getTime());
  return { items, assessment: { highlights: a.highlights, read: a.read, model: a.model, at: a.createdAt, outdated } };
}

/** How many items each company's pack has, for the Companies table. */
export function packCounts(db: AppDatabase): Map<string, number> {
  return new Map(
    db
      .select({ companyId: companyPackItems.companyId, n: sql<number>`count(*)` })
      .from(companyPackItems)
      .groupBy(companyPackItems.companyId)
      .all()
      .map((r) => [r.companyId, Number(r.n)]),
  );
}

// ── Reading what is added ───────────────────────────────────────────────────

export type PackFetcher = (url: string, opts?: SafeFetchOptions) => Promise<SafeDownload>;

interface StoredFile {
  name: string;
  mimeType: string;
  data: Buffer;
}

interface NewItem {
  kind: PackItemKind;
  title: string;
  url: string | null;
  text: string | null;
  frameable: boolean | null;
  readNote: string | null;
  file: StoredFile | null;
}

const NO_FILE_TEXT = "No text could be read from this file, so the AI Assessment skips it. A scanned PDF or a picture has none.";

async function fileText(data: Buffer, name: string): Promise<{ text: string | null; note: string | null }> {
  const ext = path.extname(name).toLowerCase();
  if (ext === ".html" || ext === ".htm") return { text: htmlToText(data.toString("utf8")).slice(0, MAX_TEXT) || null, note: null };
  if (!(DOCUMENT_EXTENSIONS as readonly string[]).includes(ext)) return { text: null, note: NO_FILE_TEXT };
  try {
    const text = (await extractDocumentText(data, name)).text.trim().slice(0, MAX_TEXT);
    return text ? { text, note: null } : { text: null, note: NO_FILE_TEXT };
  } catch {
    return { text: null, note: NO_FILE_TEXT };
  }
}

const withoutExt = (name: string) => name.slice(0, name.length - path.extname(name).length) || name;

async function fromFile(file: { name: string; data: Buffer }): Promise<NewItem> {
  if (file.data.length > MAX_PACK_FILE_BYTES) throw new PackError(`${file.name} is larger than 20 MB.`);
  const { text, note } = await fileText(file.data, file.name);
  const mimeType = TYPES[path.extname(file.name).toLowerCase()] ?? "application/octet-stream";
  return { kind: "file", title: withoutExt(file.name), url: null, text, frameable: null, readNote: note, file: { name: file.name, mimeType, data: file.data } };
}

/** The address as typed, with https:// added when it has no scheme. Refuses anything that is not a public web address. */
export function packUrl(raw: string): string {
  const typed = raw.trim();
  return checkUrl(/^[a-z][a-z0-9+.-]*:/i.test(typed) && !/^[^/:]+:\d+(\/|$)/.test(typed) ? typed : `https://${typed}`).toString();
}

const IMAGE_EXT: Record<string, string> = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/gif": ".gif" };

/** Reads a link. One that cannot be read is still kept, with the reason, so it can be opened in a new tab. */
async function fromLink(url: string, fetcher: PackFetcher): Promise<NewItem> {
  const host = new URL(url).hostname.replace(/^www\./, "");
  const base = { kind: "link" as const, title: host, url, text: null, frameable: null, readNote: null, file: null };
  let page: SafeDownload;
  try {
    page = await fetcher(url, { maxBytes: MAX_PACK_FILE_BYTES, timeoutMs: 20_000, headers: { accept: "text/html,application/pdf,*/*;q=0.5" } });
  } catch (err) {
    if (!(err instanceof SafeFetchError)) throw err;
    if (err.code === "BAD_URL" || err.code === "BLOCKED_ADDRESS") throw err;
    const why = err.code === "NOT_TEXT" ? "It is not a web page, PDF or picture" : err.message;
    return { ...base, readNote: `The app could not read this link. ${why}.` };
  }
  let lastPart = path.posix.basename(new URL(page.url).pathname);
  try {
    lastPart = decodeURIComponent(lastPart);
  } catch {
    // Keep the name as it is in the address.
  }
  const imageExt = IMAGE_EXT[page.contentType.split(";")[0]?.trim() ?? ""];
  const isPdf = page.body.subarray(0, 5).toString("latin1") === "%PDF-";
  if (isPdf || imageExt) {
    const ext = isPdf ? ".pdf" : (imageExt as string);
    const name = `${withoutExt(lastPart) || host}${ext}`.slice(0, MAX_TITLE);
    const { text, note } = await fileText(page.body, name);
    return { ...base, title: withoutExt(name), text, readNote: note, file: { name, mimeType: TYPES[ext] as string, data: page.body } };
  }
  if (page.contentType.startsWith("application/") && !/json|xhtml/.test(page.contentType)) return { ...base, readNote: "The app could not read this link. It is not a web page, PDF or picture." };
  const body = page.body.toString("utf8");
  const isHtml = page.contentType.includes("html") || /^\s*</.test(body);
  // A page's title comes first; most pages then repeat it as their own heading.
  const text = (isHtml ? htmlToText(body).replace(/^(# (.+)\n+)#+ \2(?=\n|$)\s*/, "$1") : body.trim()).slice(0, MAX_TEXT);
  const title = isHtml ? /^# (.+)$/m.exec(text.split("\n")[0] ?? "")?.[1]?.trim() : undefined;
  const enough = text.replace(/^# .*$/m, "").trim().length >= MIN_PAGE_TEXT;
  return {
    ...base,
    title: title || host,
    text: enough ? text : null,
    frameable: page.frameable,
    readNote: enough ? null : "This page has almost no readable text. It may need a sign-in, or it draws itself with JavaScript.",
  };
}

function fromText(text: string): NewItem {
  const first = text.trim().split("\n")[0]?.replace(/^#+\s*/, "").trim() ?? "";
  return {
    kind: "text",
    title: first.length > 80 ? `${first.slice(0, 79).trimEnd()}…` : first || "Notes",
    url: null,
    text: text.trim().slice(0, MAX_TEXT),
    frameable: null,
    readNote: null,
    file: null,
  };
}

// ── Adding, reading again and deleting ──────────────────────────────────────

export interface PackAddInput {
  /** Used when only one thing is added; otherwise each names itself. */
  title: string;
  files: readonly { name: string; data: Buffer }[];
  links: readonly string[];
  text: string;
}

function requireCompany(db: AppDatabase, companyId: string): { name: string } {
  const row = db.select({ name: companies.name }).from(companies).where(eq(companies.id, companyId)).get();
  if (!row) throw new PackError("That company no longer exists.");
  return row;
}

/** Adds files, links and pasted text in one go. What the pack already has is skipped and counted. */
export async function addToPack(ctx: UnlockedContext, companyId: string, input: PackAddInput, fetcher: PackFetcher = safeDownload): Promise<{ added: number; skipped: number }> {
  const { db } = ctx.database;
  requireCompany(db, companyId);
  const links = [...new Set(input.links.map((l) => l.trim()).filter(Boolean).map(packUrl))];
  if (links.length > MAX_PACK_LINKS) throw new PackError(`Add up to ${MAX_PACK_LINKS} links at a time.`);
  if (!input.files.length && !links.length && !input.text.trim()) throw new PackError("Choose a file, add a link or paste some text.");
  const have = new Set(
    db
      .select({ url: companyPackItems.url })
      .from(companyPackItems)
      .where(and(eq(companyPackItems.companyId, companyId), isNotNull(companyPackItems.url)))
      .all()
      .map((r) => r.url),
  );
  const newLinks = links.filter((l) => !have.has(l));
  const items = await Promise.all([
    ...input.files.map((f) => fromFile(f)),
    ...newLinks.map((l) => fromLink(l, fetcher)),
    ...(input.text.trim() ? [Promise.resolve(fromText(input.text))] : []),
  ]);
  const only = input.files.length + links.length + (input.text.trim() ? 1 : 0) === 1 ? input.title.trim() : "";
  let added = 0;
  for (const item of items) {
    if (await insertItem(ctx, companyId, only ? { ...item, title: only } : item)) added += 1;
  }
  return { added, skipped: items.length - added + (links.length - newLinks.length) };
}

/** Encrypts the file, if any, and saves the item. False when an uploaded file is already in the pack. */
async function insertItem(ctx: UnlockedContext, companyId: string, item: NewItem): Promise<boolean> {
  const { db } = ctx.database;
  const stored = item.file ? await ctx.files.put(item.file.data) : null;
  try {
    if (stored && item.kind === "file") {
      const same = db
        .select({ id: companyPackItems.id })
        .from(companyPackItems)
        .innerJoin(encryptedFiles, eq(companyPackItems.fileId, encryptedFiles.id))
        .where(and(eq(companyPackItems.companyId, companyId), eq(encryptedFiles.sha256, stored.sha256)))
        .get();
      if (same) {
        await ctx.files.remove(stored.id);
        return false;
      }
    }
    db.transaction((tx) => {
      if (stored && item.file) {
        tx.insert(encryptedFiles)
          .values({ id: stored.id, originalName: item.file.name.slice(0, MAX_TITLE), mimeType: item.file.mimeType, sizeBytes: stored.sizeBytes, sha256: stored.sha256 })
          .run();
      }
      tx.insert(companyPackItems)
        .values({
          companyId,
          kind: item.kind,
          title: item.title.slice(0, MAX_TITLE),
          fileId: stored?.id ?? null,
          url: item.url,
          text: item.text,
          frameable: item.frameable,
          readNote: item.readNote,
          readAt: new Date(),
        })
        .run();
    });
    return true;
  } catch (err) {
    if (stored) await ctx.files.remove(stored.id);
    throw err;
  }
}

function itemAt(db: AppDatabase, companyId: string, itemId: string): typeof companyPackItems.$inferSelect {
  const row = db
    .select()
    .from(companyPackItems)
    .where(and(eq(companyPackItems.id, itemId), eq(companyPackItems.companyId, companyId)))
    .get();
  if (!row) throw new PackError("That item is no longer in the pack.");
  return row;
}

/** Reads a link again, such as after the page changed. If it cannot be read now, what was saved before stays. */
export async function readPackLinkAgain(ctx: UnlockedContext, companyId: string, itemId: string, fetcher: PackFetcher = safeDownload): Promise<void> {
  const { db } = ctx.database;
  const row = itemAt(db, companyId, itemId);
  if (!row.url) throw new PackError("Only links can be read again.");
  const next = await fromLink(row.url, fetcher);
  if (!next.text && !next.file && (row.text || row.fileId)) throw new PackError(`${next.readNote ?? "The app could not read this link."} The copy saved before is kept.`);
  await swapContent(ctx, row, next, {});
}

export interface PackReplacement {
  file?: { name: string; data: Buffer } | null;
  url?: string;
  text?: string;
}

/**
 * Replaces an item with a newer file, pasted text or another address, in
 * place. It keeps its title, unless that came from the old file or page. The
 * highlights then show as out of date, since they were read from the old one.
 */
export async function replacePackItem(ctx: UnlockedContext, companyId: string, itemId: string, by: PackReplacement, fetcher: PackFetcher = safeDownload): Promise<void> {
  const { db } = ctx.database;
  const { fileId } = itemAt(db, companyId, itemId);
  const others = db
    .select({ id: companyPackItems.id, url: companyPackItems.url, sha256: encryptedFiles.sha256 })
    .from(companyPackItems)
    .leftJoin(encryptedFiles, eq(companyPackItems.fileId, encryptedFiles.id))
    .where(and(eq(companyPackItems.companyId, companyId), ne(companyPackItems.id, itemId)))
    .all();
  let next: NewItem;
  if (by.file) {
    const sha256 = createHash("sha256").update(by.file.data).digest("hex");
    if (others.some((o) => o.sha256 === sha256)) throw new PackError("That file is already in the pack.");
    next = await fromFile(by.file);
  } else if (by.url?.trim()) {
    const url = packUrl(by.url);
    if (others.some((o) => o.url === url)) throw new PackError("That link is already in the pack.");
    next = await fromLink(url, fetcher);
  } else if (by.text?.trim()) next = fromText(by.text);
  else throw new PackError("Choose a file, add a link or paste some text.");
  const row = itemAt(db, companyId, itemId);
  const oldName = fileId ? db.select({ name: encryptedFiles.originalName }).from(encryptedFiles).where(eq(encryptedFiles.id, fileId)).get()?.name : undefined;
  const ownTitle = row.kind !== "link" && row.title !== (oldName ? withoutExt(oldName) : null);
  await swapContent(ctx, row, next, { kind: next.kind, url: next.url, title: (ownTitle ? row.title : next.title).slice(0, MAX_TITLE) });
}

/** Saves an item's new content over the old, and deletes the old encrypted file. */
async function swapContent(ctx: UnlockedContext, row: typeof companyPackItems.$inferSelect, next: NewItem, also: Partial<Pick<NewItem, "kind" | "url" | "title">>): Promise<void> {
  const stored = next.file ? await ctx.files.put(next.file.data) : null;
  try {
    ctx.database.db.transaction((tx) => {
      if (stored && next.file) {
        tx.insert(encryptedFiles)
          .values({ id: stored.id, originalName: next.file.name.slice(0, MAX_TITLE), mimeType: next.file.mimeType, sizeBytes: stored.sizeBytes, sha256: stored.sha256 })
          .run();
      }
      const { changes } = tx
        .update(companyPackItems)
        .set({ ...also, text: next.text, frameable: next.frameable, readNote: next.readNote, readAt: new Date(), fileId: stored?.id ?? null })
        .where(eq(companyPackItems.id, row.id))
        .run();
      if (!changes) throw new PackError("That item is no longer in the pack.");
      if (row.fileId) tx.delete(encryptedFiles).where(eq(encryptedFiles.id, row.fileId)).run();
    });
  } catch (err) {
    if (stored) await ctx.files.remove(stored.id);
    throw err;
  }
  if (row.fileId) await ctx.files.remove(row.fileId);
}

/** Removes an item and its encrypted file. The highlights go too once the pack is empty. */
export async function deletePackItem(ctx: UnlockedContext, companyId: string, itemId: string): Promise<void> {
  const { db } = ctx.database;
  const { fileId } = itemAt(db, companyId, itemId);
  db.transaction((tx) => {
    tx.delete(companyPackItems).where(eq(companyPackItems.id, itemId)).run();
    if (fileId) tx.delete(encryptedFiles).where(eq(encryptedFiles.id, fileId)).run();
    if (!tx.select({ id: companyPackItems.id }).from(companyPackItems).where(eq(companyPackItems.companyId, companyId)).get()) {
      tx.delete(companyPackAssessments).where(eq(companyPackAssessments.companyId, companyId)).run();
    }
  });
  if (fileId) await ctx.files.remove(fileId);
}

/** Deletes a company (see deleteCompany) together with its pack's encrypted files. */
export async function deleteCompanyAndPack(ctx: UnlockedContext, companyId: string): Promise<void> {
  const { db } = ctx.database;
  const fileIds = db
    .select({ fileId: companyPackItems.fileId })
    .from(companyPackItems)
    .where(eq(companyPackItems.companyId, companyId))
    .all()
    .flatMap((r) => (r.fileId ? [r.fileId] : []));
  deleteCompany(db, companyId);
  for (const id of fileIds) {
    db.delete(encryptedFiles).where(eq(encryptedFiles.id, id)).run();
    await ctx.files.remove(id);
  }
}

/** An item's readable text, or null when it has none. */
export function packText(db: AppDatabase, companyId: string, itemId: string): string | null {
  return (
    db
      .select({ text: companyPackItems.text })
      .from(companyPackItems)
      .where(and(eq(companyPackItems.id, itemId), eq(companyPackItems.companyId, companyId)))
      .get()?.text ?? null
  );
}

/** An item's file, decrypted in memory, and whether the browser may show it in the page. */
export async function packFile(ctx: UnlockedContext, companyId: string, itemId: string): Promise<{ data: Buffer; name: string; mimeType: string; inline: boolean } | null> {
  const row = ctx.database.db
    .select({ fileId: encryptedFiles.id, name: encryptedFiles.originalName, mimeType: encryptedFiles.mimeType })
    .from(companyPackItems)
    .innerJoin(encryptedFiles, eq(companyPackItems.fileId, encryptedFiles.id))
    .where(and(eq(companyPackItems.id, itemId), eq(companyPackItems.companyId, companyId)))
    .get();
  if (!row) return null;
  return { data: await ctx.files.read(row.fileId), name: row.name, mimeType: row.mimeType, inline: INLINE.has(row.mimeType) };
}

// ── AI Assessment ───────────────────────────────────────────────────────────

/** Has Claude read the pack's text and saves the highlights, replacing the last ones. */
export async function assessPack(db: AppDatabase, client: ClaudeClient, companyId: string): Promise<void> {
  const { name } = requireCompany(db, companyId);
  const documents = db
    .select({ id: companyPackItems.id, title: companyPackItems.title, text: companyPackItems.text })
    .from(companyPackItems)
    .where(eq(companyPackItems.companyId, companyId))
    .orderBy(asc(companyPackItems.createdAt), asc(sql`${companyPackItems}.rowid`))
    .all()
    .flatMap((i) => (i.text ? [{ id: i.id, title: i.title, text: i.text }] : []));
  if (!documents.length) throw new PackError("Nothing in this pack has text to read. Add a readable file or link, or paste the text.");
  // Stamped before the call, so an item added or read again while Claude works shows the highlights as out of date.
  const createdAt = new Date();
  const { highlights, read, model } = await readPack(client, name, documents);
  requireCompany(db, companyId);
  db.insert(companyPackAssessments)
    .values({ companyId, highlights, read, model, createdAt })
    .onConflictDoUpdate({ target: companyPackAssessments.companyId, set: { highlights, read, model, createdAt } })
    .run();
}
