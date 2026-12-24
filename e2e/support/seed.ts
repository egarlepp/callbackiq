/**
 * Builds the vault the browser tests start from, through the app's own
 * services. Every person, company and number here is fictional.
 *
 * Run by global setup: node --import tsx e2e/support/seed.ts <folder>
 */
import { writeFileSync } from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { AppRuntime } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { answerLibrary, attempts, facts, interviewers, lessons, practiceSessions, questions, questionSources, roles, sourceDocuments } from "@/lib/db/schema";
import { attachSheet, importSheet } from "@/lib/services/cheat-sheets";
import { addPerson } from "@/lib/services/companies";
import { addRound, createJob } from "@/lib/services/jobs";
import { saveAsk, saveOffer } from "@/lib/services/offers";
import { storeAnswersDocument } from "@/lib/services/library";
import { addReply, endPractice, startPractice } from "@/lib/services/negotiation";
import { startMock } from "@/lib/services/mock";
import { ensureCurrentAttempt, startSession } from "@/lib/services/practice";
import { addRole } from "@/lib/services/role-library";
import { linkJobToRole } from "@/lib/services/role-profiles";
import { createStory, linkAnswerToStory } from "@/lib/services/stories";
import { saveUserProfile } from "@/lib/services/user-profile";
import { ensureDefaultCategories } from "@/lib/services/work-categories";
import { PASSPHRASE, type SeedIds } from "./seed-info";

const folder = process.argv[2];
if (!folder) throw new Error("Pass the folder to build the sample vault in.");

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

const runtime = new AppRuntime(loadConfig({ CALLBACKIQ_DATA_DIR: path.join(folder, "vault") }));
await runtime.setup(PASSPHRASE);
const ctx = runtime.require();
const { db } = ctx.database;

saveUserProfile(db, {
  name: "Sam Rivera",
  headline: "Solutions engineering leader, B2B logistics",
  location: "Denver, CO",
  regions: ["NAM"],
  targetRole: "Head of Solutions Engineering",
  about: "I build pre-sales teams that win on clarity.",
  githubUrl: null,
  portfolioUrl: null,
});

const fact = (type: typeof facts.$inferInsert.type, text: string, verified: boolean) => db.insert(facts).values({ type, text, verified }).returning().get().id;
fact("role", "Director of Solutions Engineering at Halcyon Freight, 2022 to now", true);
const rollout = fact("achievement", "Rolled out a shared demo environment across three regions in two quarters", true);
fact("metric", "Grew the solutions team from 9 to 17 engineers", true);
fact("achievement", "Led a pricing pilot with product and finance", false);

// ── Jobs, people and interviews ─────────────────────────────────────────────

const job = await createJob(
  ctx,
  { company: "Fernbrook Logistics", role: "Head of Solutions Engineering", stage: "onsite", pay: "$210k", regions: ["NAM"], workArrangement: "hybrid" },
  { jobDescription: { fileName: null, text: "Lead a team of 15 solutions engineers across three regions. Build a demo practice that wins technical evaluations." } },
);
await createJob(ctx, { company: "Northwind Ledger", role: "Director, Sales Engineering", stage: "screen", regions: ["EMEA"], workArrangement: "remote" });
const company = db.select({ id: roles.companyId }).from(roles).where(eq(roles.id, job)).get()?.id;
if (!company) throw new Error("The sample job has no company.");
addPerson(db, company, { name: "Jordan Hale", title: "VP, Customer Engineering", interviewRole: "Hiring manager" });

const pastRound = addRound(db, job, { name: "Hiring manager", date: day(-5), time: "14:00", interviewers: [{ name: "Jordan Hale", role: "Hiring manager" }], notes: null });
const round = addRound(db, job, { name: "Team panel", date: day(3), time: "09:30", interviewers: [{ name: "Casey Brandt", role: "Panel" }], notes: "Bring the regional rollout story." });

// An offer to answer before the Fernbrook panel, so the two dates clash.
const offerJob = await createJob(ctx, { company: "Tallgrass Robotics", role: "Director, Solutions Engineering", stage: "onsite", regions: ["NAM"], workArrangement: "remote" });
const none = { currency: "USD", rate: "", bonusPct: "", signOn: "", equityYear: "", equityCount: "", equityNote: "", matchPct: "", health: "", daysOff: "", location: "", startDate: "", receivedOn: "", answerTime: "" };
saveOffer(db, offerJob, { ...none, base: "200,000", bonusPct: "10", signOn: "15,000", daysOff: "20", location: "Remote", answerBy: day(2) });
saveAsk(db, offerJob, null, { term: "base", label: "", value: "215,000", reason: "I already lead a team this size.", factId: rollout, status: "to_ask" });

// A finished call, practiced alone.
const negotiation = startPractice(db, offerJob, { kind: "more", manner: "friendly", ai: null });
addReply(db, negotiation, "I want to join, and I'd like to talk about base. I'm looking for 215.", 21);
endPractice(db, negotiation);

