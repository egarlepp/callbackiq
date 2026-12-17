import path from "node:path";
import { UnsupportedFileError } from "./parse";

/*
 * Turns a job description into Markdown when it is added, entirely on this
 * machine (no AI call). Markdown is kept as written; a Word file keeps its own
 * headings, lists, bold, italics and links; a PDF gets headings from larger or
 * bold lines and bullets from bullet marks; plain or pasted text gets headings,
 * bullets and bold lead-ins added. The wording is never changed: only Markdown
 * markers and line breaks are added, so evidence quoted from the posting can
 * still be found in it.
 */

export type PostingFormat = "markdown" | "docx" | "pdf" | "text";

export function postingFormatOf(fileName: string | null): PostingFormat {
  switch (path.extname(fileName ?? "").toLowerCase()) {
    case ".md":
    case ".markdown":
      return "markdown";
    case ".docx":
      return "docx";
    case ".pdf":
      return "pdf";
    default:
      return "text";
  }
}

/**
 * The posting as Markdown. `text` is what was already read from the file (or
 * pasted); `original` is the uploaded file, re-read here for Word and PDF so
 * their structure isn't lost. Falls back to organizing `text` when the file
 * can't be read for structure.
 */
export async function postingToMarkdown(text: string, fileName: string | null, original?: Buffer): Promise<string> {
  const format = postingFormatOf(fileName);
  let markdown: string | null = null;
  try {
    if (format === "markdown") markdown = normalizeNewlines(original ? original.toString("utf8") : text);
    else if (format === "docx" && original) markdown = await docxToMarkdown(original);
    else if (format === "pdf" && original) markdown = await pdfToMarkdown(original);
  } catch {
    markdown = null;
  }
  const out = markdown && markdown.trim().length >= Math.min(50, text.trim().length) ? markdown : organizePlainText(text);
  return tidy(out);
}

const normalizeNewlines = (s: string) => s.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");

function tidy(markdown: string): string {
  return (
    normalizeNewlines(markdown)
      .split("\n")
      .map((l) => l.replace(/[ \t]+$/g, ""))
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim() + "\n"
  );
}

// ── Word (.docx) ────────────────────────────────────────────────────────────

