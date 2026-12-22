import { appConfig, appRuntime, claudeStatus } from "@/lib/app/server";
import { METHODOLOGIES } from "@/lib/db/schema";
import type { GuideSnapshot } from "@/lib/guide/steps";
import { listQuestions } from "@/lib/services/bank";
import { latestCalibration } from "@/lib/services/grading";
import { listLibrary } from "@/lib/services/library";
import { listMocks } from "@/lib/services/mock";
import { lastScoredAnswer } from "@/lib/services/overview";
import { listFacts } from "@/lib/services/profile";
import { listResearchCompanies } from "@/lib/services/research";
import { getSpeechModelFor } from "@/lib/services/settings";
import { listSources } from "@/lib/services/sources";
import { listTargetRoles } from "@/lib/services/targeting";
import { localIsoDate } from "@/lib/jobs/calendar";
import { calendarEvents, listJobs, upcomingInterviews } from "@/lib/services/jobs";
import { transcriberStatus } from "@/lib/speech/adapter";

const LOCKED: GuideSnapshot = {
  unlocked: false,
  ai: "none",
  speechModel: null,
  calendars: 0,
  jobs: 0,
  upcomingInterviews: 0,
  pastInterviews: 0,
  debriefedInterviews: 0,
  sources: 0,
  sourcesWaiting: 0,
  questions: 0,
  facts: 0,
  verifiedFacts: 0,
  analyzedRoles: 0,
  briefs: 0,
  scoredAnswers: false,
  libraryAnswers: 0,
  verifiedLibraryAnswers: 0,
  finishedMocks: 0,
  calibrationPassed: false,
};

/** Reads the counts the guide needs. The guide is readable while locked, so this never redirects. */
export async function guideSnapshot(): Promise<GuideSnapshot> {
  const runtime = appRuntime();
  if ((await runtime.status()) !== "unlocked") return LOCKED;
  const ctx = runtime.require();
  const { db } = ctx.database;
  const config = appConfig();
  const [claude, speech] = await Promise.all([claudeStatus(), transcriberStatus(config.speech, getSpeechModelFor(db, "practice"))]);
  const sources = listSources(db);
  const facts = listFacts(db);
  const library = listLibrary(db);
  const today = localIsoDate(new Date());
  const past = calendarEvents(db, "0000-01-01", today).filter((r) => r.date < today || r.debrief !== null);
  return {
    unlocked: true,
    ai: claude.keySource ? "claude" : claude.ready ? "other" : "none",
    speechModel: speech.ready ? speech.name : null,
    calendars: (await ctx.calendars.list()).length,
    jobs: listJobs(db, today).length,
    upcomingInterviews: upcomingInterviews(db, today, 500).length,
    pastInterviews: past.length,
    debriefedInterviews: past.filter((r) => r.debrief !== null).length,
    sources: sources.length,
    sourcesWaiting: sources.filter((s) => s.status === "parsed").length,
    questions: listQuestions(db).length,
    facts: facts.length,
    verifiedFacts: facts.filter((f) => f.verified).length,
    analyzedRoles: listTargetRoles(db).filter((r) => r.analyzedAt !== null).length,
    briefs: listResearchCompanies(db).filter((c) => c.lastBriefAt !== null).length,
    scoredAnswers: lastScoredAnswer(db) !== null,
    libraryAnswers: library.length,
    verifiedLibraryAnswers: library.filter((e) => e.status === "verified" && !e.stale).length,
    finishedMocks: listMocks(db, 500).filter((m) => m.endedAt !== null && m.overall !== null).length,
    calibrationPassed: METHODOLOGIES.some((m) => latestCalibration(db, m)?.passed === true),
  };
}

