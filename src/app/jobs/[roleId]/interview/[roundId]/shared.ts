import { notFound } from "next/navigation";
import type { CardView } from "@/components/interview/question-cards";
import type { LiveLine, LiveStory } from "@/components/interview/live-cockpit";
import type { AppDatabase } from "@/lib/db/client";
import type { SheetItem } from "@/lib/db/schema";
import { formatDate, formatTime } from "@/lib/jobs/calendar";
import { CARD_SOURCE_LABELS, interviewPage, InterviewPageError, type InterviewPage } from "@/lib/services/interview-page";

/** The page's data, or a 404 when the interview is not this job's. */
export function loadInterview(db: AppDatabase, roleId: string, roundId: string): InterviewPage {
  try {
    return interviewPage(db, roleId, roundId);
  } catch (err) {
    if (err instanceof InterviewPageError) notFound();
    throw err;
  }
}

export const interviewPath = (roleId: string, roundId: string) => `/jobs/${encodeURIComponent(roleId)}/interview/${encodeURIComponent(roundId)}`;

export function whenLine(p: InterviewPage): string {
  return [formatDate(p.round.date, true), formatTime(p.round.time)].filter(Boolean).join(", ");
}

export function peopleLine(p: InterviewPage): string {
  return p.people.map((x) => (x.role ? `${x.name} (${x.role})` : x.name)).join(", ");
}

export function cardViews(p: InterviewPage): CardView[] {
  return p.cards.map((c) => ({
    key: c.key,
    question: c.question,
    source: c.source,
    sourceLabel: CARD_SOURCE_LABELS[c.source],
    detail: c.detail,
    questionId: c.questionId,
    best: c.best ? { id: c.best.id, verified: c.best.status === "verified", methodology: c.best.methodology, text: c.best.text, stale: c.best.stale } : null,
    sheetText: c.sheetText,
  }));
}

const lines = (items: readonly SheetItem[]): LiveLine[] => items.map((it) => ({ label: it.label, text: it.text })).filter((l) => l.label || l.text);

export function liveProps(p: InterviewPage): {
  intro: string | null;
  proof: LiveLine[];
  risks: LiveLine[];
  stories: LiveStory[];
} {
  const s = p.sheet?.content.sections ?? {};
  return {
    intro: s.intro?.find((it) => it.text)?.text ?? null,
    proof: lines(s.lead ?? []),
    risks: lines(s.risks ?? []),
    stories: p.cards.map((c) => ({ key: c.key, question: c.question, answer: c.best?.text ?? c.sheetText, sourceLabel: CARD_SOURCE_LABELS[c.source] })),
  };
}
