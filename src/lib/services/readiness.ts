import type { AppDatabase } from "../db/client";
import { daysBetween } from "../jobs/calendar";
import { interviewHref, jobHref } from "../links";
import { interviewPage } from "./interview-page";
import { type CalendarEvent, upcomingInterviews } from "./jobs";
import { questionProgress } from "./overview";

/*
 * The Home banner's Readiness view: for each of the next interviews, how much
 * of the prep material is in place. Five checks, each worth the same: a cheat
 * sheet, interviewer profiles, the likely questions practiced, questions to
 * ask, and the CV picked for the job. Prep steps are counted in This week, so
 * they are not repeated here. Read-only.
 */

export const READINESS_INTERVIEWS = 3;

export const READINESS_CHECKS = ["sheet", "people", "practiced", "ask", "cv"] as const;
export type ReadinessCheckKey = (typeof READINESS_CHECKS)[number];

export interface ReadinessCheck {
  key: ReadinessCheckKey;
  /** 0 to 1; "practiced" and "people" can be part done. */
  value: number;
  /** "Cheat sheet", "Interviewers 1 of 3", "Practiced 5 of 6", "No questions to ask". */
  label: string;
  /** Where to fix it. */
  href: string;
  /** What to do next when this is the gap, such as "Build the cheat sheet". */
  todo: string;
}

export interface InterviewReadiness {
  event: CalendarEvent;
  /** Whole days from today (0 = today). */
  inDays: number;
  /** 0 to 100: the mean of the checks. */
  percent: number;
  checks: ReadinessCheck[];
  /** The least-done check, or null when everything is done. */
  next: ReadinessCheck | null;
}

export interface ReadinessSummary {
  interviews: InterviewReadiness[];
  /** Mean percent across the interviews shown; null with none. */
  average: number | null;
  /** The check most often not done across them; null when none is missing. */
  weakest: ReadinessCheckKey | null;
}

export const CHECK_NAMES: Record<ReadinessCheckKey, string> = {
  sheet: "Cheat sheet",
  people: "Interviewer profiles",
  practiced: "Likely questions practiced",
  ask: "Questions to ask",
  cv: "CV for the job",
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function interviewReadiness(
  db: AppDatabase,
  event: CalendarEvent,
  today: string,
  progress: ReturnType<typeof questionProgress>,
): InterviewReadiness {
  const page = interviewPage(db, event.roleId, event.id, today);
  const base = interviewHref(event.roleId, event.id);

  const withProfile = page.people.filter((p) => p.profile !== null).length;
  const asked = page.cards.flatMap((c) => (c.questionId ? [c.questionId] : []));
  const practiced = asked.filter((id) => (progress.get(id)?.status ?? "new") !== "new").length;
  const missingPeople = page.people.length - withProfile;

  const checks: ReadinessCheck[] = [
    page.sheet || page.roundSheet
      ? { key: "sheet", value: 1, label: "Cheat sheet", href: page.roundSheet?.href ?? `${base}?tab=before`, todo: "" }
      : { key: "sheet", value: 0, label: "No cheat sheet", href: `${base}?tab=before`, todo: "Build the cheat sheet" },
    page.people.length === 0
      ? { key: "people", value: 0, label: "No interviewers named", href: `${base}?tab=before`, todo: "Add who you are meeting" }
      : {
          key: "people",
          value: withProfile / page.people.length,
          label: `${page.people.length === 1 ? "Interviewer" : "Interviewers"} ${withProfile} of ${page.people.length}`,
          href: `${base}?tab=before`,
          todo: `Add ${plural(missingPeople, "interviewer profile")}`,
        },
    asked.length === 0
      ? { key: "practiced", value: 0, label: "No likely questions yet", href: `${base}?tab=before`, todo: "Import a transcript or job description" }
      : {
          key: "practiced",
          value: practiced / asked.length,
          label: `Practiced ${practiced} of ${asked.length}`,
          href: `${base}?tab=before`,
          todo: `Practice ${plural(asked.length - practiced, "likely question")}`,
        },
    page.askQuestions.length
      ? { key: "ask", value: 1, label: `${page.askQuestions.length} to ask`, href: `${base}?tab=before#ask`, todo: "" }
      : { key: "ask", value: 0, label: "No questions to ask", href: `${base}?tab=before#ask`, todo: "Pick questions to ask" },
    page.job.cv
      ? { key: "cv", value: 1, label: "CV picked", href: `${jobHref(event.roleId)}#job-cv`, todo: "" }
      : { key: "cv", value: 0, label: "No CV picked", href: `${jobHref(event.roleId)}#job-cv`, todo: "Pick the CV you sent" },
  ];

  const percent = Math.round((checks.reduce((sum, c) => sum + c.value, 0) / checks.length) * 100);
  // The gap to close next: least done first, then in the order above.
  const open = checks.filter((c) => c.value < 1);
  const next = open.length ? open.reduce((a, b) => (b.value < a.value ? b : a)) : null;
  return { event, inDays: Math.max(0, daysBetween(today, event.date)), percent, checks, next };
}

export function readinessSummary(db: AppDatabase, today: string, now: Date = new Date()): ReadinessSummary {
  const events = upcomingInterviews(db, today, READINESS_INTERVIEWS);
  if (!events.length) return { interviews: [], average: null, weakest: null };
  const progress = questionProgress(db, now);
  const interviews = events.map((e) => interviewReadiness(db, e, today, progress));
  const missing = new Map<ReadinessCheckKey, number>();
  for (const r of interviews) for (const c of r.checks) if (c.value < 1) missing.set(c.key, (missing.get(c.key) ?? 0) + (1 - c.value));
  const weakest = [...missing].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  return {
    interviews,
    average: Math.round(interviews.reduce((sum, r) => sum + r.percent, 0) / interviews.length),
    weakest,
  };
}
