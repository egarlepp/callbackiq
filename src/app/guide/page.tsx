import { ArrowRight, BookOpen, Check, Circle, CircleAlert, CircleDashed, RefreshCw } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { Chip, PageHeader } from "@/components/ui";
import { appConfig, appRuntime, claudeStatus } from "@/lib/app/server";
import { METHODOLOGIES } from "@/lib/db/schema";
import { FULL_GUIDE_URL, guideProgress, type GuideSnapshot, type GuideStepView, type StepState } from "@/lib/guide/steps";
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

export const dynamic = "force-dynamic";

const LOCKED: GuideSnapshot = {
  unlocked: false,
  claudeKey: false,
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
async function snapshot(): Promise<GuideSnapshot> {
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
    claudeKey: claude.ready,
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

const STATE_ICON: Record<StepState, { icon: ReactNode; label: string }> = {
  done: { icon: <Check className="size-5 text-people" aria-hidden />, label: "Done" },
  warn: { icon: <CircleAlert className="size-5 text-product" aria-hidden />, label: "Needs attention" },
  todo: { icon: <Circle className="size-5 text-muted" aria-hidden />, label: "Not yet" },
  optional: { icon: <CircleDashed className="size-5 text-muted" aria-hidden />, label: "Optional" },
  anytime: { icon: <RefreshCw className="size-5 text-process" aria-hidden />, label: "Any time" },
};

function StepCard({ step, number }: { step: GuideStepView; number: number }) {
  const { icon, label } = STATE_ICON[step.state];
  return (
    <li className="rounded-xl border border-line bg-surface p-5">
      <div className="flex flex-wrap items-start gap-4">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-navy-2 text-sm font-extrabold text-white">
          {number}
        </span>
        <div className="min-w-0 flex-[1_1_320px]">
          <div className="flex flex-wrap items-center gap-2.5">
            <h3 className="text-[17px] font-bold text-ink">{step.title}</h3>
            <span className="inline-flex items-center gap-1 text-[13px] font-semibold" title={label}>
              {icon}
              <span className="sr-only">{label}</span>
            </span>
            {step.status ? <Chip tone={step.state === "done" ? "people" : step.state === "warn" ? "product" : undefined}>{step.status}</Chip> : null}
          </div>
          <p className="mt-1.5 text-sm">{step.what}</p>
          {step.tips.length ? (
            <ul className="mt-2 list-disc space-y-1 pl-5 text-[13px] text-muted">
              {step.tips.map((tip) => (
                <li key={tip}>{tip}</li>
              ))}
            </ul>
          ) : null}
        </div>
        <Link
          href={step.href}
          className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-md border border-line-2 px-4 text-sm font-semibold text-ink hover:bg-surface-2"
        >
          {step.action}
          <ArrowRight className="size-4" aria-hidden />
        </Link>
      </div>
    </li>
  );
}

/** The guide's working steps, grouped the way Home and each job's page group the work. */
const GUIDE_PS = [
  { key: "prepare", name: "Prepare", ink: "text-people", border: "border-people", about: "Get the job, your interviews, your facts and your research in place." },
  { key: "practice", name: "Practice", ink: "text-process", border: "border-process", about: "Say the answers out loud until they hold up." },
  { key: "prove", name: "Prove", ink: "text-product", border: "border-product", about: "Debrief each round and check your progress against the scorer." },
] as const;

export default async function GuidePage() {
  const steps = guideProgress(await snapshot());
  const setup = steps.filter((s) => s.section === "setup");
  const use = steps.filter((s) => s.section === "use");
  const required = steps.filter((s) => s.state !== "optional" && s.state !== "anytime");
  const done = required.filter((s) => s.state === "done").length;

  return (
    <>
      <PageHeader title="Setup and usage guide" eyebrow="Guide">
        The order that gets the most out of CallbackIQ, ticked off from your own data. {done} of {required.length} steps
        done.
      </PageHeader>

      <div className="flex flex-col gap-8">
        <section aria-labelledby="guide-setup">
          <h2 id="guide-setup" className="mb-3 text-lg font-bold">
            Set up once
          </h2>
          <ol className="flex flex-col gap-3">
            {setup.map((step, i) => (
              <StepCard key={step.id} step={step} number={i + 1} />
            ))}
          </ol>
        </section>

        <section aria-labelledby="guide-use">
          <h2 id="guide-use" className="mb-3 text-lg font-bold">
            Then work the loop: Prepare<span className="text-accent">.</span> Practice<span className="text-accent">.</span> Prove<span className="text-accent">.</span>
          </h2>
          <div className="flex flex-col gap-6">
            {GUIDE_PS.map((p) => {
              const steps = use.filter((s) => (s.p ?? "prepare") === p.key);
              return steps.length ? (
                <div key={p.key} className={`border-l-4 pl-4 ${p.border}`}>
                  <h3 className={`mb-1 text-sm font-extrabold tracking-widest uppercase ${p.ink}`}>{p.name}</h3>
                  <p className="mb-3 text-sm text-muted">{p.about}</p>
                  <ol className="flex flex-col gap-3">
                    {steps.map((step) => (
                      <StepCard key={step.id} step={step} number={setup.length + use.indexOf(step) + 1} />
                    ))}
                  </ol>
                </div>
              ) : null;
            })}
          </div>
        </section>

        <section className="grid gap-4 md:grid-cols-3" aria-label="Running, costs and privacy">
          <div className="rounded-xl border border-navy-line bg-navy-2 p-5 text-on-brand">
            <h2 className="text-base font-bold text-white">Start and update</h2>
            <p className="mt-2 text-sm">From the app folder, start with:</p>
            <pre className="mt-1.5 overflow-x-auto rounded-md bg-navy p-2.5 font-mono text-[13px] text-white">npm run dev</pre>
            <p className="mt-2 text-sm">To update, stop it with Ctrl+C, then:</p>
            <pre className="mt-1.5 overflow-x-auto rounded-md bg-navy p-2.5 font-mono text-[13px] text-white">
              {"git pull\nnpm ci\nnpm run dev"}
            </pre>
            <p className="mt-2 text-sm">
              Database updates apply when you next unlock. Download a backup first under Settings, Backup and export: the file
              stays encrypted, so any drive will do.
            </p>
          </div>
          <div className="rounded-xl border border-line bg-surface p-5">
            <h2 className="text-base font-bold text-ink">What it costs</h2>
            <p className="mt-2 text-sm">
              The app is free. Claude API usage is billed to your Console account: mainly scoring practice answers, plus
              extraction, job analysis, mock debriefs, company briefs and cheat sheets. The Usage tab of Settings, AI models and usage shows the
              estimated cost of every run. Sonnet 5.5 is the cheaper choice for everyday practice.
            </p>
          </div>
          <div className="rounded-xl border border-line bg-surface p-5">
            <h2 className="text-base font-bold text-ink">What leaves this computer</h2>
            <p className="mt-2 text-sm">
              Only text, and only when you press the button for it: see{" "}
              <Link href="/settings" className="font-bold text-accent-text underline">
                Settings
              </Link>
              . Audio stays here when a speech model is set up. Company briefs send the company name and role title only.
            </p>
          </div>
        </section>

        <p className="flex items-center gap-2 text-sm">
          <BookOpen className="size-4 text-accent-text" aria-hidden />
          Install steps, Windows prerequisites and troubleshooting are in the{" "}
          <a href={FULL_GUIDE_URL} target="_blank" rel="noreferrer" className="font-bold text-accent-text underline">
            full guide
          </a>{" "}
          (docs/GUIDE.md in the app folder).
        </p>
      </div>
    </>
  );
}
