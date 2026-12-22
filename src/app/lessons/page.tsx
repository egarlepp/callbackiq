import { Gauge, Lightbulb, ListChecks, Plus, Save, Trash2, WandSparkles } from "lucide-react";
import Link from "next/link";
import { addLessonAction, deleteLessonAction, draftChecksAction, saveLessonCheckAction, updateLessonAction } from "./actions";
import { CheckFields } from "./check-fields";
import { PossibleLessonsCard } from "./possible-lessons";
import { CallScoresTable, RateBar } from "@/components/lessons-followed";
import { SubmitButton } from "@/components/submit-button";
import { Banner, buttonClass, Card, Chip, Field, inputClass, PageHeader } from "@/components/ui";
import { aiLastRun, claudeStatus, requireUnlocked, rubrics } from "@/lib/app/server";
import { COUNT_METRICS } from "@/lib/db/schema";
import { COUNTED } from "@/lib/lessons/counted";
import { callLessonScores, lessonTrends, type LessonTrend } from "@/lib/services/lesson-score";
import { isCounted, isScored, type Lesson, listLessons } from "@/lib/services/lessons";
import { callsToRead, possibleLessons } from "@/lib/services/possible-lessons";

export const dynamic = "force-dynamic";

type Params = { error?: string; added?: string; saved?: string; deleted?: string; check?: string; drafting?: string; looking?: string; open?: string };

const METRICS = COUNT_METRICS.map((metric) => {
  const { label, target, min, max } = COUNTED[metric];
  return { metric, label, target, min, max };
});

function CheckChip({ l }: { l: Lesson }) {
  if (isCounted(l)) return <Chip tone="people">Counted · no AI</Chip>;
  if (isScored(l)) return <Chip tone="people">Scored · {l.checkKind === "call" ? "whole call" : "each answer"}</Chip>;
  if (l.checkKind === "reminder") return <Chip>Reminder</Chip>;
  if (l.checkKind) return <Chip tone="product">Check written · scoring off</Chip>;
  return <Chip>No check yet</Chip>;
}

function Trend({ trend }: { trend: LessonTrend | undefined }) {
  if (!trend) return null;
  return (
    <span className="mt-1.5 flex items-center gap-2 text-xs text-muted">
      <RateBar rate={trend.percent / 100} className="w-24" />
      Kept {trend.percent}% across {trend.calls} {trend.calls === 1 ? "call" : "calls"}
      {trend.missedIn ? `, missed in ${trend.missedIn}` : ""}
    </span>
  );
}

