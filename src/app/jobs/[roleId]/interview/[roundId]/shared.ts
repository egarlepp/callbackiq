import { notFound } from "next/navigation";
import type { CardView } from "@/components/interview/question-cards";
import type { LiveLine, LiveStory } from "@/components/interview/live-cockpit";
import type { AppDatabase } from "@/lib/db/client";
import type { SheetItem } from "@/lib/db/schema";
import { formatDate, formatTime } from "@/lib/jobs/calendar";
import { SECTIONS } from "@/lib/cheatsheet/model";
import { timeline } from "@/lib/jobs/run-of-show";
import { firstName } from "@/components/interview/person-avatar";
import { type LiveBlock, type LiveLayout, type ResolvedPanel, resolveLiveLayout, suggestedLiveLayout } from "@/lib/jobs/live-layout";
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

/** A part of the run of show with its minutes, such as "Work it through, 15–45 min". */
export function whenInPlan(p: InterviewPage, title: string | null): string | null {
  if (!title) return null;
  const part = timeline(p.runOfShow).find((s) => s.title === title);
  return part ? `${part.title}, ${part.start}–${part.end} min` : title;
}

/** Who asks a question, in a few words. */
export function askerNames(p: InterviewPage, ids: readonly string[]): string {
  const named = p.people.filter((x) => ids.includes(x.id)).map((x) => firstName(x.name));
  return named.length ? named.join(" or ") : p.people.length === 2 ? "either" : p.people.length > 1 ? "anyone" : firstName(p.people[0]?.name ?? "them");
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
    personIds: c.personIds,
    ref: c.ref,
    why: c.why,
    when: whenInPlan(p, c.when),
    mine: c.mine,
  }));
}

const lines = (items: readonly SheetItem[]): LiveLine[] => items.map((it) => ({ label: it.label, text: it.text })).filter((l) => l.label || l.text);

/** Everything the app knows about this interview that can sit on the Live view as a panel. */
export function liveBlocks(p: InterviewPage): LiveBlock[] {
  const s = p.sheet?.content.sections ?? {};
  const blocks: LiveBlock[] = [];
  const intro = (s.intro ?? []).map((it) => it.text).filter(Boolean).join(" ");
  blocks.push({ key: "intro", title: "Tell me about yourself", from: "Cheat sheet", style: "lead", lines: intro ? [{ label: "", text: intro }] : [] });
  for (const def of SECTIONS) {
    // The questions to ask are a tool of their own (ticked off during the call).
    if (def.key === "intro" || def.key === "ask") continue;
    const items = lines(s[def.key] ?? []);
    if (!items.length) continue;
    blocks.push({ key: def.key, title: def.title, from: "Cheat sheet", style: def.key === "risks" ? "risk" : "list", lines: items });
  }
  for (const [key, items] of Object.entries(s)) {
    if (SECTIONS.some((d) => d.key === key) || !items?.length) continue;
    const title = (key === "custom" ? p.sheet?.content.custom?.title : null) ?? key;
    blocks.push({ key, title, from: "Cheat sheet", style: "list", lines: lines(items) });
  }
  if (!blocks.some((b) => b.key === "people") && p.people.length) {
    blocks.push({
      key: "people",
      title: "Who you're meeting",
      from: "This interview",
      style: "list",
      lines: p.people.map((x) => ({ label: x.role ? `${x.name} (${x.role})` : x.name, text: x.profile?.headline ?? x.title ?? "" })),
    });
  }
  const land = p.runOfShow.filter((seg) => seg.land).map((seg) => ({ label: seg.title, text: seg.land }));
  if (land.length) blocks.push({ key: "land", title: "What to land, part by part", from: "Run of show", style: "list", lines: land });
  if (p.round.notes?.trim()) blocks.push({ key: "round-notes", title: "Your notes on this interview", from: "This interview", style: "list", lines: p.round.notes.split("\n").map((t) => t.trim()).filter(Boolean).map((text) => ({ label: "", text })) });
  const gaps = p.coverage.filter((c) => c.verifiedAnswers.classic + c.verifiedAnswers.demo === 0).slice(0, 8);
  if (gaps.length) blocks.push({ key: "gaps", title: "Competencies with no verified answer", from: "Targeting", style: "risk", lines: gaps.map((c) => ({ label: "", text: c.name })) });
  return blocks;
}

/** What the Live view shows: the user's layout, else the suggested one, and the stories for its lookup. */
export function liveProps(p: InterviewPage): { blocks: LiveBlock[]; layout: LiveLayout; isSuggested: boolean; columns: ResolvedPanel[][]; stories: LiveStory[] } {
  const blocks = liveBlocks(p);
  const layout = p.liveLayout ?? suggestedLiveLayout(blocks);
  return {
    blocks,
    layout,
    isSuggested: !p.liveLayout,
    columns: resolveLiveLayout(layout, blocks),
    stories: p.cards.map((c) => ({ key: c.key, question: c.question, answer: c.best?.text ?? c.sheetText, sourceLabel: CARD_SOURCE_LABELS[c.source] })),
  };
}