export async function docxToMarkdown(data: Buffer): Promise<string> {
  const mammoth = await import("mammoth");
  try {
    const { value } = await mammoth.convertToHtml({ buffer: data }, { includeDefaultStyleMap: true });
    return htmlToMarkdown(value);
  } catch {
    throw new UnsupportedFileError("That .docx file could not be read");
  }
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

const attr = (attrs: string, name: string): string | null => {
  const m = new RegExp(`${name}\\s*=\\s*"([^"]*)"`, "i").exec(attrs);
  return m ? decodeEntities(m[1] ?? "") : null;
};

const safeLink = (href: string | null): string | null => (href && /^(https?:|mailto:)/i.test(href) ? href : null);

/** Wraps inline text in a marker, keeping surrounding spaces outside it (so "** bold**" never happens). */
function wrap(text: string, marker: string): string {
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(text);
  if (!m || !m[2]) return text;
  return `${m[1]}${marker}${m[2]}${marker}${m[3]}`;
}

interface InlineFrame {
  tag: string;
  buf: string;
  href?: string | null;
}

interface Block {
  kind: "heading" | "p" | "li" | "row";
  level: number;
  text: string;
  ordered?: boolean;
  index?: number;
  cells?: string[];
}

/**
 * Converts the small, well-formed HTML subset mammoth writes (headings,
 * paragraphs, nested lists, bold, italics, links, tables, line breaks) to
 * Markdown. Images and anything unknown are dropped; their text is kept.
 */
export function htmlToMarkdown(html: string): string {
  const blocks: Block[] = [];
  const lists: { ordered: boolean; count: number }[] = [];
  let inline: InlineFrame[] = [];
  let open: Block | null = null;
  let cells: string[] | null = null;

  const startBlock = (b: Block) => {
    open = b;
    inline = [{ tag: "root", buf: "" }];
  };
  const text = (s: string) => {
    if (!open) startBlock({ kind: "p", level: 0, text: "" });
    const top = inline.at(-1);
    if (top) top.buf += s;
  };
  const endBlock = () => {
    const b = open as Block | null;
    if (!b) return;
    while (inline.length > 1) closeInline(inline.at(-1)?.tag ?? "");
    b.text = (inline[0]?.buf ?? "").replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").trim();
    if (cells) cells.push(b.text);
    else if (b.text || b.kind === "li") blocks.push(b);
    open = null;
    inline = [];
  };
  const closeInline = (tag: string) => {
    const i = inline.map((f) => f.tag).lastIndexOf(tag);
    if (i <= 0) return;
    while (inline.length > i) {
      const f = inline.pop() as InlineFrame;
      let out = f.buf;
      if (f.tag === "strong" || f.tag === "b") out = wrap(out, "**");
      else if (f.tag === "em" || f.tag === "i") out = wrap(out, "_");
      else if (f.tag === "a") out = f.href && out.trim() ? `[${out.trim()}](${f.href})` : out;
      const parent = inline.at(-1);
      if (parent) parent.buf += out;
    }
  };

  const re = /<(\/?)([a-z0-9]+)([^>]*)>|([^<]+)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    if (m[4] !== undefined) {
      const s = decodeEntities(m[4]);
      if (open || s.trim()) text(s);
      continue;
    }
    const closing = m[1] === "/";
    const tag = (m[2] ?? "").toLowerCase();
    const attrs = m[3] ?? "";
    if (/^h[1-6]$/.test(tag)) {
      if (closing) endBlock();
      else {
        endBlock();
        startBlock({ kind: "heading", level: Number(tag[1]), text: "" });
      }
    } else if (tag === "p") {
      if (closing) {
        if (open && (open as Block).kind !== "li") endBlock();
      } else if (!(open && (open as Block).kind === "li")) {
        endBlock();
        startBlock({ kind: "p", level: 0, text: "" });
      } else if ((inline[0]?.buf ?? "").trim()) {
        text("\n");
      }
    } else if (tag === "ul" || tag === "ol") {
      endBlock();
      if (closing) lists.pop();
      else lists.push({ ordered: tag === "ol", count: 0 });
    } else if (tag === "li") {
      endBlock();
      if (!closing) {
        const list = lists.at(-1) ?? { ordered: false, count: 0 };
        list.count += 1;
        startBlock({ kind: "li", level: Math.max(0, lists.length - 1), text: "", ordered: list.ordered, index: list.count });
      }
    } else if (tag === "strong" || tag === "b" || tag === "em" || tag === "i") {
      if (closing) closeInline(tag);
      else {
        if (!open) startBlock({ kind: "p", level: 0, text: "" });
        inline.push({ tag, buf: "" });
      }
    } else if (tag === "a") {
      if (closing) closeInline("a");
      else {
        if (!open) startBlock({ kind: "p", level: 0, text: "" });
        inline.push({ tag: "a", buf: "", href: safeLink(attr(attrs, "href")) });
      }
    } else if (tag === "br") {
      text("\n");
    } else if (tag === "tr") {
      endBlock();
      if (closing) {
        if (cells) blocks.push({ kind: "row", level: 0, text: "", cells });
        cells = null;
      } else cells = [];
    } else if (tag === "td" || tag === "th") {
      if (closing) endBlock();
      else {
        endBlock();
        startBlock({ kind: "p", level: 0, text: "" });
      }
    } else if (tag === "table") {
      endBlock();
      if (closing) blocks.push({ kind: "p", level: 0, text: "" });
    }
  }
  endBlock();
  return blocksToMarkdown(promoteBoldHeadings(blocks));
}

const BOLD_ONLY = /^\*\*([^*]+)\*\*:?$/;

/**
 * A short paragraph that is all bold (no full stop) is how most job
 * descriptions written in Word mark a section, so it becomes a heading, one
 * level below the document's own headings.
 */
