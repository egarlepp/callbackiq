import { z } from "zod";
import type { RunOfShowSegment } from "@/lib/db/schema";

/*
 * The run of show for one interview: the call split into parts, each with
 * what to land in it. The app guesses a plan from the interview's name until
 * the user edits it. The same segments drive the timer on the Live view.
 */

export const MAX_SEGMENTS = 8;
export const MAX_SEGMENT_MINUTES = 240;

type Template = { match: RegExp; segments: RunOfShowSegment[] };

const TEMPLATES: readonly Template[] = [
  {
    match: /recruit|screen|phone|talent|hr\b|intro call/i,
    segments: [
      { title: "Intro and your background", minutes: 10, land: "Who you are in 20 seconds, then the two or three jobs that matter here." },
      { title: "Why this role, why now", minutes: 5, land: "A clear reason for this company, tied to what you do best." },
      { title: "Logistics", minutes: 10, land: "Pay range, location, timing and the steps ahead, without surprises." },
      { title: "Your questions", minutes: 5, land: "What the hiring manager cares about most, and what comes next." },
    ],
  },
  {
    match: /panel|loop|onsite|on-site|final/i,
    segments: [
      { title: "Introductions", minutes: 5, land: "Your 20-second intro, and one line on why you are in the room." },
      { title: "Their questions", minutes: 35, land: "Two numbers per answer, under two minutes each; tailor to each person." },
      { title: "Deep dive", minutes: 10, land: "One story told end to end, with the result first." },
      { title: "Your questions and close", minutes: 10, land: "A question for each person, then the next step." },
    ],
  },
  {
    match: /technical|case|demo|present|exercise|whiteboard|coding|design/i,
    segments: [
      { title: "Intro", minutes: 5, land: "Who you are and how you will run the exercise." },
      { title: "Understand the problem", minutes: 10, land: "Ask before you solve: goal, audience, constraints." },
      { title: "Work it through", minutes: 30, land: "Think out loud, show trade-offs, land a clear recommendation." },
      { title: "Their questions", minutes: 10, land: "Defend the choices; say what you would do with more time." },
      { title: "Your questions", minutes: 5, land: "What good looks like in this role, and the next step." },
    ],
  },
  {
    match: /hiring manager|manager|leader|director|vp|head of|executive|exec|ceo|cfo|cto|founder/i,
    segments: [
      { title: "Rapport and intro", minutes: 5, land: "Who you are in 20 seconds, and any knockout risk owned up front." },
      { title: "Their questions", minutes: 15, land: "Two numbers per answer, under two minutes each." },
      { title: "Deep dive: your first 90 days", minutes: 15, land: "A plan they can picture, built around what they care about." },
      { title: "Your questions and close", minutes: 10, land: "Next steps and timing; restate your fit in one line." },
    ],
  },
];

const GENERIC: RunOfShowSegment[] = [
  { title: "Intro", minutes: 5, land: "Who you are in 20 seconds." },
  { title: "Their questions", minutes: 25, land: "Two numbers per answer, under two minutes each." },
  { title: "Your questions and close", minutes: 15, land: "What success looks like, and the next step." },
];

/** The plan the app suggests for an interview, from its name. */
export function defaultRunOfShow(roundName: string): RunOfShowSegment[] {
  const t = TEMPLATES.find((x) => x.match.test(roundName));
  return (t?.segments ?? GENERIC).map((s) => ({ ...s }));
}

export const runOfShowSchema = z
  .array(
    z.object({
      title: z.string().trim().min(1).max(80),
      minutes: z.coerce.number().int().min(1).max(MAX_SEGMENT_MINUTES),
      land: z.string().trim().max(300).default(""),
    }),
  )
  .min(1)
  .max(MAX_SEGMENTS);

/** Total length of the call, in minutes. */
export const totalMinutes = (segments: readonly RunOfShowSegment[]): number => segments.reduce((n, s) => n + s.minutes, 0);

export interface TimedSegment extends RunOfShowSegment {
  /** Minutes from the start of the call. */
  start: number;
  end: number;
}

export function timeline(segments: readonly RunOfShowSegment[]): TimedSegment[] {
  let at = 0;
  return segments.map((s) => {
    const start = at;
    at += s.minutes;
    return { ...s, start, end: at };
  });
}

/** The segment the call is in after `elapsedSeconds`; the last one once the plan has run out. */
export function currentSegment(segments: readonly RunOfShowSegment[], elapsedSeconds: number): number {
  const t = timeline(segments);
  const minute = Math.max(0, elapsedSeconds) / 60;
  const i = t.findIndex((s) => minute < s.end);
  return i === -1 ? t.length - 1 : i;
}

/** Questions to ask, one per non-empty line, trimmed and deduplicated. */
export function askLines(raw: string, max = 12): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const q = line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").trim().slice(0, 300);
    const key = q.toLowerCase();
    if (!q || seen.has(key)) continue;
    seen.add(key);
    out.push(q);
    if (out.length >= max) break;
  }
  return out;
}
