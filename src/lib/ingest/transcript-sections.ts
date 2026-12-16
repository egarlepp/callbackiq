import type { RunOfShowSegment, TranscriptSections } from "../db/schema";
import { ESTIMATE_MS_PER_WORD, transcriptTimes } from "./transcript-times";

/*
 * The sections of a call, with times worked out from the speaker parts, and
 * the planned run of show set beside them. Shared by Who said what and the
 * interview page.
 */

export interface SectionView {
  index: number;
  title: string;
  plannedIndex: number | null;
  summary: string;
  startPart: number;
  /** One past the section's last part. */
  endPart: number;
  startMs: number;
  endMs: number;
}

const wordCount = (s: string) => s.split(/\s+/).filter(Boolean).length;

/** Each section with its parts and times. The last one ends when its last part has been spoken (estimated from the words). */
export function sectionViews(
  sections: TranscriptSections["sections"],
  parts: readonly { text: string; startMs?: number }[],
): { views: SectionView[]; exact: boolean } {
  const { startMs, exact } = transcriptTimes(parts);
  const lastPart = parts.length - 1;
  const callEnd = lastPart >= 0 ? (startMs[lastPart] ?? 0) + wordCount(parts[lastPart]?.text ?? "") * ESTIMATE_MS_PER_WORD : 0;
  const usable = sections.filter((s) => s.startPart <= lastPart);
  const views = usable.map((s, index) => {
    const endPart = usable[index + 1]?.startPart ?? parts.length;
    const from = startMs[s.startPart] ?? 0;
    const to = endPart < parts.length ? (startMs[endPart] ?? callEnd) : callEnd;
    return { index, title: s.title, plannedIndex: s.plannedIndex, summary: s.summary, startPart: s.startPart, endPart, startMs: from, endMs: Math.max(from, to) };
  });
  return { views, exact };
}

/** Which section a part is in. */
export function sectionOfPart(views: readonly SectionView[], part: number): number {
  let at = 0;
  for (const v of views) if (v.startPart <= part) at = v.index;
  return at;
}

export const minutesOf = (ms: number) => Math.round(ms / 60_000);

export interface ShowRow {
  /** The planned part this row is about; null for a section that wasn't in the plan. */
  planned: { index: number; title: string; minutes: number; startMinute: number } | null;
  /** The section that happened; null for a planned part that never came up. */
  actual: SectionView | null;
  /** True for a second or later section of the same planned part. */
  again: boolean;
  /** Minutes over (+) or under (-) the plan, across every section of that planned part. Null for unplanned sections and later visits. */
  overMinutes: number | null;
  /** How much of this section ran past the end of the planned call, in ms. 0 when it all fit. */
  overtimeMs: number;
}

/** How much of a stretch of the call ran past the planned end. */
export function overtimeOf(startMs: number, endMs: number, slotEndMs: number | null): number {
  if (slotEndMs === null) return 0;
  return Math.max(0, endMs - Math.max(startMs, slotEndMs));
}

/**
 * The plan beside what happened, in the order the call went. A planned part
 * the call came back to shows its difference once, on its first section; a
 * planned part that never came up is listed at the end.
 */
export function compareRunOfShow(
  planned: readonly RunOfShowSegment[],
  views: readonly SectionView[],
  /** How long the call was booked for; null = the plan's total. */
  callMinutes: number | null = null,
): { rows: ShowRow[]; plannedMinutes: number; actualMinutes: number; overtimeMinutes: number; slotEndMs: number | null } {
  let at = 0;
  const plan = planned.map((s, index) => {
    const row = { index, title: s.title, minutes: s.minutes, startMinute: at };
    at += s.minutes;
    return row;
  });
  const spent = new Map<number, number>();
  for (const v of views) if (v.plannedIndex !== null) spent.set(v.plannedIndex, (spent.get(v.plannedIndex) ?? 0) + (v.endMs - v.startMs));
  const shown = new Set<number>();
  const slot = callMinutes !== null && callMinutes > 0 ? callMinutes : at;
  const slotEndMs = slot > 0 ? (views[0]?.startMs ?? 0) + slot * 60_000 : null;
  const rows: ShowRow[] = views.map((v) => {
    const overtimeMs = overtimeOf(v.startMs, v.endMs, slotEndMs);
    const p = v.plannedIndex !== null ? plan[v.plannedIndex] : undefined;
    if (!p) return { planned: null, actual: v, again: false, overMinutes: null, overtimeMs };
    const again = shown.has(p.index);
    shown.add(p.index);
    return { planned: p, actual: v, again, overMinutes: again ? null : minutesOf(spent.get(p.index) ?? 0) - p.minutes, overtimeMs };
  });
  for (const p of plan) if (!shown.has(p.index)) rows.push({ planned: p, actual: null, again: false, overMinutes: -p.minutes, overtimeMs: 0 });
  const last = views.at(-1);
  const actualMinutes = last ? minutesOf(last.endMs - (views[0]?.startMs ?? 0)) : 0;
  return { rows, plannedMinutes: at, actualMinutes, overtimeMinutes: slot > 0 ? Math.max(0, actualMinutes - slot) : 0, slotEndMs };
}
