import { evidenceHits } from "./fit";

/*
 * A job description's Markdown as blocks the posting view can draw: headings,
 * paragraphs, (nested) lists, tables and rules, with bold, italic and links
 * inline. Evidence quotes are matched against the posting's words with the
 * Markdown markers taken out, so a quote still lights up after the posting
 * was organized, even across a heading and the line below it.
 */

export interface PostingPiece {
  text: string;
  bold?: boolean;
  italic?: boolean;
  href?: string;
  /** Index of the competency whose evidence this piece is part of. */
  competency?: number;
}

export type PostingBlock =
  | { kind: "heading"; level: number; pieces: PostingPiece[] }
  | { kind: "p"; pieces: PostingPiece[] }
  | { kind: "list"; ordered: boolean; start: number; items: { level: number; pieces: PostingPiece[] }[] }
  | { kind: "table"; rows: PostingPiece[][][] }
  | { kind: "rule" };

type Style = Pick<PostingPiece, "bold" | "italic" | "href">;

const safeHref = (url: string): string | undefined => {
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" || u.protocol === "mailto:" ? u.toString() : undefined;
  } catch {
    return undefined;
  }
};

const INLINE = /\*\*(.+?)\*\*|__(.+?)__|(?<![\w*\\])\*(?![\s*])(.+?)(?<![\s\\])\*(?![\w*])|(?<![\w\\])_(?![\s_])(.+?)(?<![\s\\])_(?!\w)|\[([^\]]+)\]\(([^)\s]+)\)/g;

