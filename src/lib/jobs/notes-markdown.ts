import { looksLikeMarkdown } from "@/lib/ingest/posting-markdown";

/*
 * Lays out the short notes a person types about a job (Your summary, What's in
 * it for me) as Markdown, for display only: what is stored is never changed.
 * Text that is already Markdown is kept as written. Otherwise a short line
 * with no end punctuation that has lines under it becomes a heading,
 * "Label: value" lines become bullets with the label bold, runs of short lines
 * become bullets, and sentences stay paragraphs.
 */

const TERMINAL = /[.!?;,]["'’”)]?$/;
const BULLET = /^\s*(?:[-*–•·▪◦●○]|\d{1,2}[.)])\s+/;
const LABEL_VALUE = /^([A-Z][^:]{0,40}):\s+(\S.*)$/;
const words = (s: string) => s.split(/\s+/).filter(Boolean).length;

const isLabelValue = (s: string) => {
  const m = LABEL_VALUE.exec(s);
  return !!m && words(m[1] ?? "") <= 5;
};
const isShort = (s: string) => words(s) <= 12 && !TERMINAL.test(s);
const titleCased = (s: string) => {
  const long = s.split(/\s+/).filter((w) => w.replace(/\W/g, "").length >= 4);
  return long.length > 0 && long.every((w) => /^[A-Z0-9"'“(]/.test(w));
};

/** A short line with no end punctuation that heads what follows: it ends in a colon, is in title case, or opens its block. */
function isHeading(line: string, opensBlock: boolean): boolean {
  if (BULLET.test(line) || isLabelValue(line)) return false;
  const t = line.replace(/:$/, "");
  if (words(t) > 6 || t.length > 50 || TERMINAL.test(t) || !/^[A-Z0-9"'“(]/.test(t)) return false;
  return /:$/.test(line) || titleCased(t) || opensBlock;
}

function groupToMarkdown(group: string[]): string[][] {
  const listy = group.length > 1 ? group.every((l) => BULLET.test(l) || isLabelValue(l) || isShort(l)) : group.every((l) => BULLET.test(l) || isLabelValue(l));
  if (!listy) return group.map((l) => [l]);
  return [
    group.map((l) => {
      const s = l.replace(BULLET, "");
      return isLabelValue(s) ? s.replace(LABEL_VALUE, "- **$1:** $2") : `- ${s}`;
    }),
  ];
}

export function organizeNotes(raw: string): string {
  const text = raw.replace(/\r\n?/g, "\n").replace(/\u00A0/g, " ").trim();
  if (!text || looksLikeMarkdown(text)) return text;
  const blocks = text
    .split(/\n\s*\n/)
    .map((b) => b.split("\n").map((l) => l.trim()).filter(Boolean))
    .filter((b) => b.length);
  const out: string[][] = [];
  blocks.forEach((run, bi) => {
    let group: string[] = [];
    const flush = () => {
      if (group.length) out.push(...groupToMarkdown(group));
      group = [];
    };
    run.forEach((line, k) => {
      const hasNext = k < run.length - 1 || bi < blocks.length - 1;
      if (hasNext && isHeading(line, k === 0)) {
        flush();
        out.push([`### ${line.replace(/:$/, "")}`]);
      } else group.push(line);
    });
    flush();
  });
  return out.map((b) => b.join("\n")).join("\n\n");
}
