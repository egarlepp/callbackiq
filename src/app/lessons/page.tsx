import { Gauge, Lightbulb, ListChecks, Plus, Save, Trash2, WandSparkles } from "lucide-react";
import Link from "next/link";
import { addLessonAction, deleteLessonAction, draftChecksAction, saveLessonCheckAction, updateLessonAction } from "./actions";
import { CallScoresTable, RateBar } from "@/components/lessons-followed";
import { SubmitButton } from "@/components/submit-button";
import { Banner, buttonClass, Card, Chip, Field, inputClass, PageHeader, selectClass } from "@/components/ui";
import { aiLastRun, claudeStatus, requireUnlocked } from "@/lib/app/server";
import { callLessonScores, lessonTrends, type LessonTrend } from "@/lib/services/lesson-score";
import { isScored, type Lesson, listLessons } from "@/lib/services/lessons";

export const dynamic = "force-dynamic";

type Params = { error?: string; added?: string; saved?: string; deleted?: string; check?: string; drafting?: string; open?: string };

const KIND_LABELS = { answer: "Each answer", call: "Across the whole call", reminder: "Reminder only, never scored" } as const;

function CheckChip({ l }: { l: Lesson }) {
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
  const noCheck = lessons.filter((l) => l.checkKind === null).length;

  return (
    <>
      <PageHeader title="Lessons learned" eyebrow="Interviews">
        Patterns from past interview loops, such as &ldquo;Lead with the outcome&rdquo;. They show on every{" "}
        <Link href="/jobs" className="font-semibold text-accent-text underline">job page</Link> while you prepare. Give a lesson a check and turn scoring on, and each
        call&apos;s transcript can be checked against it on the interview&apos;s After the call tab. Add your own, or import a playbook from the{" "}
        <Link href="/library/import" className="font-semibold text-accent-text underline">library</Link>.
      </PageHeader>
      {sp.error ? <Banner tone="error">{sp.error}</Banner> : null}
      {sp.added ? <Banner tone="ok">Lesson added.</Banner> : null}
      {sp.saved ? <Banner tone="ok">Lesson saved.</Banner> : null}
      {sp.deleted ? <Banner tone="ok">Lesson deleted.</Banner> : null}
      {sp.check ? <Banner tone="ok">Check saved. Calls checked from now on use it; check an earlier call again to rescore it.</Banner> : null}
      {sp.drafting ? <Banner tone="info">Drafting checks in the background. They arrive switched off: read each one, then turn scoring on.</Banner> : null}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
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
                        ? `Drafts a check for the ${noCheck} ${noCheck === 1 ? "lesson" : "lessons"} without one (sends only their headlines and details; uses your API key). Drafts are saved with scoring off`
                        : "Add your Claude API key in Settings first"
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
                        <Field label="Checked">
                          <select name="kind" defaultValue={l.checkKind ?? "answer"} className={selectClass}>
                            {(Object.keys(KIND_LABELS) as (keyof typeof KIND_LABELS)[]).map((k) => (
                              <option key={k} value={k}>{KIND_LABELS[k]}</option>
                            ))}
                          </select>
                        </Field>
                        <Field label="Counts as kept when" hint="what is seen in the answer or call">
                          <textarea name="keptWhen" defaultValue={l.keptWhen} rows={2} maxLength={500} className={inputClass} />
                        </Field>
                        <Field label="Counts as missed when">
                          <textarea name="missedWhen" defaultValue={l.missedWhen} rows={2} maxLength={500} className={inputClass} />
                        </Field>
                        <Field label="Applies to" hint="optional, such as Technical questions; empty means every answer">
                          <input name="appliesTo" defaultValue={l.appliesTo} maxLength={200} className={inputClass} />
                        </Field>
                        <label className="flex items-center gap-2 text-sm font-semibold text-ink">
                          <input type="checkbox" name="on" defaultChecked={l.checkOn} className="size-4 accent-[var(--accent)]" />
                          Score calls against this lesson
                        </label>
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
        <Card title="Add a lesson" icon={<Plus />}>
          <form action={addLessonAction} className="space-y-3">
            <Field label="Headline">
              <input name="title" required minLength={3} maxLength={300} placeholder="Lead with the outcome" className={inputClass} />
            </Field>
            <Field label="Detail" hint="optional">
              <textarea name="text" rows={3} maxLength={2000} className={inputClass} />
            </Field>
            <SubmitButton title="Add this lesson" icon={<Plus />} pending="Adding…">Add lesson</SubmitButton>
          </form>
        </Card>
      </div>

      <Card title="Lessons followed across your calls" icon={<Gauge />} className="mt-6" actions={calls.length ? <span className="text-sm text-muted">{calls.length} checked {calls.length === 1 ? "call" : "calls"}</span> : undefined}>
        {calls.length ? (
          <CallScoresTable calls={calls} />
        ) : (
          <p className="text-sm text-muted">
            No call has been checked yet. Open a past interview&apos;s After the call tab and press Check this call against your lessons. It needs a transcript with who said what labeled.
          </p>
        )}
      </Card>
    </>
  );
}
