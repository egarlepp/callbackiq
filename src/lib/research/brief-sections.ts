/*
 * Splits a company research brief (Markdown written by Claude) at its "## "
 * headings, so the company page can show each section on its own, folded or
 * open, with links to each. Pure and local; the text stays plain Markdown for
 * PlainMarkdown to render.
 */

export interface BriefSection {
  /** A page-unique anchor, such as "brief-recent-news". */
  id: string;
  title: string;
  /** The section's Markdown without its heading. */
  body: string;
}

export interface BriefParts {
  /** Text above the first heading, if any. */
  intro: string;
  sections: BriefSection[];
}

const HEADING = /^##\s+(.+?)\s*#*\s*$/;

/** "Recent news" -> "recent-news"; letters and digits in any script are kept. */
export function slugify(title: string): string {
  return (
    title
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^\p{L}\p{N}]+/gu, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "section"
  );
}

/** Cleans a heading for display and for its anchor: drops Markdown emphasis and links. */
function headingText(raw: string): string {
  return raw
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_`]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function briefSections(markdown: string, prefix = "brief"): BriefParts {
  const intro: string[] = [];
  const sections: { title: string; lines: string[] }[] = [];
  for (const line of markdown.replace(/\r\n/g, "\n").split("\n")) {
    const m = HEADING.exec(line);
    if (m) sections.push({ title: headingText(m[1] ?? "") || "Untitled", lines: [] });
    else (sections[sections.length - 1]?.lines ?? intro).push(line);
  }
  const used = new Map<string, number>();
  return {
    intro: intro.join("\n").trim(),
    sections: sections.map((s) => {
      const base = `${prefix}-${slugify(s.title)}`;
      const n = (used.get(base) ?? 0) + 1;
      used.set(base, n);
      return { id: n === 1 ? base : `${base}-${n}`, title: s.title, body: s.lines.join("\n").trim() };
    }),
  };
}

/**
 * The sections that mention `needle` (ignoring case), each with how many
 * times, in its title or text. Matching is on the plain words, so Markdown
 * marks such as "**" never hide a match.
 */
export function matchSections(sections: readonly BriefSection[], needle: string): Map<string, number> {
  const out = new Map<string, number>();
  const n = needle.trim().toLowerCase();
  if (!n) return out;
  for (const s of sections) {
    const text = `${s.title}\n${s.body}`.replace(/\*\*|__|`/g, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").toLowerCase();
    let count = 0;
    for (let at = text.indexOf(n); at >= 0; at = text.indexOf(n, at + n.length)) count += 1;
    if (count) out.set(s.id, count);
  }
  return out;
}
