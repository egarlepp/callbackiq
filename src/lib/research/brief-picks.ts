/*
 * The company brief as one list of sections, the brief's own followed by the
 * ones Dig deeper added later, so a job can choose which of them go into
 * "What Claude sees" and which a cheat sheet may draw on. Pure and local: no
 * section is reworded, only kept or left out.
 */
import { briefSections, slugify } from "./brief-sections";

export interface BriefPart {
  markdown: string;
  /** Such as "Added Dec 17"; null for the brief itself. */
  note: string | null;
}

export interface CompanySection {
  /** Stable across visits: the title as a slug, numbered when two sections share a title. */
  key: string;
  title: string;
  /** The section's Markdown without its heading. */
  body: string;
  /** When Dig deeper added it; null for a section of the brief itself. */
  added: string | null;
  /** 0 for the brief, then 1, 2, … for each addition, oldest first. */
  part: number;
  chars: number;
}

export interface CompanySections {
  /** Text above the brief's first heading, if any. Always kept. */
  intro: string;
  sections: CompanySection[];
}

/** The list of pages a brief cites is never a section to choose: it only costs characters. */
const SOURCES = /^sources?$/i;

/** The keys of `titles`, in order: each title's slug, with "-2", "-3" for repeats. */
export function sectionKeys(titles: readonly string[]): string[] {
  const used = new Map<string, number>();
  return titles.map((t) => {
    const base = slugify(t);
    const n = (used.get(base) ?? 0) + 1;
    used.set(base, n);
    return n === 1 ? base : `${base}-${n}`;
  });
}

/** Every section of a brief and of what was added to it, in the order the company page shows them. */
export function companySections(markdown: string, additions: readonly BriefPart[] = []): CompanySections {
  const own = briefSections(markdown);
  const all = [
    ...own.sections.map((s) => ({ ...s, added: null as string | null, part: 0 })),
    ...additions.flatMap((a, i) => briefSections(a.markdown).sections.map((s) => ({ ...s, added: a.note ?? "Added", part: i + 1 }))),
  ];
  const keys = sectionKeys(all.map((s) => s.title));
  return {
    intro: own.intro,
    sections: all
      .map((s, i) => ({ key: keys[i] as string, title: s.title, body: s.body, added: s.added, part: s.part, chars: s.body.length }))
      .filter((s) => !SOURCES.test(s.title.trim())),
  };
}

/** The off list as saved, kept to keys that still exist. */
export function cleanOff(off: readonly string[] | null | undefined, sections: readonly Pick<CompanySection, "key">[]): string[] {
  const known = new Set(sections.map((s) => s.key));
  return [...new Set(off ?? [])].filter((k) => known.has(k));
}

/** The brief as Markdown again, without the sections in `off`. Empty when nothing is left. */
export function pickedMarkdown(parts: CompanySections, off: readonly string[] | null | undefined): string {
  const skip = new Set(off ?? []);
  const kept = parts.sections.filter((s) => !skip.has(s.key) && s.body.trim());
  return [parts.intro, ...kept.map((s) => `## ${s.title}\n${s.body}`)].filter((t) => t.trim()).join("\n\n");
}