ensureDefaultCategories(db);
const role = addRole(db, { name: "Head of Solutions Engineering", base: "sales-engineer", level: "executive", industry: "software" });
linkJobToRole(db, job, role, { follow: true });

// ── A transcript, its questions, and answers to them ────────────────────────

const source = db
  .insert(sourceDocuments)
  .values({
    kind: "transcript",
    format: "markdown",
    title: "Hiring manager transcript",
    roleId: job,
    roundId: pastRound,
    interviewDate: day(-5),
    parsedText: "**Jordan Hale:** Walk me through your current role.\n\n**Sam Rivera:** I run solutions engineering for Halcyon Freight across three regions.",
    consentConfirmed: true,
    status: "reviewed",
  })
  .returning()
  .get().id;
const jordan = db.select({ id: interviewers.id }).from(interviewers).where(eq(interviewers.name, "Jordan Hale")).get()?.id ?? null;

const question = (text: string, category: typeof questions.$inferInsert.category, theme: string | null = null) => {
  const { id } = db.insert(questions).values({ text, category, theme, regions: ["NAM"], difficulty: 3 }).returning().get();
  db.insert(questionSources).values({ questionId: id, sourceDocId: source, roleId: job, roundId: pastRound, companyId: company, interviewerId: jordan }).run();
  return id;
};
question("Walk me through your current role and what you own day to day.", "behavioral", "Career story");
const agreement = question("Tell me about a time you had to get several teams to agree on a decision.", "behavioral", "Influence");
question("How would you set up an operating cadence for six product teams?", "situational", "Operating rhythm");
question("Why Fernbrook, and why now?", "motivation", "Motivation and fit");
question("Roughly how many refrigerated trailers cross the Rockies on a winter weekday?", "curveball");
question("What questions do you have for me?", "closing");

const scored = db.insert(practiceSessions).values({ mode: "practice", roleId: job, methodology: "classic", endedAt: new Date() }).returning().get().id;
const attempt = db
  .insert(attempts)
  .values({
    questionId: agreement,
    sessionId: scored,
    attemptNo: 1,
    transcript: "Our three regions each ran their own demo environment. I brought the regional leads together and we moved to one in two quarters.",
    transcriptSource: "typed",
    rubricId: "behavioral",
    rubricVersion: 1,
    methodology: "classic",
    scoredModel: "synthetic",
    overallScore: 74,
    status: "scored",
    dimensionScores: ["relevance", "structure", "specificity", "impact", "role_fit", "delivery"].map((key) => ({ key, score: 4, rationale: "Clear and specific." })),
    good: ["Opens with the problem."],
    bad: ["The disagreement itself is skipped."],
    ugly: [],
    improvedAnswer: [{ text: "We agreed on one shared environment, rolled out across three regions in two quarters.", factIds: [rollout], gap: null, framing: false }],
  })
  .returning()
  .get().id;

const libraryEntry = db
  .insert(answerLibrary)
  .values({ questionId: agreement, status: "verified", answer: [{ text: "I got three regions onto one shared demo environment in two quarters.", factIds: [rollout], gap: null, framing: false }] })
  .returning()
  .get().id;
const story = createStory(db, {
  title: "One demo environment for three regions",
  headline: "I got three regions onto one shared demo environment.",
  competencies: ["Influence"],
  factIds: [rollout],
  situation: "Each region ran its own demo environment.",
  task: "Agree on one environment without slowing open deals.",
  action: "I brought the regional leads together.",
  result: "Three regions moved in two quarters.",
});
linkAnswerToStory(db, libraryEntry, story);
db.insert(lessons).values({ title: "Lead with the outcome", text: "Say the result in the first sentence, then how you got there." }).run();

const answersDoc = await storeAnswersDocument(ctx, {
  title: "Fictional answers playbook",
  text: "Why this company? Because the team is growing and the product solves a problem I have lived with for years.",
  fileName: null,
});

// ── Sessions still open, and cheat sheets ───────────────────────────────────

const practiceSession = startSession(db, {});
ensureCurrentAttempt(db, practiceSession);
const mockSession = startMock(db, { length: 5 });

const sheetText = "# Fernbrook Logistics\n\n## Company snapshot\n\n- Founded in 2016 in Tacoma (fictional)\n\n## Questions to ask\n\n- What would make the first 90 days a clear win?";
await importSheet(db, { roleId: job, roundId: round }, { text: sheetText, title: "Team panel sheet" }, null);
const { id: sheet } = await attachSheet(ctx, { title: "Fictional coffee chat sheet", company: "Northwind Ledger" }, { text: sheetText }, null);

const ids: SeedIds = { job, offerJob, negotiation, company, round, pastRound, source, answersDoc, attempt, practiceSession, mockSession, libraryEntry, sheet, role };
writeFileSync(path.join(folder, "ids.json"), JSON.stringify(ids));
runtime.lock();
