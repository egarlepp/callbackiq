/*
 * Reads a company research brief (Markdown written by Claude from web
 * searches) for the job page: the opening section to show first, and the
 * people the brief names in its "Key people" section. Pure and local. The
 * brief is web-derived text, so everything here is trimmed, capped and kept
 * as plain text; nothing is added to the user's data without a click.
 */

export const KEY_PEOPLE_HEADING = "Key people";
export const MAX_BRIEF_PEOPLE = 12;
const NAME_MAX = 120;
const TITLE_MAX = 160;

export interface BriefPerson {
  name: string;
  title: string | null;
}

const HEADING = /^##\s+(.+?)\s*#*\s*$/;

/** Splits a brief at its "## " headings; text before the first heading is kept as an untitled section. */
function sections(markdown: string): { heading: string | null; body: string }[] {
  const out: { heading: string | null; lines: string[] }[] = [{ heading: null, lines: [] }];
  for (const line of markdown.replace(/\r\n/g, "\n").split("\n")) {
    const m = HEADING.exec(line);
    if (m) out.push({ heading: (m[1] ?? "").trim(), lines: [] });
    else out[out.length - 1]?.lines.push(line);
  }
  return out.map((s) => ({ heading: s.heading, body: s.lines.join("\n").trim() })).filter((s) => s.heading !== null || s.body.length > 0);
}

const rebuild = (parts: { heading: string | null; body: string }[]) =>
  parts
    .map((s) => (s.heading ? `## ${s.heading}\n${s.body}` : s.body))
    .join("\n\n")
    .trim();

/**
 * The brief's first section (with any text above it) as `lead`, and everything
 * after it as `rest`, which is empty when the brief has one section.
 */
export function splitBriefLead(markdown: string): { lead: string; rest: string } {
  const all = sections(markdown);
  const firstHeading = all.findIndex((s) => s.heading !== null);
  if (firstHeading === -1) return { lead: markdown.trim(), rest: "" };
  return { lead: rebuild(all.slice(0, firstHeading + 1)), rest: rebuild(all.slice(firstHeading + 1)) };
}

/** Removes HTML-like tags until none are left, so "<<b>script>" cannot leave a tag behind. */
function stripTags(s: string): string {
  let prev: string;
  let out = s;
  do {
    prev = out;
    out = out.replace(/<[^<>]*>/g, "");
  } while (out !== prev);
  return out;
}

// Plain text only: tags, then any stray "<" or ">", then Markdown links and emphasis.
const clean = (s: string, max: number) =>
  stripTags(s)
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_`<>]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.;,]$/, "")
    .slice(0, max)
    .trim();

/** A plausible person's name: two to five words, letters first, no sentence punctuation. */
function looksLikeName(name: string): boolean {
  const words = name.split(" ");
  return words.length >= 2 && words.length <= 5 && /^\p{L}/u.test(name) && !/[:;!?()]/.test(name) && !/\d/.test(name);
}

/**
 * People named in the brief's "Key people" section, one "- " bullet each, as
 * "Name: Title", "Name, Title" or "Name (Title)", or "Name - Title" with any
 * dash. Duplicates (same name, any case) and lines that do not read as a
 * name are dropped. Briefs written before the section existed give [].
 */
export function briefPeople(markdown: string): BriefPerson[] {
  const section = sections(markdown).find((s) => s.heading?.toLowerCase() === KEY_PEOPLE_HEADING.toLowerCase());
  if (!section) return [];
  const seen = new Set<string>();
  const out: BriefPerson[] = [];
  for (const raw of section.body.split("\n")) {
    const line = raw.trim();
    if (!/^[-*]\s+/.test(line)) continue;
    const item = clean(line.replace(/^[-*]\s+/, ""), NAME_MAX + TITLE_MAX + 10);
    const m = /^(.+?)\s*(?::|,|\s[-–—]\s|\()\s*(.+?)\)?$/.exec(item);
    const name = clean(m ? (m[1] ?? "") : item, NAME_MAX);
    const title = m ? clean(m[2] ?? "", TITLE_MAX) || null : null;
    if (!looksLikeName(name) || /^(none|no one|not)\b/i.test(name)) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ name, title });
    if (out.length >= MAX_BRIEF_PEOPLE) break;
  }
  return out;
}
