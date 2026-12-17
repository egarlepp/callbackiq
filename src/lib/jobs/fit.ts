import type { Methodology } from "../db/schema";

/*
 * Job fit: how ready you are for what a job description asks. Each competency
 * Claude found in the posting scores a third for having questions that test
 * it, a third for the share of those you have practiced, and a third for a
 * verified best answer to at least one of them. The job's readiness is the
 * weighted mean (Core 3, Important 2, Nice to have 1; your own additions 2).
 */

export interface FitCompetencyInput {
  name: string;
  weight: number | null;
  questions: number;
  practiced: number;
  verifiedAnswers: Record<Methodology, number>;
}

export interface JobReadiness {
  /** 0-100. */
  percent: number;
  total: number;
  /** Competencies with at least one question that tests them. */
  covered: number;
  /** Competencies with no question yet, in the order the posting lists them. */
  gaps: string[];
}

export const FIT_VIEWS = ["readiness", "side", "matrix"] as const;
export type FitView = (typeof FIT_VIEWS)[number];
export const DEFAULT_FIT_VIEW: FitView = "readiness";
export const FIT_VIEW_COOKIE = "callbackiq-fit-view";

export function parseFitView(value: string | undefined | null): FitView | null {
  return (FIT_VIEWS as readonly string[]).includes(value ?? "") ? (value as FitView) : null;
}

export const FIT_WEIGHT_LABELS: Record<number, string> = { 3: "Core", 2: "Important", 1: "Nice to have" };
const DEFAULT_WEIGHT = 2;

/** One competency's readiness, 0-1. */
export function competencyReadiness(c: FitCompetencyInput): number {
  if (c.questions <= 0) return 0;
  const practicedShare = Math.min(1, Math.max(0, c.practiced) / c.questions);
  const hasBest = Object.values(c.verifiedAnswers).some((n) => n > 0) ? 1 : 0;
  return (1 + practicedShare + hasBest) / 3;
}

export function competencyPercent(c: FitCompetencyInput): number {
  return Math.round(competencyReadiness(c) * 100);
}

/** The job's readiness, or null when the job has no competencies yet (not analyzed). */
export function jobReadiness(coverage: readonly FitCompetencyInput[]): JobReadiness | null {
  if (coverage.length === 0) return null;
  let sum = 0;
  let weights = 0;
  for (const c of coverage) {
    const w = c.weight && c.weight >= 1 && c.weight <= 3 ? c.weight : DEFAULT_WEIGHT;
    sum += competencyReadiness(c) * w;
    weights += w;
  }
  const gaps = coverage.filter((c) => c.questions <= 0).map((c) => c.name);
  return { percent: Math.round((sum / weights) * 100), total: coverage.length, covered: coverage.length - gaps.length, gaps };
}

/** Red, amber or green for a readiness percent: the same 70 / 40 lines as the coverage bars elsewhere. */
export function fitTone(percent: number | null): "good" | "fair" | "poor" | "none" {
  if (percent === null) return "none";
  return percent >= 70 ? "good" : percent >= 40 ? "fair" : "poor";
}

// ── Highlighting the posting ───────────────────────────────────────────────

export interface PostingSegment {
  text: string;
  /** Index of the competency whose evidence this run of text is. */
  competency?: number;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Strips the quote marks and ellipses Claude wraps evidence in, so it can be found in the posting. */
export function cleanEvidence(evidence: string): string {
  return evidence
    .replace(/\*\*|__/g, "")
    .replace(/^\s*(?:[-*•]|#{1,6})\s+/, "")
    .trim()
    .replace(/^["“”'‘’]+|["“”'‘’]+$/g, "")
    .replace(/^(?:\.{3}|…)\s*|\s*(?:\.{3}|…)$/g, "")
    .replace(/^["“”'‘’]+|["“”'‘’]+$/g, "")
    .trim();
}

/** Where each competency's evidence first appears in `text` (case and spacing ignored), overlaps dropped. */
export function evidenceHits(text: string, evidence: readonly (string | null)[]): { start: number; end: number; competency: number }[] {
  const hits: { start: number; end: number; competency: number }[] = [];
  evidence.forEach((raw, competency) => {
    const phrase = raw ? cleanEvidence(raw) : "";
    if (phrase.length < 4) return;
    const re = new RegExp(phrase.split(/\s+/).map(escapeRe).join("\\s+"), "i");
    const m = re.exec(text);
    if (m) hits.push({ start: m.index, end: m.index + m[0].length, competency });
  });
  hits.sort((a, b) => a.start - b.start || b.end - a.end);
  const kept: typeof hits = [];
  let at = 0;
  for (const h of hits) {
    if (h.start < at) continue;
    kept.push(h);
    at = h.end;
  }
  return kept;
}

/**
 * Splits the posting into runs, marking where each competency's evidence
 * appears (first match, case and spacing ignored). Evidence that isn't found
 * word for word, or that overlaps an earlier match, is simply not marked.
 */
export function highlightPosting(text: string, evidence: readonly (string | null)[]): PostingSegment[] {
  const segments: PostingSegment[] = [];
  let at = 0;
  for (const h of evidenceHits(text, evidence)) {
    if (h.start > at) segments.push({ text: text.slice(at, h.start) });
    segments.push({ text: text.slice(h.start, h.end), competency: h.competency });
    at = h.end;
  }
  if (at < text.length) segments.push({ text: text.slice(at) });
  return segments;
}