function promoteBoldHeadings(blocks: Block[]): Block[] {
  const ownLevels = blocks.filter((b) => b.kind === "heading").map((b) => b.level);
  const level = ownLevels.length ? Math.min(Math.max(...ownLevels) + 1, 4) : 2;
  return blocks.map((b) => {
    if (b.kind !== "p" || b.text.includes("\n")) return b;
    const m = BOLD_ONLY.exec(b.text);
    if (!m || b.text.length > 90 || /[.!?]$/.test((m[1] ?? "").trim())) return b;
    return { kind: "heading", level, text: b.text.replace(/^\*\*|\*\*(?=:?$)/g, "") };
  });
}

function blocksToMarkdown(blocks: Block[]): string {
  const out: string[] = [];
  let prev: Block | null = null;
  let tableStarted = false;
  for (const b of blocks) {
    if (b.kind === "row") {
      const cells = b.cells ?? [];
      if (!tableStarted) {
        if (prev) out.push("");
        out.push(`| ${cells.map(cell).join(" | ")} |`, `| ${cells.map(() => "---").join(" | ")} |`);
        tableStarted = true;
      } else out.push(`| ${cells.map(cell).join(" | ")} |`);
      prev = b;
      continue;
    }
    tableStarted = false;
    if (!b.text && b.kind !== "li") {
      prev = null;
      continue;
    }
    if (b.kind === "li") {
      if (prev && prev.kind !== "li") out.push("");
      const indent = "   ".repeat(b.level);
      const marker = b.ordered ? `${b.index ?? 1}.` : "-";
      const lines = b.text.split("\n");
      out.push(`${indent}${marker} ${lines[0] ?? ""}`);
      for (const l of lines.slice(1)) out.push(`${indent}   ${l}`);
    } else {
      if (prev) out.push("");
      if (b.kind === "heading") out.push(`${"#".repeat(Math.min(b.level, 4))} ${b.text.replace(/\n/g, " ")}`);
      else out.push(b.text.split("\n").join("  \n"));
    }
    prev = b;
  }
  return out.join("\n");
}

const cell = (s: string) => s.replace(/\n/g, " ").replace(/\\/g, "\\\\").replace(/\|/g, "\\|");

// ── PDF ─────────────────────────────────────────────────────────────────────

interface PdfLine {
  text: string;
  x: number;
  y: number;
  size: number;
  bold: boolean;
  page: number;
}

interface PdfTextItem {
  str: string;
  transform: number[];
  width: number;
  height: number;
  fontName: string;
  hasEOL?: boolean;
}

const BULLET_GLYPHS = "•●▪■◦○‣∙·➢➤►▶✓✔\uF0B7\uF0A7\uF076\uF0D8\uF0FC";
const BULLET_LINE = new RegExp(`^[${BULLET_GLYPHS}]\\s*`);

/** Reads the PDF's text with positions and font sizes, then rebuilds headings, bullets and paragraphs. */
export async function pdfToMarkdown(data: Buffer): Promise<string> {
  const { getDocumentProxy } = await import("unpdf");
  let pdf: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    pdf = await getDocumentProxy(new Uint8Array(data));
  } catch {
    throw new UnsupportedFileError("That PDF could not be read. Scanned PDFs need OCR first.");
  }
  const lines: PdfLine[] = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    const content = await page.getTextContent();
    const items = (content.items as unknown[]).filter((i): i is PdfTextItem => typeof i === "object" && i !== null && "str" in i);
    const boldFonts = await boldFontNames(page, items);
    lines.push(...groupLines(items, boldFonts, n));
  }
  return pdfLinesToMarkdown(lines);
}

/** Font names whose real (embedded) name says bold; pdf.js only knows them once the page's operators are loaded. */
async function boldFontNames(
  page: { getOperatorList: () => Promise<unknown>; commonObjs: { get: (id: string) => unknown } },
  items: PdfTextItem[],
): Promise<Set<string>> {
  const bold = new Set<string>();
  try {
    await page.getOperatorList();
  } catch {
    return bold;
  }
  for (const id of new Set(items.map((i) => i.fontName).filter(Boolean))) {
    try {
      const font = page.commonObjs.get(id) as { name?: string; bold?: boolean } | undefined;
      if (font?.bold || /bold|black|heavy|semibold|demi/i.test(font?.name ?? "")) bold.add(id);
    } catch {
      // The font isn't resolved: treat it as regular.
    }
  }
  return bold;
}

