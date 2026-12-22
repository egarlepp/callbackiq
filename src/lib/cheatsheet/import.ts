import type { CheatSheetContent, SheetItem, SheetSource } from "../db/schema";
import { formatBytes } from "../format-bytes";
import { clip, emptyContent, item, OTHER_SECTION, sectionByKey, SECTION_KEYS } from "./model";

/*
 * Bringing a sheet back into the app: the reply to a prompt pack (its JSON
 * block), a sheet saved from claude.ai as HTML, or Markdown and plain text.
 * Parsing happens on this computer, with no Claude call. HTML is read for its
 * text only and never shown as HTML, because it may carry scripts or text
 * planted by a web page.
 *
 * Markers in the text link lines to evidence: [F7c91ab] is a verified fact
 * (F plus the first characters of its id, as the prompt pack lists them) and
 * [S2] is the second source in the list.
 */

/** The most readable text a sheet may have. A page's scripts, styles and embedded images are not text and never count. */
export const MAX_IMPORT_CHARS = 200_000;

export type FileOnly = "long" | "no_text";

export interface ParsedSheet {
  content: CheatSheetContent;
  sources: SheetSource[];
  /** How the text was read. */
  format: "json" | "html" | "markdown";
  /** Lines that matched no section and went to Other notes. */
  unsorted: number;
  /** Lines found in the text. The sections hold fewer when some ran past their caps. */
  lines: number;
  /** The text as a person reads it: the input itself, or a page's words without its markup. */
  readable: string;
  /** Whether the page carries scripts. They never run inside the app. */
  scripts: boolean;
  /**
   * Set when no sections were made and the sheet is only its file: "long" is
   * over MAX_IMPORT_CHARS, "no_text" a page whose own scripts write its text
   * (or one with none).
   */
  fileOnly: FileOnly | null;
}

export class SheetImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SheetImportError";
  }
}

/** The alias a prompt pack uses for a fact: F plus the first 7 characters of its id, without dashes. */
export const factAlias = (factId: string): string => `F${factId.replace(/-/g, "").slice(0, 7)}`;

const FACT_MARK = /\[(F[0-9a-f]{4,32})\]/gi;
const SOURCE_MARK = /\[S(\d{1,3})\]/gi;

/** Pulls [F…] and [S…] markers out of a line. Fact aliases resolve against the ids given; unknown ones are dropped. */
export function readMarkers(text: string, factIds: readonly string[]): { text: string; factIds: string[]; sources: number[] } {
  const facts = new Set<string>();
  const sources = new Set<number>();
  for (const m of text.matchAll(FACT_MARK)) {
    const alias = (m[1] ?? "").slice(1).toLowerCase();
    const hits = factIds.filter((id) => id.replace(/-/g, "").toLowerCase().startsWith(alias));
    if (hits.length === 1 && hits[0]) facts.add(hits[0]);
  }
  for (const m of text.matchAll(SOURCE_MARK)) sources.add(Number(m[1]) - 1);
  const clean = text.replace(FACT_MARK, "").replace(SOURCE_MARK, "").replace(/\s+([.,;:!?])/g, "$1").replace(/\s{2,}/g, " ").trim();
  return { text: clean, factIds: [...facts], sources: [...sources].filter((n) => n >= 0) };
}

// ── Section matching ────────────────────────────────────────────────────────

const HEADING_RULES: readonly [RegExp, string][] = [
  [/common ground/, "common"],
  [/numbers to know|key numbers/, "numbers"],
  [/^competitors$|competitors? and how|how (they|competitors) differ/, "competitors"],
  [/(their|named|key) customers|customer (stories|list)/, "customers"],
  [/(their|company) language|phrases they use|how they talk/, "language"],
  [/compliance|regulation and/, "compliance"],
  [/tech(nology)? stack|their stack/, "stack"],
  [/topics and depth/, "topics"],
  [/fundamentals to refresh/, "fundamentals"],
  [/(team|org|services|department) (likely )?owns|what .* owns/, "org"],
  [/your stories|^stories/, "stories"],
  [/first 90 days|30.?60.?90|90 day plan|likely prompt/, "plan"],
  [/check what you said|what you (already )?said/, "said"],
  [/how to read (them|him|her)|read (them|him|her|the room)|what (they|he|she) will test/, "read"],
  [/questions? (for|to ask)|ask (them|the)/, "ask"],
  [/tell me about yourself|^intro|elevator/, "intro"],
  [/lead with/, "lead"],
  [/maps to/, "maps"],
  [/snapshot|at a glance|company (facts|profile)/, "snapshot"],
  [/news/, "news"],
  [/knock ?out|risks?|watch out|red flags/, "risks"],
  [/what they (sell|do)|products?|offerings?|in plain terms/, "sells"],
  [/terms|glossary|acronyms|vocabulary/, "terms"],
  [/who you.?re meeting|interviewers?|^who .+ (is|are)$|about (him|her|them)/, "people"],
  [/how .*(go|run)|agenda|timeline|run of show/, "flow"],
  [/expected|likely questions|your stories|stories|motivation|fit/, "expected"],
  [/rivals?|competitors?|who buys|competition|the space/, "rivals"],
  [/basics|regulations?|industry|how .* makes? money/, "basics"],
  [/^sources?$|^references$/, "sources"],
];

