/*
 * The short file type shown beside every document on a job's Artifacts tab:
 * "PDF", "MD", "HTML". Read from the file's name first, since browsers often
 * send Markdown as plain text or as an unnamed type, then from its MIME type.
 */

export type FileTypeTone = "pdf" | "page" | "text" | "audio" | "image" | "link" | "other";

export interface FileType {
  /** Upper case, such as "PDF". */
  label: string;
  tone: FileTypeTone;
}

const BY_EXTENSION: Record<string, FileType> = {
  pdf: { label: "PDF", tone: "pdf" },
  md: { label: "MD", tone: "page" },
  markdown: { label: "MD", tone: "page" },
  html: { label: "HTML", tone: "page" },
  htm: { label: "HTML", tone: "page" },
  txt: { label: "TXT", tone: "text" },
  json: { label: "JSON", tone: "text" },
  csv: { label: "CSV", tone: "text" },
  doc: { label: "DOC", tone: "text" },
  docx: { label: "DOCX", tone: "text" },
};

const AUDIO = new Set(["m4a", "mp3", "wav", "webm", "ogg", "opus", "flac", "aac", "mp4", "mov"]);
const IMAGE = new Set(["png", "jpg", "jpeg", "gif", "webp"]);

const BY_MIME: Record<string, FileType> = {
  "application/pdf": { label: "PDF", tone: "pdf" },
  "text/markdown": { label: "MD", tone: "page" },
  "text/html": { label: "HTML", tone: "page" },
  "text/plain": { label: "TXT", tone: "text" },
  "application/json": { label: "JSON", tone: "text" },
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": { label: "DOCX", tone: "text" },
};

export const LINK_TYPE: FileType = { label: "LINK", tone: "link" };
/** Something typed or pasted, with no file behind it. */
export const TEXT_TYPE: FileType = { label: "TEXT", tone: "text" };
/** A sheet the app wrote; it opens as a page in the app. */
export const SHEET_TYPE: FileType = { label: "SHEET", tone: "page" };

export function fileTypeOf(name: string | null, mimeType: string | null = null): FileType {
  const ext = /\.([a-z0-9]{1,8})$/i.exec(name?.trim() ?? "")?.[1]?.toLowerCase();
  if (ext) {
    const known = BY_EXTENSION[ext];
    if (known) return known;
    if (AUDIO.has(ext)) return { label: ext.toUpperCase(), tone: "audio" };
    if (IMAGE.has(ext)) return { label: ext.toUpperCase(), tone: "image" };
  }
  const mime = mimeType?.split(";")[0]?.trim().toLowerCase() ?? "";
  const byMime = BY_MIME[mime];
  if (byMime) return byMime;
  if (mime.startsWith("audio/") || mime.startsWith("video/")) return { label: "AUDIO", tone: "audio" };
  if (mime.startsWith("image/")) return { label: "IMAGE", tone: "image" };
  if (ext) return { label: ext.slice(0, 5).toUpperCase(), tone: "other" };
  return name ? { label: "FILE", tone: "other" } : TEXT_TYPE;
}

const BY_FORMAT: Record<string, FileType> = {
  markdown: { label: "MD", tone: "page" },
  text: { label: "TXT", tone: "text" },
  docx: { label: "DOCX", tone: "text" },
  pdf: { label: "PDF", tone: "pdf" },
  html: { label: "HTML", tone: "page" },
  pasted: TEXT_TYPE,
  audio: { label: "AUDIO", tone: "audio" },
};

/** An import's type: its stored file when it has one, else the format it was read as. */
export function importTypeOf(format: string, fileName: string | null, mimeType: string | null = null): FileType {
  if (fileName) return fileTypeOf(fileName, mimeType);
  return BY_FORMAT[format] ?? { label: format.slice(0, 5).toUpperCase(), tone: "other" };
}