function groupLines(items: PdfTextItem[], boldFonts: Set<string>, page: number): PdfLine[] {
  const rows: { y: number; size: number; items: PdfTextItem[] }[] = [];
  for (const it of items) {
    if (!it.str) continue;
    const y = it.transform[5] ?? 0;
    const size = Math.abs(it.transform[3] ?? it.height) || it.height || 10;
    const row = rows.find((r) => Math.abs(r.y - y) <= Math.max(r.size, size) * 0.45);
    if (row) {
      row.items.push(it);
      row.size = Math.max(row.size, size);
    } else rows.push({ y, size, items: [it] });
  }
  rows.sort((a, b) => b.y - a.y);
  return rows
    .map((r) => {
      const sorted = [...r.items].sort((a, b) => (a.transform[4] ?? 0) - (b.transform[4] ?? 0));
      let text = "";
      let end = -Infinity;
      for (const it of sorted) {
        const x = it.transform[4] ?? 0;
        if (text && !/\s$/.test(text) && !/^\s/.test(it.str) && x - end > r.size * 0.15) text += " ";
        text += it.str;
        end = x + it.width;
      }
      const visible = sorted.filter((it) => it.str.trim());
      return {
        text: text.replace(/\s+/g, " ").trim(),
        x: sorted[0]?.transform[4] ?? 0,
        y: r.y,
        size: r.size,
        bold: visible.length > 0 && visible.every((it) => boldFonts.has(it.fontName) || BULLET_LINE.test(it.str)),
        page,
      };
    })
    .filter((l) => l.text);
}

const isPageNumber = (t: string) => /^(page\s+)?\d+(\s*(of|\/)\s*\d+)?$/i.test(t);