/** The section a heading belongs to, or null when none fits. */
export function sectionForHeading(heading: string): string | null {
  const h = heading.toLowerCase().replace(/[^a-z0-9' ]+/g, " ").replace(/\s+/g, " ").trim();
  if (!h) return null;
  for (const [re, key] of HEADING_RULES) if (re.test(h)) return key;
  return null;
}

// ── HTML to lines ───────────────────────────────────────────────────────────

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", mdash: "—", ndash: "–", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", hellip: "…", middot: "·", rarr: "→", times: "×" };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : "";
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

const BLOCK_OPEN = /<!--|<(script|style|head|noscript|template|svg)\b/gi;

/**
 * A page without the parts nobody reads: comments, scripts, styles, drawings
 * and images embedded as data. One pass, so a page of several megabytes is
 * quick. `scriptChars` is how much of it was script.
 */
export function stripPage(html: string): { markup: string; scriptChars: number } {
  let markup = "";
  let scriptChars = 0;
  let at = 0;
  const unclosed = new Set<string>();
  const open = new RegExp(BLOCK_OPEN);
  for (let m = open.exec(html); m; m = open.exec(html)) {
    const tag = m[1]?.toLowerCase() ?? "";
    if (unclosed.has(tag)) continue;
    // As a browser reads them: "--!>" ends a comment too, and an end tag may carry extra text.
    const close = tag ? new RegExp(`</${tag}\\b[^<>]*>`, "gi") : /--!?>/g;
    close.lastIndex = open.lastIndex;
    if (!close.exec(html)) {
      unclosed.add(tag);
      continue;
    }
    if (tag === "script") scriptChars += close.lastIndex - m.index;
    // A script kept in the head still counts as the page having scripts.
    if (tag === "head") for (const s of html.slice(m.index, close.lastIndex).matchAll(/<script\b/gi)) scriptChars += s[0].length;
    markup += `${html.slice(at, m.index)} `;
    at = close.lastIndex;
    open.lastIndex = at;
  }
  markup += html.slice(at);
  return { markup: markup.replace(/data:[a-z0-9.+/-]+(?:;[a-z0-9=-]+)*,[^"'\s)>]*/gi, ""), scriptChars };
}

/** The sheet's text as Markdown-like lines: "## " headings, "- " items, "label :: text" pairs. Links are collected. */
export function htmlToLines(html: string): { lines: string[]; links: SheetSource[] } {
  let s = stripPage(html).markup;
  const links: SheetSource[] = [];
  s = s.replace(/<a\b[^>]*?href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, inner: string) => {
    const title = decodeEntities(inner.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
    if (/^https?:\/\//i.test(href)) links.push({ title: title || href, url: decodeEntities(href) });
    return ` ${inner} `;
  });
  s = s
    .replace(/<dt\b[^>]*>((?:(?!<\/dt>)[\s\S])*)<\/dt>\s*<dd\b[^>]*>([\s\S]*?)<\/dd>/gi, "\n- $1 :: $2\n")
    .replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_m, level: string, inner: string) => `\n${"#".repeat(Number(level))} ${inner.replace(/<[^>]+>/g, " ")}\n`)
    .replace(/<footer\b[^>]*>/gi, "\n## Sources\n")
    .replace(/<li\b[^>]*>\s*<(b|strong)\b[^>]*>([\s\S]*?)<\/\1>/gi, "\n- $2 :: ")
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(/<(strong|b)\b[^>]*>((?:(?!<\/\1>)[\s\S])*)<\/\1>\s*<br\s*\/?>/gi, "\n- $2 :: ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/?(p|div|section|article|header|footer|main|ul|ol|dl|dt|dd|tr|table|blockquote|aside|nav)\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  const lines = decodeEntities(s)
    .split("\n")
    .map((l) => l.replace(/[ \t\u00a0]+/g, " ").trim())
    .filter((l) => l && l !== "-" && l !== "- ::");
  return { lines, links };
}

// ── Lines to a sheet ────────────────────────────────────────────────────────

function splitLabel(line: string, labeled: boolean): { label: string; text: string } {
  const pair = /^(.{1,120}?)\s*::\s*([\s\S]*)$/.exec(line);
  if (pair) return { label: (pair[1] ?? "").trim(), text: (pair[2] ?? "").replace(/^[:\-–—]\s*/, "").trim() };
  if (labeled) {
    const colon = /^([^:]{2,60}):\s+(.+)$/.exec(line);
    const [, label = "", text = ""] = colon ?? [];
    if (colon && !/^https?$/i.test(label)) return { label: label.trim(), text: text.trim() };
  }
  return { label: "", text: line };
}

/** What the sections hold, before what was read is added to it. */
type SheetSections = Omit<ParsedSheet, "readable" | "scripts" | "fileOnly">;

const lineCount = (content: CheatSheetContent): number => Object.values(content.sections).reduce((n, list) => n + list.length, 0);

/** Builds a sheet from heading-and-bullet lines. */
export function linesToSheet(lines: readonly string[], factIds: readonly string[], links: readonly SheetSource[] = []): SheetSections {
  const content = emptyContent();
  const sources: SheetSource[] = [...links];
  let current: string | null = null;
  let title = "";
  let unsorted = 0;
  let subLabel = "";
  const push = (key: string, it: SheetItem) => {
    (content.sections[key] ??= []).push(it);
  };
  for (const raw of lines) {
    const heading = /^(#{1,6})\s+(.+)$/.exec(raw);
    if (heading) {
      const h = (heading[2] ?? "").trim();
      const key = sectionForHeading(h);
      // A sub-heading no section claims (such as "How a carrier makes money" under
      // industry basics) labels the lines under it, in the section it sits in.
      if ((!key || key === current) && current && current !== "sources" && (heading[1] ?? "").length >= 3) {
        subLabel = clip(h, 120);
        continue;
      }
      subLabel = "";
      if (!title && !key && !content.headline) {
        title = h;
        current = null;
        continue;
      }
      current = key ?? "other";
      if (!key) push("other", item("", { label: clip(h, 120) }));
      continue;
    }
    const line = raw.replace(/^[-*•]\s*/, "").trim();
    if (!line) continue;
    if (current === "sources") {
      const url = /(https?:\/\/\S+)/.exec(line)?.[1];
      if (url) sources.push({ title: line.replace(url, "").replace(/^\[S\d+\]\s*/, "").trim() || url, url });
      else push("other", item(line, { label: "Sources" }));
      continue;
    }
    if (current === null) {
      if (!content.headline) {
        content.headline = clip(title ? `${title}: ${line}` : line, 300);
        continue;
      }
      push("other", item(line));
      unsorted += 1;
      continue;
    }
    let key = current;
    let body = line;
    const lead = /^lead with:?\s*(.*)$/i.exec(line);
    if (key === "intro" && lead) {
      key = "lead";
      body = lead[1] ?? "";
    }
    const def = sectionByKey.get(key);
    const split = splitLabel(body, Boolean(def?.label));
    const label = split.label || subLabel;
    subLabel = "";
    const marks = readMarkers(split.text, factIds);
    push(key, item(marks.text, { label: readMarkers(label, factIds).text, factIds: marks.factIds, sources: marks.sources }));
    if (current === "other") unsorted += 1;
  }
  if (!content.headline && title) content.headline = clip(title, 300);
  return { content: spillOverflow(content), sources, format: "markdown", unsorted, lines: lineCount(content) };
}

/** Lines past a section's cap move to Other notes rather than being lost. */
function spillOverflow(content: CheatSheetContent): CheatSheetContent {
  const sections: Record<string, SheetItem[]> = {};
  const extra: SheetItem[] = [];
  for (const [key, list] of Object.entries(content.sections)) {
    const def = sectionByKey.get(key);
    if (!def) {
      extra.push(...list);
      continue;
    }
    sections[key] = list.slice(0, def.maxItems);
    for (const it of list.slice(def.maxItems)) extra.push({ ...it, label: it.label || def.title });
  }
  if (extra.length) sections.other = [...(sections.other ?? []), ...extra].slice(0, OTHER_SECTION.maxItems);
  return { ...content, sections };
}

// ── JSON (the prompt pack's reply) ──────────────────────────────────────────

interface JsonItem {
  label?: unknown;
  text?: unknown;
  facts?: unknown;
  sources?: unknown;
  estimate?: unknown;
}

/** Finds the JSON object in a reply: a ```json block, or the whole text when it is JSON. */
export function findJsonBlock(text: string): unknown | null {
  const fenced = [...text.matchAll(/```(?:json)?\s*\n([\s\S]*?)\n```/gi)].map((m) => m[1] ?? "");
  for (const candidate of [...fenced.reverse(), text.trim()]) {
    if (!candidate.trimStart().startsWith("{")) continue;
    try {
      return JSON.parse(candidate);
    } catch {
      continue;
    }
  }
  return null;
}

const str = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");

export function jsonToSheet(data: unknown, factIds: readonly string[]): SheetSections | null {
  if (!data || typeof data !== "object") return null;
  const obj = data as { headline?: unknown; pills?: unknown; sections?: unknown; sources?: unknown };
  if (!obj.sections || typeof obj.sections !== "object") return null;
  const content = emptyContent();
  content.headline = str(obj.headline);
  content.pills = Array.isArray(obj.pills) ? obj.pills.map(str).filter(Boolean) : [];
  let unsorted = 0;
  for (const [rawKey, list] of Object.entries(obj.sections as Record<string, unknown>)) {
    if (!Array.isArray(list)) continue;
    const key = SECTION_KEYS.includes(rawKey) ? rawKey : (sectionForHeading(rawKey) ?? "other");
    for (const entry of list as (JsonItem | string)[]) {
      const e: JsonItem = typeof entry === "string" ? { text: entry } : (entry ?? {});
      const marks = readMarkers(str(e.text), factIds);
      const label = readMarkers(str(e.label), factIds);
      const extraFacts = Array.isArray(e.facts) ? e.facts.map((f) => readMarkers(`[${str(f).replace(/^\[|\]$/g, "")}]`, factIds).factIds).flat() : [];
      const extraSources = Array.isArray(e.sources) ? e.sources.map((n) => Number(String(n).replace(/^\[?S/i, "").replace(/\]$/, "")) - 1) : [];
      (content.sections[key] ??= []).push(
        item(marks.text, {
          label: label.text,
          factIds: [...marks.factIds, ...label.factIds, ...extraFacts],
          sources: [...marks.sources, ...label.sources, ...extraSources].filter((n) => Number.isInteger(n) && n >= 0),
          flag: e.estimate === true ? "estimate" : null,
        }),
      );
      if (key === "other") unsorted += 1;
    }
  }
  const sources: SheetSource[] = Array.isArray(obj.sources)
    ? (obj.sources as unknown[]).flatMap((s) => {
        if (typeof s === "string") {
          const url = /(https?:\/\/\S+)/.exec(s)?.[1];
          return url ? [{ title: s.replace(url, "").trim() || url, url }] : [];
        }
        const o = (s ?? {}) as { title?: unknown; url?: unknown };
        return str(o.url) ? [{ title: str(o.title) || str(o.url), url: str(o.url) }] : [];
      })
    : [];
  return { content: spillOverflow(content), sources, format: "json", unsorted, lines: lineCount(content) };
}

/** Refuses a file over the size limit, with its size. */
export function fileTooBig(bytes: number, max: number): SheetImportError {
  return new SheetImportError(
    `This sheet was not attached because the file is too big: ${formatBytes(bytes)}, and the limit is ${formatBytes(max)}. Large pictures are the usual cause: save it without them, or paste its text here.`,
  );
}

function onlyFile(format: ParsedSheet["format"], readable: string, scripts: boolean, fileOnly: FileOnly): ParsedSheet {
  return { content: emptyContent(), sources: [], format, unsorted: 0, lines: readable ? readable.split("\n").length : 0, readable, scripts, fileOnly };
}

/**
 * Reads whatever came back: JSON (alone or in a ```json block) first, then
 * HTML, then Markdown or plain text.
 */
export function parseSheetText(input: string, factIds: readonly string[]): ParsedSheet {
  const text = input.replace(/\r\n?/g, "\n");
  if (!text.trim()) throw new SheetImportError("There is nothing to import: paste the reply or choose a file.");
  const json = findJsonBlock(text);
  if (json) {
    const parsed = jsonToSheet(json, factIds);
    if (parsed) {
      if (text.length > MAX_IMPORT_CHARS) return onlyFile("json", text, false, "long");
      return { ...parsed, readable: text, scripts: false, fileOnly: null };
    }
  }
  if (/<(html|body|main|section|div|h[1-6]|dl|ul)\b/i.test(text)) {
    const { scriptChars } = stripPage(text);
    const { lines, links } = htmlToLines(text);
    const readable = lines.join("\n");
    // A page its scripts draw in the browser holds next to no text of its own.
    if (readable.length > MAX_IMPORT_CHARS) return onlyFile("html", readable, scriptChars > 0, "long");
    const sheet = linesToSheet(lines, factIds, links);
    if (!readable || (sheet.lines === 0 && readable.length < 100 && scriptChars > 1_000)) return onlyFile("html", readable, scriptChars > 0, "no_text");
    return { ...sheet, format: "html", readable, scripts: scriptChars > 0, fileOnly: null };
  }
  if (text.length > MAX_IMPORT_CHARS) return onlyFile("markdown", text, false, "long");
  return { ...linesToSheet(text.split("\n"), factIds), readable: text, scripts: false, fileOnly: null };
}