export default async function LessonsPage({ searchParams }: { searchParams: Promise<Params> }) {
  const sp = await searchParams;
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  const lessons = listLessons(db);
  const hasKey = (await claudeStatus()).ready;
  const calls = callLessonScores(db);
  const trends = lessonTrends(calls);
  const scored = lessons.filter(isScored).length;
  const possible = possibleLessons(db, rubrics());
  const noCheck = lessons.filter((l) => l.checkKind === null).length;

  return (
    <>
      <PageHeader title="Lessons learned">
        Patterns from past interview loops, such as &ldquo;Lead with the outcome&rdquo;. They show on every{" "}
        <Link href="/jobs" className="font-semibold text-accent-text underline">job page</Link> while you prepare. Give a lesson a check and turn scoring on, and each
        call&apos;s transcript can be checked against it on the interview&apos;s After the call tab. Add your own, or import a playbook from the{" "}
        <Link href="/library/import" className="font-semibold text-accent-text underline">library</Link>.
      </PageHeader>
      {sp.error ? <Banner tone="error">{sp.error}</Banner> : null}
      {sp.added ? <Banner tone="ok">{sp.added === "counted" ? "Lesson added. It is counted on every labeled call, the ones you already have included." : "Lesson added."}</Banner> : null}
      {sp.saved ? <Banner tone="ok">Lesson saved.</Banner> : null}
      {sp.deleted ? <Banner tone="ok">Lesson deleted.</Banner> : null}
      {sp.check ? <Banner tone="ok">Check saved. A counted lesson shows on every labeled call at once. One the AI judges is used from the next check on; check an earlier call again to rescore it.</Banner> : null}
      {sp.looking ? <Banner tone="info">Reading your calls in the background. What it finds joins Possible lessons.</Banner> : null}
      {sp.drafting ? <Banner tone="info">Drafting checks in the background. They arrive switched off: read each one, then turn scoring on.</Banner> : null}

      <div className="grid items-start gap-6 xl:grid-cols-2">
        <div className="min-w-0 space-y-6">
          <Card
            title={`Your lessons (${lessons.length})`}
            icon={<Lightbulb />}
            actions={
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-sm text-muted">{scored} scored</span>
                {noCheck ? (
                  <form action={draftChecksAction}>
                    <SubmitButton
                      lastRun={aiLastRun("lesson-checks")}
                      variant="ghost"
                      disabled={!hasKey}
                      title={
                        hasKey
                          ? `Drafts a check for the ${noCheck} ${noCheck === 1 ? "lesson" : "lessons"} without one (sends only their headlines and details; uses your AI service). Drafts are saved with scoring off`
                          : "Connect an AI service in Settings first"
                      }
                      icon={<WandSparkles />}
                      pending="Starting…"
                    >
                      Draft checks ({noCheck})
                    </SubmitButton>
                  </form>
                ) : null}
              </div>
            }
          >
            <details className="mb-4 border-b border-line pb-4">
              <summary className="flex w-fit cursor-pointer list-none items-center gap-2 text-sm font-bold text-accent-text">
                <Plus className="size-4" aria-hidden />
                Add a lesson
              </summary>
              <form action={addLessonAction} className="mt-3 space-y-3">
                <Field label="Headline">
                  <input name="title" required minLength={3} maxLength={300} placeholder="Lead with the outcome" className={inputClass} />
                </Field>
                <Field label="Detail" hint="optional">
                  <textarea name="text" rows={3} maxLength={2000} className={inputClass} />
                </Field>
                <SubmitButton title="Add this lesson" icon={<Plus />} pending="Adding…">Add lesson</SubmitButton>
              </form>
            </details>
            {lessons.length ? (
              <ul className="divide-y divide-line">
                {lessons.map((l) => (
                  <li key={l.id} id={`lesson-${l.id}`} className="scroll-mt-28 py-3">
                    <details open={sp.open === l.id}>
                      <summary className="cursor-pointer">
                        <span className="font-bold text-ink">{l.title}</span> <CheckChip l={l} />
                        {l.text ? <span className="block text-sm text-muted">{l.text}</span> : null}
                        <Trend trend={trends.get(l.id)} />
                      </summary>
                      <div className="mt-3 grid gap-6 xl:grid-cols-2">
                        <form action={updateLessonAction.bind(null, l.id)} className="space-y-3">
                          <Field label="Headline">
                            <input name="title" defaultValue={l.title} required minLength={3} maxLength={300} className={inputClass} />
                          </Field>
                          <Field label="Detail">
                            <textarea name="text" defaultValue={l.text} rows={3} maxLength={2000} className={inputClass} />
                          </Field>
                          <div className="flex flex-wrap gap-3">
                            <SubmitButton title="Save your edits to this lesson" icon={<Save />} pending="Saving…">Save</SubmitButton>
                            <button title="Delete this lesson" formAction={deleteLessonAction.bind(null, l.id)} className={buttonClass("danger")}>
                              <Trash2 aria-hidden />
                              Delete
                            </button>
                          </div>
                        </form>
                        <form action={saveLessonCheckAction.bind(null, l.id)} className="space-y-3 rounded-lg border border-line bg-surface-2 p-4">
                          <p className="flex items-center gap-2 font-bold text-ink">
                            <ListChecks className="size-4 text-accent-text" aria-hidden />
                            How a call is checked for it
                          </p>
                          <CheckFields
                            key={`${l.checkKind}-${l.countMetric}-${l.updatedAt.getTime()}`}
                            kind={l.checkKind ?? "answer"}
                            keptWhen={l.keptWhen}
                            missedWhen={l.missedWhen}
                            appliesTo={l.appliesTo}
                            metric={l.countMetric}
                            target={l.countTarget}
                            on={l.checkOn}
                            metrics={METRICS}
                          />
                          <SubmitButton title="Save this lesson's check" icon={<Save />} pending="Saving…">Save check</SubmitButton>
                        </form>
                      </div>
                    </details>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted">No lessons yet.</p>
            )}
          </Card>
          <Card title="Lessons followed across your calls" icon={<Gauge />} actions={calls.length ? <span className="text-sm text-muted">{calls.length} checked {calls.length === 1 ? "call" : "calls"}</span> : undefined}>
            {calls.length ? (
              <CallScoresTable calls={calls} />
            ) : (
              <p className="text-sm text-muted">
                No call has been checked yet. Open a past interview&apos;s After the call tab and press Check this call against your lessons. It needs a transcript with who said what labeled. Counted lessons show here
                by themselves.
              </p>
            )}
          </Card>
        </div>
        <PossibleLessonsCard view={possible} lessons={lessons} readable={callsToRead(db).length} hasKey={hasKey} lastRun={aiLastRun("lesson-suggestions")} />
      </div>
    </>
  );
}