export function pdfLinesToMarkdown(input: PdfLine[]): string {
  const lines = input.filter((l) => !isPageNumber(l.text));
  if (!lines.length) return "";
  const weights = new Map<number, number>();
  for (const l of lines) {
    const k = Math.round(l.size * 2) / 2;
    weights.set(k, (weights.get(k) ?? 0) + l.text.length);
  }
  const body = [...weights.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 10;
  const bigger = [...new Set(lines.map((l) => Math.round(l.size * 2) / 2).filter((s) => s >= body * 1.15))].sort((a, b) => b - a);
  const headingLevel = (l: PdfLine): number | null => {
    const s = Math.round(l.size * 2) / 2;
    if (l.text.length > 120) return null;
    if (s >= body * 1.15) return Math.min(1 + bigger.indexOf(s), 3);
    if (l.bold && l.text.length <= 90 && !/[.!?,;]$/.test(l.text) && !BULLET_LINE.test(l.text)) return Math.min(bigger.length + 1, 3);
    return null;
  };

  const out: string[] = [];
  let para: string[] = [];
  let item: { indent: number; text: string[]; x: number } | null = null;
  const leftMargin = Math.min(...lines.map((l) => l.x));
  const flushPara = () => {
    if (para.length) out.push("", joinWrapped(para));
    para = [];
  };
  const flushItem = () => {
    if (item) out.push(`${"   ".repeat(item.indent)}- ${joinWrapped(item.text)}`);
    item = null;
  };
  let prev: PdfLine | null = null;
  for (const l of lines) {
    const gap = prev && prev.page === l.page ? prev.y - l.y : null;
    const newBlock = gap === null ? prev !== null && !/[a-z,]$/.test(prev.text) : gap > Math.max(prev?.size ?? body, l.size) * 1.6;
    const h = headingLevel(l);
    const bullet = BULLET_LINE.test(l.text) || /^[-–*]\s+\S/.test(l.text);
    const numbered = /^\d{1,2}[.)]\s+\S/.test(l.text);
    if (h !== null) {
      flushPara();
      flushItem();
      if (out.length && !out.at(-1)?.startsWith("#") && /^#/.test(out.at(-1) ?? "") === false) out.push("");
      const last = out.at(-1);
      if (last?.startsWith("#") && prev && headingLevel(prev) === h && gap !== null && gap <= l.size * 1.6) {
        out[out.length - 1] = `${last} ${l.text}`;
      } else {
        out.push(`${"#".repeat(h)} ${l.text}`, "");
      }
    } else if (bullet || numbered) {
      flushPara();
      flushItem();
      if (out.length && out.at(-1) !== "" && !/^\s*(-|\d+\.)\s/.test(out.at(-1) ?? "")) out.push("");
      const indent = Math.max(0, Math.min(2, Math.round((l.x - leftMargin) / (body * 2.5)) - 0));
      const text = bullet ? l.text.replace(BULLET_LINE, "").replace(/^[-–*]\s+/, "") : l.text;
      if (numbered) out.push(`${"   ".repeat(indent)}${text}`);
      else item = { indent: indent > 0 && out.some((o) => /^-\s/.test(o)) ? 1 : 0, text: [text], x: l.x };
    } else if (item && !newBlock && l.x > leftMargin + body * 0.5) {
      (item as { text: string[] }).text.push(l.text);
    } else {
      flushItem();
      if (newBlock) flushPara();
      para.push(l.text);
    }
    prev = l;
  }
  flushPara();
  flushItem();
  return out.join("\n");
}

/** Joins wrapped lines back into one, rejoining words split with a hyphen at a line end. */
function joinWrapped(parts: string[]): string {
  return parts.reduce((acc, p) => (!acc ? p : /[a-z]-$/.test(acc) && /^[a-z]/.test(p) ? acc.slice(0, -1) + p : `${acc} ${p}`), "");
}

// ── Plain or pasted text ────────────────────────────────────────────────────

/** True when the text already reads as Markdown (headings or list markers on their own lines). */
export function looksLikeMarkdown(text: string): boolean {
  const lines = normalizeNewlines(text).split("\n");
  const marked = lines.filter((l) => /^#{1,6}\s+\S/.test(l) || /^\s*([-*+]|\d+[.)])\s+\S/.test(l)).length;
  return lines.some((l) => /^#{1,6}\s+\S/.test(l)) || marked >= 3;
}

const TERMINAL = /[.!?;,]["'’”)]?$/;
const words = (s: string) => s.split(/\s+/).filter(Boolean).length;

const LABEL_VALUE = /^([A-Z][^:]{1,30}):\s+(\S.*)$/;

function isHeadingLine(line: string, next: string | undefined): boolean {
  const t = line.trim();
  if (!t || t.length > 70 || words(t) > 8 || TERMINAL.test(t) || LABEL_VALUE.test(t)) return false;
  if (/^[a-z]/.test(t) || /^[-*•]/.test(t)) return false;
  if (next !== undefined && /^[a-z]/.test(next.trim())) return false;
  return true;
}

/** "Lead the team." alone on a line, the short bold lead-in many postings put before a longer sentence. */
const isLeadIn = (s: string) => words(s) <= 8 && /\.$/.test(s.trim()) && !/^[-*•]/.test(s);

/**
 * Adds structure to plain text without changing a word: lines that read as
 * section titles become headings, bullet marks become Markdown bullets, runs
 * of one-sentence lines under a heading become bullets, and a short lead-in
 * line followed by its explanation becomes one bullet with the lead-in bold.
 */
export function organizePlainText(raw: string): string {
  const text = normalizeNewlines(raw).replace(/\t/g, " ").replace(/\u00A0/g, " ");
  if (looksLikeMarkdown(text)) return text;
  const lines = text.split("\n").map((l) => l.replace(/\s+$/g, "").replace(/^\s+/, ""));
  const out: string[] = [];
  let underHeading = false;
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? "";
    if (!line) {
      i++;
      continue;
    }
    const run: string[] = [];
    while (i < lines.length && lines[i]) run.push(lines[i++] as string);
    const nextAfterRun = lines.slice(i).find((l) => l);
    // A heading on its own (blank line after it) or at the top of a run.
    const hashes = out.length ? "##" : "#";
    if (run.length === 1 && isHeadingLine(run[0] ?? "", nextAfterRun) && nextAfterRun !== undefined) {
      out.push(`${hashes} ${run[0]}`, "");
      underHeading = true;
      continue;
    }
    let body = run;
    const justHeaded = /^#{1,6}\s/.test(out.filter(Boolean).at(-1) ?? "");
    if (!justHeaded && run.length > 1 && isHeadingLine(run[0] ?? "", run[1]) && !isLeadIn(run[0] ?? "")) {
      out.push(`${hashes} ${run[0]}`, "");
      underHeading = true;
      body = run.slice(1);
    }
    out.push(...organizeRun(body, underHeading), "");
  }
  return out.join("\n");
}

function organizeRun(run: string[], underHeading: boolean): string[] {
  // Rejoin lines that are wrapped mid-sentence (the next one starts lowercase).
  const joined: string[] = [];
  for (const l of run) {
    const prev = joined.at(-1);
    const isBullet = BULLET_LINE.test(l) || /^[-*–]\s+\S/.test(l) || /^\d{1,2}[.)]\s+\S/.test(l);
    if (prev !== undefined && !isBullet && /^[a-z(]/.test(l) && !TERMINAL.test(prev) && !isLeadIn(prev)) joined[joined.length - 1] = `${prev} ${l}`;
    else joined.push(l);
  }
  const marked = joined.map((l) => {
    if (BULLET_LINE.test(l)) return { bullet: true, text: l.replace(BULLET_LINE, "") };
    const dash = /^[-*–]\s+(\S.*)$/.exec(l);
    if (dash) return { bullet: true, text: dash[1] ?? "" };
    return { bullet: /^\d{1,2}[.)]\s+\S/.test(l) ? null : false, text: l };
  });
  if (joined.length === 1) {
    const only = marked[0];
    return [only?.bullet ? `- ${only.text}` : (only?.text ?? "")];
  }
  if (joined.every((l) => LABEL_VALUE.test(l))) {
    return joined.map((l) => {
      const m = LABEL_VALUE.exec(l) as RegExpExecArray;
      return `- **${m[1]}:** ${m[2]}`;
    });
  }
  const anyBullets = marked.some((m) => m.bullet);
  const allSentences = joined.every((l) => TERMINAL.test(l) || /:$/.test(l) || l.length > 30);
  if (!anyBullets && !underHeading && allSentences && joined.length <= 4) {
    // Separate paragraphs typed one per line.
    return joined.flatMap((l, k) => (k ? ["", l] : [l]));
  }
  // Pair "Short lead-in." lines with the explanation that follows them.
  const pairs = joined.some((l, k) => isLeadIn(l) && joined[k + 1] !== undefined && !isLeadIn(joined[k + 1] as string) && !marked[k + 1]?.bullet);
  const items: string[] = [];
  for (let k = 0; k < marked.length; k++) {
    const m = marked[k] as { bullet: boolean | null; text: string };
    if (m.bullet === null) {
      items.push(m.text);
      continue;
    }
    const next = joined[k + 1];
    if (pairs && isLeadIn(m.text) && next !== undefined && !isLeadIn(next) && !marked[k + 1]?.bullet) {
      items.push(`- ${wrap(m.text, "**")} ${next}`);
      k++;
      continue;
    }
    if (pairs) {
      const lead = /^([^.!?]{3,80}[.!?])\s+(\S.*)$/.exec(m.text);
      if (lead && isLeadIn(lead[1] ?? "")) {
        items.push(`- ${wrap(lead[1] ?? "", "**")} ${lead[2]}`);
        continue;
      }
    }
    items.push(`- ${m.text}`);
  }
  return items;
}
