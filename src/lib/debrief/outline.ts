/*
 * The debrief's "What they asked and what you discussed" is kept as plain
 * text in a light outline shape, so it reads well and stays easy to edit:
 *
 *   ## Career background
 *   - Built SE teams at two software companies, 6 to 14 people
 *   - Led the Americas team of 30
 *
 * A line starting with "## " is a topic heading, a line starting with "- "
 * is a point under it. Anything else is a plain line. Older debriefs (one
 * "Topic: what you covered" line each) still read fine: each such line shows
 * as a topic with its point.
 */

export interface OutlineSection {
  /** null for points written before any heading. */
  heading: string | null;
  points: string[];
}

const HEADING = /^#{1,6}\s+/;
const BULLET = /^(?:[-*•]|\d+[.)])\s+/;
/** "Topic: what was covered", as older synopses were written. */
const LABELLED = /^([^:]{2,80}):\s+(.+)$/;

/** Reads outline text into topics and their points. Never throws. */
export function parseOutline(text: string): OutlineSection[] {
  const out: OutlineSection[] = [];
  let current: OutlineSection | null = null;
  const hasHeadings = text.split("\n").some((l) => HEADING.test(l.trim()));
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    if (HEADING.test(line)) {
      current = { heading: line.replace(HEADING, "").trim(), points: [] };
      out.push(current);
      continue;
    }
    const point = line.replace(BULLET, "").trim();
    const labelled =
      !hasHeadings && !BULLET.test(line) ? LABELLED.exec(line) : null;
    if (labelled) {
      current = null;
      out.push({ heading: (labelled[1] ?? "").trim(), points: [(labelled[2] ?? "").trim()] });
      continue;
    }
    if (!current) {
      current = { heading: null, points: [] };
      out.push(current);
    }
    current.points.push(point);
  }
  return out.filter((s) => s.heading || s.points.length);
}

/** Writes topics back as outline text, the shape the editor and the model use. */
export function formatOutline(sections: readonly OutlineSection[]): string {
  return sections
    .map((s) =>
      [s.heading ? `## ${s.heading}` : null, ...s.points.map((p) => `- ${p}`)]
        .filter((l): l is string => l !== null)
        .join("\n"),
    )
    .filter(Boolean)
    .join("\n\n");
}

/** The outline on one line, for prompts and one-line summaries: "Topic: a; b. Next topic: c." */
export function flattenOutline(text: string): string {
  return parseOutline(text)
    .map((s) => {
      const points = s.points.join("; ");
      if (!s.heading) return points;
      return points ? `${s.heading}: ${points}` : s.heading;
    })
    .filter(Boolean)
    .map((l) => (/[.!?]$/.test(l) ? l : `${l}.`))
    .join(" ");
}

/** Points written as a bulleted list, one per line, for "What went well" and "What to do better". */
export function formatPoints(points: readonly string[]): string {
  return points.map((p) => `- ${p}`).join("\n");
}