/** Inline Markdown as styled pieces. Anything that isn't bold, italic or a link stays plain text. */
export function inlinePieces(text: string, style: Style = {}): PostingPiece[] {
  const out: PostingPiece[] = [];
  const plain = (s: string) => {
    const t = s.replace(/\\([\\`*_{}[\]()#+\-.!|])/g, "$1");
    if (t) out.push({ text: t, ...style });
  };
  const re = new RegExp(INLINE.source, "g");
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) plain(text.slice(last, m.index));
    const bold = m[1] ?? m[2];
    const italic = m[3] ?? m[4];
    if (bold !== undefined) out.push(...inlinePieces(bold, { ...style, bold: true }));
    else if (italic !== undefined) out.push(...inlinePieces(italic, { ...style, italic: true }));
    else {
      const href = safeHref(m[6] ?? "");
      out.push(...inlinePieces(m[5] ?? "", href ? { ...style, href } : style));
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) plain(text.slice(last));
  return out;
}

const LIST_ITEM = /^(\s*)([-*+•]|(\d{1,3})[.)])\s+(.*)$/;
const TABLE_SEP = /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?$/;
const splitRow = (line: string) =>
  line
    .trim()
    .replace(/^\||\|$/g, "")
    .split(/(?<!\\)\|/)
    .map((c) => c.trim());

export function parsePosting(markdown: string): PostingBlock[] {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const blocks: PostingBlock[] = [];
  let para: string[] = [];
  const flush = () => {
    // Line breaks inside a paragraph are kept: a posting's lines are its own, not wrapped prose.
    if (para.length) blocks.push({ kind: "p", pieces: inlinePieces(para.join("\n")) });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i] ?? "";
    const line = raw.trim();
    if (!line) {
      flush();
      continue;
    }
    const heading = /^(#{1,6})\s+(.*?)\s*#*$/.exec(line);
    if (heading) {
      flush();
      blocks.push({ kind: "heading", level: heading[1]?.length ?? 2, pieces: inlinePieces(heading[2] ?? "") });
      continue;
    }
    if (/^([-*_])(\s*\1){2,}$/.test(line)) {
      flush();
      blocks.push({ kind: "rule" });
      continue;
    }
    if (line.startsWith("|") && TABLE_SEP.test((lines[i + 1] ?? "").trim())) {
      flush();
      const rows: PostingPiece[][][] = [splitRow(line).map((c) => inlinePieces(c, { bold: true }))];
      i += 2;
      while (i < lines.length && (lines[i] ?? "").trim().startsWith("|")) rows.push(splitRow(lines[i++] ?? "").map((c) => inlinePieces(c)));
      i--;
      blocks.push({ kind: "table", rows });
      continue;
    }
    const item = LIST_ITEM.exec(raw);
    if (item) {
      flush();
      const ordered = item[3] !== undefined;
      const level = Math.min(3, Math.round((item[1] ?? "").replace(/\t/g, "    ").length / 3));
      const prev = blocks.at(-1);
      const entry = { level, pieces: inlinePieces(item[4] ?? "") };
      if (prev?.kind === "list" && (prev.ordered === ordered || level > 0)) prev.items.push(entry);
      else blocks.push({ kind: "list", ordered, start: ordered ? Number(item[3]) : 1, items: [entry] });
      continue;
    }
    const prev = blocks.at(-1);
    if (!para.length && prev?.kind === "list" && /^\s{2,}\S/.test(raw)) {
      const last = prev.items.at(-1);
      if (last) last.pieces.push({ text: " " }, ...inlinePieces(line));
      continue;
    }
    if (/ {2}$/.test(raw) || raw.endsWith("\\")) {
      para.push(line.replace(/\\$/, ""));
      flush();
      continue;
    }
    para.push(line);
  }
  flush();
  return blocks;
}

/** Every run of pieces in reading order, so evidence can be matched across the whole posting. */
function runsOf(blocks: PostingBlock[]): PostingPiece[][] {
  const runs: PostingPiece[][] = [];
  for (const b of blocks) {
    if (b.kind === "heading" || b.kind === "p") runs.push(b.pieces);
    else if (b.kind === "list") for (const it of b.items) runs.push(it.pieces);
    else if (b.kind === "table") for (const row of b.rows) for (const c of row) runs.push(c);
  }
  return runs;
}

/** Splits each run's pieces at a set of absolute offsets and tags the pieces inside a hit. */
function tagRun(run: PostingPiece[], offset: number, hits: { start: number; end: number; competency: number }[]): PostingPiece[] {
  const out: PostingPiece[] = [];
  let at = offset;
  for (const p of run) {
    const start = at;
    const end = at + p.text.length;
    at = end;
    const cuts = new Set([start, end]);
    for (const h of hits) {
      if (h.start > start && h.start < end) cuts.add(h.start);
      if (h.end > start && h.end < end) cuts.add(h.end);
    }
    const sorted = [...cuts].sort((a, b) => a - b);
    for (let k = 0; k < sorted.length - 1; k++) {
      const a = sorted[k] as number;
      const b = sorted[k + 1] as number;
      const hit = hits.find((h) => h.start <= a && h.end >= b);
      out.push({ ...p, text: p.text.slice(a - start, b - start), ...(hit ? { competency: hit.competency } : {}) });
    }
  }
  return out;
}

/** The posting's blocks with each competency's evidence marked on the pieces it covers. */
export function highlightPostingBlocks(markdown: string, evidence: readonly (string | null)[]): PostingBlock[] {
  const blocks = parsePosting(markdown);
  const runs = runsOf(blocks);
  const plain = runs.map((r) => r.map((p) => p.text).join("")).join("\n");
  const hits = evidenceHits(plain, evidence);
  if (!hits.length) return blocks;
  const tagged = new Map<PostingPiece[], PostingPiece[]>();
  let offset = 0;
  for (const r of runs) {
    tagged.set(r, tagRun(r, offset, hits));
    offset += r.reduce((n, p) => n + p.text.length, 0) + 1;
  }
  const get = (r: PostingPiece[]) => tagged.get(r) ?? r;
  return blocks.map((b): PostingBlock => {
    if (b.kind === "heading" || b.kind === "p") return { ...b, pieces: get(b.pieces) };
    if (b.kind === "list") return { ...b, items: b.items.map((it) => ({ ...it, pieces: get(it.pieces) })) };
    if (b.kind === "table") return { ...b, rows: b.rows.map((row) => row.map(get)) };
    return b;
  });
}

/** The file name for a posting's Markdown download, such as "Fernbrook Logistics - Head of Product Operations.md". */
export function postingFileName(company: string | null, role: string): string {
  const base = [company, role].filter((s): s is string => Boolean(s && s.trim())).join(" - ") || "Job description";
  const printable = [...base].map((ch) => (ch.charCodeAt(0) < 32 ? " " : ch)).join("");
  return `${printable.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120)} - job description.md`;
}
