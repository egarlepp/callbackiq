import type { ReactNode } from "react";
import {
  ArrowRight,
  BookOpen,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  Circle,
  ClipboardList,
  Clock,
  ExternalLink,
  FileUp,
  Library,
  ListChecks,
  ListPlus,
  MessageSquare,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Sparkles,
  Target,
  Trash2,
  Undo2,
  Users,
  X,
} from "lucide-react";
import Link from "next/link";
import { FoldCard } from "@/components/fold-card";
import { DaysStrip, type DayTab } from "@/components/interview/days-strip";
import { firstName, PersonAvatar, type PanelPerson } from "@/components/interview/person-avatar";
import { FullProfileButton, LikelyForButton, ProfilesDrawer } from "@/components/interview/profiles-drawer";
import type { LikelyEditing } from "@/components/interview/likely-edit";
import { LikelyPanel, type AfterCallView } from "@/components/interview/question-cards";
import { DetailKindPill } from "@/components/person-detail-ui";
import { SideDrawer } from "@/components/side-drawer";
import { SubmitButton } from "@/components/submit-button";
import { inputClass, selectClass } from "@/components/ui";
import type { CouldHaveAsked } from "@/lib/db/schema";
import { formatDate, localIsoDate } from "@/lib/jobs/calendar";
import { countdown, offsetLabel, type PrepStepView } from "@/lib/jobs/prep";
import { MAX_SEGMENTS, timeline, totalMinutes } from "@/lib/jobs/run-of-show";
import { jobFitHref } from "@/lib/links";
import { MAX_ASK_PER_INTERVIEW, type AskedBackView, type AskSuggestion, type UnsavedAsk } from "@/lib/services/ask-library";
import type { RoundInterviewerView } from "@/lib/services/cheat-sheets";
import type { InterviewPage } from "@/lib/services/interview-page";
import { earlierSuggestions, likelyRoundKind, rolesFor, savedForRole, waitingChanges } from "@/lib/services/likely-questions";
import { runningRun } from "@/lib/services/ai-runs";
import { aiLastRun } from "@/lib/app/server";
import type { AppDatabase } from "@/lib/db/client";
import type { PersonDetailView } from "@/lib/services/person-details";
import {
  addAskFromLibraryAction,
  addPrepStepHereAction,
  deletePrepStepHereAction,
  editLikelyAction,
  matchLikelyAction,
  personInsightsAction,
  removeAskHereAction,
  resetRunOfShowAction,
  saveAskQuestionsAction,
  saveAsksToLibraryAction,
  saveRunOfShowAction,
  togglePrepHereAction,
} from "./actions";
import { askerNames, cardViews, interviewPath, peopleLine, whenInPlan, whenLine } from "./shared";

/*
 * The "Before the call" tab: reference cards on the left (cheat sheet, run of
 * show), the work in the middle (next step, days, likely questions), and the
 * people with the questions for them on the right.
 */

export interface AskExtras {
  suggestions: AskSuggestion[];
  unsaved: UnsavedAsk[];
  askedBack: AskedBackView[];
  couldHaveAsked: (CouldHaveAsked & { inLibrary: boolean })[];
}
export type LikelyView = "during" | "compare" | undefined;

const OFFSET_CHOICES = [14, 10, 7, 5, 4, 3, 2, 1, 0, -1, -2];

function stepHref(step: PrepStepView, p: InterviewPage): string | null {
  switch (step.link) {
    case "targeting":
      return jobFitHref(p.job.id);
    case "practice":
      return jobFitHref(p.job.id, { hash: "practice" });
    case "research":
      return p.job.companyId ? `/companies/${p.job.companyId}#research` : "/companies";
    case "mock":
      return `/mock?role=${p.job.id}`;
    case "stories":
      return "/stories";
    case "cv":
      return `/jobs/${p.job.id}?docs=1#files`;
    case "debrief":
      return `${interviewPath(p.job.id, p.round.id)}?tab=after#debrief`;
    default:
      return null;
  }
}

const linkClass = "inline-flex min-h-8 items-center gap-1.5 text-sm font-bold text-accent-text hover:underline";
const eyebrow = "text-sm font-bold text-ink";

/** The one step to do next, with how far the prep has come. */
function DoNext({ p }: { p: InterviewPage }) {
  const before = p.prep.filter((s) => s.offsetDays > 0);
  if (!before.length || p.isPast || p.paused) return null;
  const done = before.filter((s) => s.done).length;
  const next = before.find((s) => !s.done);
  const href = next ? stepHref(next, p) : null;
  const late = next?.overdue || next?.dueNow;
  return (
    <section aria-label="Do next" className="rounded-xl bg-linear-to-r from-navy to-navy-2 p-5 text-on-brand">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="inline-flex items-center gap-2 font-bold text-teal">
          <ListChecks className="size-4" aria-hidden />
          {next ? `Do next, ${late ? `was due ${formatDate(next.dueDate)}` : `due ${formatDate(next.dueDate)}`}` : "Prep"}
        </span>
        <span>
          {done} of {before.length} done
        </span>
      </div>
      <h2 className="mt-1.5 text-xl leading-snug font-extrabold text-balance text-white">{next ? next.title : "Every step before the call is done."}</h2>
      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-3">
        {next && !next.autoDone ? (
          <form action={togglePrepHereAction.bind(null, p.job.id, p.round.id, next.id, true)}>
            <button type="submit" title={`Mark "${next.title}" as done`} className="inline-flex min-h-10 items-center gap-2 rounded-md bg-teal px-4 text-sm font-bold text-navy hover:brightness-110">
              <Check className="size-4" aria-hidden />
              Mark done
            </button>
          </form>
        ) : null}
        {href ? (
          <Link href={href} className="inline-flex min-h-10 items-center gap-1.5 text-sm font-bold text-white hover:underline" aria-label={`Go: ${next?.title ?? ""}`}>
            Go
            <ArrowRight className="size-4" aria-hidden />
          </Link>
        ) : null}
        <div role="progressbar" aria-label="Prep done" aria-valuemin={0} aria-valuemax={before.length} aria-valuenow={done} className="h-2 min-w-32 flex-1 overflow-hidden rounded-full bg-white/15">
          <div className="h-full rounded-full bg-teal" style={{ width: `${Math.round((done / before.length) * 100)}%` }} />
        </div>
      </div>
    </section>
  );
}

function StepList({ p, steps }: { p: InterviewPage; steps: PrepStepView[] }) {
  return (
    <ul className="grid gap-x-6 gap-y-2 sm:grid-cols-2 2xl:grid-cols-3">
      {steps.map((s) => {
        const href = stepHref(s, p);
        return (
          <li key={s.id} className="grid grid-cols-[2rem_1fr_auto] items-start gap-1.5">
            <form action={togglePrepHereAction.bind(null, p.job.id, p.round.id, s.id, !s.done)}>
              <button
                title={s.done ? `Mark "${s.title}" as not done` : `Mark "${s.title}" as done`}
                type="submit"
                disabled={s.autoDone}
                aria-label={s.done ? `Mark "${s.title}" not done` : `Mark "${s.title}" done`}
                className="grid size-8 place-items-center rounded-full hover:bg-surface-2 disabled:cursor-default disabled:hover:bg-transparent"
              >
                {s.done ? <CheckCircle2 className="size-5 text-people" aria-hidden /> : <Circle className="size-5 text-muted" aria-hidden />}
              </button>
            </form>
            <div className="min-w-0 pt-1.5">
              <div className={`text-sm font-semibold ${s.done ? "text-muted line-through decoration-1" : "text-ink"}`}>{s.title}</div>
              <div className="flex flex-wrap gap-x-3 text-xs">
                {!s.done && s.overdue ? <span className="font-bold text-product">Overdue</span> : !s.done && s.dueNow ? <span className="font-bold text-product">Do now</span> : null}
                {s.autoDone ? <span className="font-bold text-people">Done in the app</span> : null}
                {href && !s.done ? (
                  <Link href={href} className="inline-flex items-center gap-1 font-bold text-accent-text" aria-label={`Go: ${s.title}`}>
                    Go
                    <ArrowRight className="size-3" aria-hidden />
                  </Link>
                ) : null}
              </div>
            </div>
            {s.custom ? (
              <form action={deletePrepStepHereAction.bind(null, p.job.id, p.round.id, s.id)}>
                <button title={`Delete the step "${s.title}"`} type="submit" className="grid size-8 place-items-center rounded text-muted hover:text-danger" aria-label={`Delete "${s.title}"`}>
                  <Trash2 className="size-4" aria-hidden />
                </button>
              </form>
            ) : (
              <span />
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** The prep steps by the day they are due, with the call itself in its place. */
function Days({ p }: { p: InterviewPage }) {
  const before = p.prep.filter((s) => s.offsetDays > 0);
  const after = p.prep.filter((s) => s.offsetDays <= 0);
  const dates = [...new Set(before.map((s) => s.dueDate))].sort();
  const count = (steps: PrepStepView[]) => `${steps.filter((s) => s.done).length} of ${steps.length} done`;
  const tone = (steps: PrepStepView[]): DayTab["tone"] => (steps.every((s) => s.done) ? "done" : steps.some((s) => s.overdue || s.dueNow) ? "late" : "plain");
  const days: DayTab[] = [
    ...dates.map((date) => {
      const steps = before.filter((s) => s.dueDate === date);
      return { key: date, label: formatDate(date), sub: count(steps), tone: tone(steps), body: <StepList p={p} steps={steps} /> };
    }),
    {
      key: "call",
      label: formatDate(p.round.date),
      sub: p.paused ? "The call, paused" : "The call",
      tone: "call" as const,
      body: (
        <div className="text-sm">
          <div className="font-bold text-ink">
            {p.round.name}, {whenLine(p)} · {p.paused ? "Paused" : countdown(p.today, p.round.date)}
          </div>
          {p.people.length ? <div className="text-muted">with {peopleLine(p)}</div> : null}
          {p.round.notes ? <p className="mt-1.5 max-w-[80ch] whitespace-pre-line text-ink">{p.round.notes}</p> : null}
        </div>
      ),
    },
    ...(after.length ? [{ key: "after", label: "After", sub: count(after), tone: tone(after), body: <StepList p={p} steps={after} /> }] : []),
  ];
  const firstOpen = p.isPast ? (after.length ? "after" : "call") : (before.find((s) => !s.done)?.dueDate ?? "call");
  return (
    <FoldCard
      storageKey="interview-days"
      id="days"
      title="Your days around it"
      icon={<CalendarDays />}
      className="scroll-mt-4"
      actions={
        <span className="text-sm text-muted">
          {p.prep.filter((s) => s.done).length} of {p.prep.length} done
        </span>
      }
    >
      <DaysStrip days={days} initial={firstOpen} />
      <details className="mt-4">
        <summary className="inline-flex cursor-pointer items-center gap-1.5 text-sm font-bold text-accent-text">
          <ListPlus className="size-4" aria-hidden />
          Add your own step
        </summary>
        <form action={addPrepStepHereAction.bind(null, p.job.id, p.round.id)} className="mt-3 flex flex-wrap items-end gap-3">
          <label className="min-w-60 flex-1 text-sm">
            <span className="font-bold text-ink">Step</span>
            <input name="title" required maxLength={200} className={`${inputClass} mt-1.5`} placeholder="Test the camera and the join link" />
          </label>
          <label className="text-sm">
            <span className="font-bold text-ink">Due</span>
            <select name="offsetDays" defaultValue="1" className={`${selectClass} mt-1.5 block`}>
              {OFFSET_CHOICES.map((n) => (
                <option key={n} value={n}>
                  {offsetLabel(n)}
                </option>
              ))}
            </select>
          </label>
          <SubmitButton title="Add this step to your prep plan" icon={<ListPlus />} variant="secondary" pending="Adding…">
            Add step
          </SubmitButton>
        </form>
      </details>
    </FoldCard>
  );
}

function RunOfShow({ p }: { p: InterviewPage }) {
  const total = totalMinutes(p.runOfShow);
  const booked = p.round.durationMinutes;
  const rows = [...p.runOfShow, ...Array.from({ length: Math.max(0, Math.min(2, MAX_SEGMENTS - p.runOfShow.length)) }, () => ({ title: "", minutes: 10, land: "" }))];
  return (
    <FoldCard storageKey="interview-run-of-show" id="run-of-show" title="Run of show" icon={<Clock />} className="scroll-mt-4" padded={false} actions={<span className="text-sm text-muted">{total} min</span>}>
      <ol>
        {timeline(p.runOfShow).map((s, i) => (
          <li key={i} className="grid grid-cols-[4.25rem_1fr] gap-3 border-b border-line px-5 py-3">
            <div>
              <div className="font-extrabold text-ink tabular-nums">
                {s.start}–{s.end}
              </div>
              <div className="text-xs text-muted">{s.minutes} min</div>
            </div>
            <div className="text-sm">
              <div className="font-bold text-ink">{s.title}</div>
              {s.land ? (
                <p>
                  <strong className="text-people">Land:</strong> {s.land}
                </p>
              ) : null}
            </div>
          </li>
        ))}
      </ol>
      <div className="space-y-2 px-5 py-3">
        <p className="text-xs text-muted">
          {p.runOfShowIsDefault ? `Suggested for "${p.round.name}".` : "Your plan."} It drives the Live timer.
          {booked ? (
            <span className={booked < total ? "font-bold text-product" : undefined}>
              {" "}
              The call is booked for {booked} min{booked < total ? `, ${total - booked} less than this plan` : ""}.
            </span>
          ) : null}
        </p>
        <SideDrawer key={JSON.stringify(p.runOfShow)} label="Edit the plan" icon={<Pencil className="size-4" aria-hidden />} title="Change the parts, their minutes and what to land" heading="Run of show" sub={`${p.round.name}, ${total} minutes`}>
          <form action={saveRunOfShowAction.bind(null, p.job.id, p.round.id)} className="space-y-4">
            {rows.map((s, i) => (
              <fieldset key={i} className="grid gap-2 border-b border-line pb-4 sm:grid-cols-[1fr_6rem]">
                <legend className="sr-only">Part {i + 1}</legend>
                <label className="text-xs font-bold text-muted">
                  Part {i + 1}
                  <input name="title" defaultValue={s.title} maxLength={80} className={`${inputClass} mt-1`} placeholder={i >= p.runOfShow.length ? "Add a part" : ""} />
                </label>
                <label className="text-xs font-bold text-muted">
                  Minutes
                  <input name="minutes" type="number" min={1} max={240} defaultValue={s.minutes} className={`${inputClass} mt-1`} />
                </label>
                <label className="text-xs font-bold text-muted sm:col-span-2">
                  What to land
                  <input name="land" defaultValue={s.land} maxLength={300} className={`${inputClass} mt-1`} />
                </label>
              </fieldset>
            ))}
            <p className="text-xs text-muted">Leave a part blank to drop it. Up to {MAX_SEGMENTS} parts.</p>
            <SubmitButton title="Save the prep plan for this interview" icon={<Save />} variant="primary" pending="Saving…">
              Save the plan
            </SubmitButton>
          </form>
          {!p.runOfShowIsDefault ? (
            <form action={resetRunOfShowAction.bind(null, p.job.id, p.round.id)} className="mt-2">
              <SubmitButton title="Replace your plan with the suggested one" icon={<Undo2 />} variant="ghost" pending="Resetting…">
                Go back to the suggested plan
              </SubmitButton>
            </form>
          ) : null}
        </SideDrawer>
      </div>
    </FoldCard>
  );
}

function SheetCard({ p }: { p: InterviewPage }) {
  const sheet = p.sheet ?? p.roundSheet;
  const isCovered = (c: InterviewPage["coverage"][number]) => c.verifiedAnswers.classic + c.verifiedAnswers.demo > 0;
  const covered = p.coverage.filter(isCovered).length;
  return (
    <FoldCard storageKey="interview-sheet" title="Cheat sheet and job match" icon={<ClipboardList />}>
      <div className="space-y-3 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${sheet ? "bg-people-soft text-people" : "bg-product-soft text-product"}`}>{sheet ? "Ready" : "No cheat sheet yet"}</span>
          {sheet ? (
            <span className="text-muted">
              Saved {formatDate(localIsoDate(sheet.updatedAt))}
              {p.sheet ? "" : ", attached to this round"}
            </span>
          ) : null}
        </div>
        {p.coverage.length ? (
          <div>
            <div className="text-ink">
              <strong>
                {covered} of {p.coverage.length}
              </strong>{" "}
              competencies have a verified best answer
            </div>
            <ul className="mt-2 space-y-1.5">
              {p.coverage.slice(0, 8).map((c) => (
                <li key={c.name} className="flex items-start gap-2 text-ink">
                  {isCovered(c) ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-people" aria-label="Has a verified answer" /> : <Circle className="mt-0.5 size-4 shrink-0 text-product" aria-label="No verified answer yet" />}
                  {c.name}
                </li>
              ))}
            </ul>
            {p.coverage.length > 8 ? <p className="mt-1.5 text-xs text-muted">and {p.coverage.length - 8} more in Job Fit</p> : null}
          </div>
        ) : (
          <p className="text-muted">Analyze the job description under Targeting to see how your answers cover it.</p>
        )}
      </div>
      <div className="mt-3 flex flex-wrap gap-x-4">
        <Link href={p.roundSheet?.href ?? `/jobs/${p.job.id}/sheet/${p.round.id}`} className={linkClass}>
          <ClipboardList className="size-4" aria-hidden />
          {sheet ? "Open the cheat sheet" : "Build a cheat sheet"}
        </Link>
        {p.roundSheet ? (
          <Link href={`/jobs/${p.job.id}/sheet/${p.round.id}`} className={linkClass}>
            <Plus className="size-4" aria-hidden />
            Build one too
          </Link>
        ) : null}
        <Link href={jobFitHref(p.job.id)} className={linkClass}>
          <Target className="size-4" aria-hidden />
          Job Fit
        </Link>
      </div>
    </FoldCard>
  );
}

/** Things a person told you about themselves in earlier calls, follow-ups first. */
function SharedLines({ details, max }: { details: readonly PersonDetailView[]; max: number }) {
  if (!details.length) return null;
  return (
    <ul className="mt-1.5 space-y-2">
      {details.slice(0, max).map((d) => (
        <li key={d.id}>
          <DetailKindPill kind={d.kind} />
          <span className="mt-0.5 block text-ink" title={d.quote ? `“${d.quote}”` : undefined}>
            {d.detail}
            {d.round ? <span className="text-muted"> ({d.round.name}, {formatDate(d.round.date)})</span> : null}
          </span>
        </li>
      ))}
      {details.length > max ? <li className="text-xs text-muted">and {details.length - max} more in the full profile</li> : null}
    </ul>
  );
}

const personLine = (x: RoundInterviewerView) => [x.role, x.profile?.headline ?? x.title].filter(Boolean).join(" · ");
const cardsFor = (p: InterviewPage, id: string) => (p.people.length > 1 ? p.cards.filter((c) => c.personIds.includes(id)) : p.cards);

interface PeopleAi {
  hasKey: boolean;
  running: boolean;
  lastRun: ReturnType<typeof aiLastRun>;
}

function Meeting({ p, ai }: { p: InterviewPage; ai: PeopleAi }) {
  const people: PanelPerson[] = p.people.map(({ id, name }) => ({ id, name }));
  const panelCommon = p.people.length > 1 ? sheetCommon(p) : [];
  const unread = p.people.some((x) => x.profile && !x.profile.insights);
  return (
    <FoldCard storageKey="interview-meeting" id="people" className="scroll-mt-4" title="Who you're meeting" icon={<Users />} actions={people.length > 1 ? <span className="text-sm text-muted" title={`${people.length} people on this interview`}>{people.length}</span> : null}>
      {p.people.length ? (
        <ul className="-my-3 divide-y divide-line text-sm">
          {p.people.map((x) => {
            const shared = p.shared[x.id] ?? [];
            const n = cardsFor(p, x.id).length;
            return (
              <li key={x.id}>
                <details className="group/person" open={p.people.length === 1 ? true : undefined}>
                  <summary title={`Show more or less about ${x.name}`} className="flex cursor-pointer list-none items-start gap-3 py-3 [&::-webkit-details-marker]:hidden">
                    <PersonAvatar people={people} id={x.id} size="md" />
                    <span className="min-w-0 flex-1">
                      <span className="block font-bold text-ink group-hover/person:underline">{x.name}</span>
                      <span className="block text-muted">{personLine(x) || "No role or title yet"}</span>
                    </span>
                    <ChevronDown className="mt-1 size-4 shrink-0 text-muted transition-transform group-open/person:rotate-180" aria-hidden />
                  </summary>
                  <div className="space-y-3 pb-4 pl-11">
                    <Lens p={p} id={x.id} />
                    <Lines items={backgroundLines(x)} empty={x.profile ? "Their LinkedIn profile has no summary." : "No LinkedIn profile added yet."} />
                    {caresFor(p, x).length ? (
                      <div title={AI_READING}>
                        <h3 className={`${eyebrow} mb-1`}>Likely to care about</h3>
                        <Lines items={caresFor(p, x)} />
                      </div>
                    ) : null}
                    {commonFor(p, x).length ? (
                      <div>
                        <h3 className={`${eyebrow} mb-1`}>Common ground</h3>
                        <CommonLines items={commonFor(p, x)} />
                      </div>
                    ) : null}
                    {shared.length ? (
                      <div>
                        <h3 className={eyebrow}>What they&rsquo;ve shared</h3>
                        <SharedLines details={shared} max={3} />
                      </div>
                    ) : null}
                    <div className="flex flex-wrap gap-x-4">
                      {people.length > 1 ? <FullProfileButton person={{ id: x.id, name: x.name }} /> : null}
                      {n ? <LikelyForButton person={{ id: x.id, name: x.name }} count={n} /> : null}
                    </div>
                  </div>
                </details>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-sm text-muted">No interviewers on this interview yet. Add them on the job page under Edit or reschedule.</p>
      )}
      {panelCommon.length ? (
        <div className="mt-4 rounded-lg bg-people-soft p-3 text-sm text-ink">
          <strong className="text-people">Common ground with the panel:</strong> {panelCommon.map((c) => c.text).join(" · ")}
        </div>
      ) : null}
      {p.people.length ? (
        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
          {unread ? <ReadPeople p={p} ai={ai} /> : null}
          <ProfilesDrawer people={people} profiles={p.people.map((x) => ({ id: x.id, body: <Profile p={p} x={x} people={people} ai={ai} /> }))} />
          <Link href={`/jobs/${p.job.id}/sheet/${p.round.id}`} className={linkClass}>
            <FileUp className="size-4" aria-hidden />
            Add LinkedIn
          </Link>
        </div>
      ) : null}
    </FoldCard>
  );
}

const AI_READING = "The AI's reading of their profile, not something they said";

/** Their background as short lines: the AI's, or the saved summary a sentence at a time until it has read them. */
const backgroundLines = (x: RoundInterviewerView): string[] =>
  x.profile?.insights?.points.length
    ? x.profile.insights.points
    : (x.profile?.summary ?? "")
        .split(/(?<=[.!?])\s+(?=\p{Lu})/u)
        .map((t) => t.trim())
        .filter(Boolean);

/** The match for this round knows the most; before it, what their profile suggests. */
const caresFor = (p: InterviewPage, x: RoundInterviewerView): string[] => {
  const forRound = p.likely.people[x.id]?.cares ?? [];
  return forRound.length ? forRound : (x.profile?.insights?.cares ?? []);
};

interface CommonLine {
  text: string;
  /** What it rests on, for the hover text. */
  basis?: string;
}

/** Common ground with one person. The cheat sheet's own lines are about the panel, so they count only when there is one person. */
const commonFor = (p: InterviewPage, x: RoundInterviewerView): CommonLine[] => {
  const own = (x.profile?.insights?.common ?? []).map((c) => ({ text: c.text, basis: `From their profile: "${c.theirs}", and a verified fact of yours` }));
  return own.length || p.people.length > 1 ? own : sheetCommon(p);
};
const sheetCommon = (p: InterviewPage): CommonLine[] => (p.sheet?.content.sections.common ?? []).map((c) => ({ text: c.text || c.label })).filter((c) => c.text);

function Lines({ items, empty }: { items: readonly string[]; empty?: string }) {
  if (!items.length) return empty ? <p className="text-muted">{empty}</p> : null;
  return (
    <ul className="list-disc space-y-1 pl-4 text-ink marker:text-accent-text">
      {items.map((t, i) => (
        <li key={i}>{t}</li>
      ))}
    </ul>
  );
}

function CommonLines({ items }: { items: readonly CommonLine[] }) {
  return (
    <ul className="list-disc space-y-1 pl-4 text-ink marker:text-accent-text">
      {items.map((c, i) => (
        <li key={i} title={c.basis}>
          {c.text}
        </li>
      ))}
    </ul>
  );
}

/** What the AI thinks someone will look at in this round, from Match with AI. */
function Lens({ p, id }: { p: InterviewPage; id: string }) {
  const lens = p.likely.people[id]?.lens;
  if (!lens) return null;
  return (
    <div className="flex items-start gap-2.5 rounded-lg bg-surface-2 p-3 text-ink" title={AI_READING}>
      <Sparkles className="mt-0.5 size-4 shrink-0 text-accent-text" aria-hidden />
      <div>
        <strong>In this round</strong>
        <p>{lens}</p>
      </div>
    </div>
  );
}

/** Has the AI read one person's saved profile, or everyone's. */
function ReadPeople({ p, ai, x }: { p: InterviewPage; ai: PeopleAi; x?: RoundInterviewerView }) {
  const again = x ? Boolean(x.profile?.insights) : false;
  return (
    <form action={personInsightsAction.bind(null, p.job.id, p.round.id, x?.id ?? null)}>
      <SubmitButton
        variant={x ? "ghost" : "secondary"}
        icon={again ? <RefreshCw /> : <Sparkles />}
        pending="Starting…"
        disabled={!ai.hasKey || ai.running}
        lastRun={ai.lastRun}
        title={
          ai.hasKey
            ? `The AI reads ${x ? `${x.name}'s` : "their"} saved LinkedIn summary, role and what they shared about work, with your verified facts, for what they likely care about and what you have in common (uses your AI service; Settings lists what is sent)`
            : "Connect an AI service in Settings first"
        }
      >
        {ai.running ? "Reading…" : again ? "Read again" : "Read with AI"}
      </SubmitButton>
    </form>
  );
}

/** Everything the app holds on one person, for the full profile panel. */
function Profile({ p, x, people, ai }: { p: InterviewPage; x: RoundInterviewerView; people: PanelPerson[]; ai: PeopleAi }) {
  const shared = p.shared[x.id] ?? [];
  const cares = caresFor(p, x);
  const common = commonFor(p, x);
  const read = Boolean(x.profile?.insights);
  const cards = cardsFor(p, x.id);
  const Part = ({ title, children }: { title: string; children: ReactNode }) => (
    <section>
      <h3 className={`${eyebrow} mb-1.5`}>{title}</h3>
      {children}
    </section>
  );
  return (
    <div className="space-y-6 text-sm">
      <div className="flex flex-wrap items-center gap-4">
        <PersonAvatar people={people} id={x.id} size="lg" />
        <div className="min-w-0 flex-1">
          <div className="text-xl font-extrabold text-ink">{x.name}</div>
          <div className="text-muted">{x.profile?.headline ?? x.title ?? "No title yet"}</div>
          {x.role ? <span className="mt-1 inline-block rounded-full bg-process-soft px-2.5 py-0.5 text-xs font-bold text-process">{x.role}</span> : null}
        </div>
        {p.job.companyId ? (
          <Link href={`/companies/${p.job.companyId}#people`} className={linkClass}>
            <Pencil className="size-4" aria-hidden />
            Edit on the company page
          </Link>
        ) : null}
      </div>
      <Lens p={p} id={x.id} />
      <div className="grid items-start gap-6 sm:grid-cols-2">
        <div className="space-y-6">
          <Part title="Background">
            <Lines items={backgroundLines(x)} empty="Nothing yet. Add their LinkedIn PDF to fill this in." />
          </Part>
          {x.profile?.roles.length ? (
            <Part title="Experience">
              <Lines items={x.profile.roles} />
            </Part>
          ) : null}
          {x.profile?.education.length ? (
            <Part title="Education">
              <Lines items={x.profile.education} />
            </Part>
          ) : null}
        </div>
        <div className="space-y-6">
          <Part title="Likely to care about">
            <Lines items={cares} empty={!x.profile ? "Add their LinkedIn PDF, and the AI fills this in." : read ? "Their profile says too little to tell." : "Not read yet. Use Read with AI below."} />
            {cares.length ? <p className="mt-1.5 text-xs text-muted">The AI&rsquo;s reading, not something they said.</p> : null}
          </Part>
          <Part title="Common ground">
            {common.length ? <CommonLines items={common} /> : <p className="text-muted">{!x.profile ? "Add their LinkedIn PDF, and the AI looks for it." : read ? "Nothing in their profile matches your verified facts." : "Not read yet. Use Read with AI below."}</p>}
          </Part>
          <Part title="What they've shared">{shared.length ? <SharedLines details={shared} max={shared.length} /> : <p className="text-muted">Nothing kept from a call with {firstName(x.name)} yet.</p>}</Part>
        </div>
      </div>
      {cards.length ? (
        <Part title={`What ${firstName(x.name)} will likely ask`}>
          <ul className="divide-y divide-line border-y border-line">
            {cards.map((c) => (
              <li key={c.key} className="py-2 font-semibold text-ink">
                {c.question}
              </li>
            ))}
          </ul>
          <div className="mt-2">
            <LikelyForButton person={{ id: x.id, name: x.name }} count={cards.length} />
          </div>
        </Part>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-x-4 border-t border-line pt-3">
        <span className="text-xs text-muted">{x.profileAt ? `From their LinkedIn PDF, read ${formatDate(localIsoDate(x.profileAt))}. Only this summary is kept.` : "No LinkedIn PDF read yet."}</span>
        <span className="flex flex-wrap items-center gap-x-4">
          {x.profile ? <ReadPeople p={p} ai={ai} x={x} /> : null}
          <Link href={`/jobs/${p.job.id}/sheet/${p.round.id}`} className={linkClass}>
            <FileUp className="size-4" aria-hidden />
            {x.profileAt ? "Replace the PDF" : "Add the PDF"}
          </Link>
          <Link href={`${interviewPath(p.job.id, p.round.id)}/dossier#interviewer`} className={linkClass}>
            <BookOpen className="size-4" aria-hidden />
            Dossier
          </Link>
        </span>
      </div>
    </div>
  );
}

function AskCard({ p, ask }: { p: InterviewPage; ask: AskExtras }) {
  const n = p.askQuestions.length;
  return (
    <FoldCard storageKey="interview-ask" title="Questions to ask" icon={<MessageSquare />} id="ask" className="scroll-mt-4" actions={n ? <span className="text-sm text-muted" title={`${n} on the list`}>{n}</span> : null}>
      {n ? (
        <ol className="-mt-2 divide-y divide-line text-sm text-ink">
          {p.askQuestions.map((q, i) => (
            <li key={`${i}-${q}`} className="flex items-start gap-3 py-2">
              <span className="w-4 shrink-0 pt-1 font-bold text-muted tabular-nums">{i + 1}</span>
              <span className="min-w-0 flex-1 pt-1">{q}</span>
              <form action={removeAskHereAction.bind(null, p.job.id, p.round.id, q)}>
                <button type="submit" title="Take this question off the list" aria-label={`Take off: ${q}`} className="grid size-7 place-items-center rounded text-muted hover:bg-surface-2 hover:text-danger">
                  <X className="size-4" aria-hidden />
                </button>
              </form>
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-sm text-muted">None yet. Write three: they show on the Live view to tick off.</p>
      )}
      {p.askFromSheet ? <p className="mt-1 text-xs text-muted">From the cheat sheet. Edit to make them your own list.</p> : null}
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <SideDrawer
          key={`${n}-${ask.unsaved.length}`}
          label={ask.suggestions.length ? `Pick from your library (${ask.suggestions.length} fit)` : "Your library"}
          icon={<Library className="size-4" aria-hidden />}
          title="Pick questions to ask from your library"
          heading="Questions to ask from your library"
          sub={`For ${p.round.name}. Room for ${Math.max(0, MAX_ASK_PER_INTERVIEW - n)} more on this interview.`}
        >
          <AskLibrary p={p} ask={ask} />
          <Link href="/questions-to-ask" className={`${linkClass} mt-6`}>
            <ExternalLink className="size-4" aria-hidden />
            Open the library
          </Link>
        </SideDrawer>
      </div>
      <details className="mt-3">
        <summary className="inline-flex cursor-pointer items-center gap-1.5 text-sm font-bold text-accent-text">
          <Pencil className="size-4" aria-hidden />
          Edit the list
        </summary>
        <form action={saveAskQuestionsAction.bind(null, p.job.id, p.round.id)} className="mt-2 space-y-2">
          <label htmlFor="ask-questions" className="text-xs text-muted">
            One per line. Clear it to go back to the cheat sheet&apos;s.
          </label>
          <textarea id="ask-questions" key={p.askQuestions.join("\n")} name="questions" rows={7} defaultValue={p.askQuestions.join("\n")} className={inputClass} />
          <SubmitButton title="Save your questions to ask in this interview" icon={<Save />} variant="secondary" pending="Saving…">
            Save questions
          </SubmitButton>
        </form>
      </details>
    </FoldCard>
  );
}

/** The library, inside the Questions to ask card's sliding panel. */
function AskLibrary({ p, ask }: { p: InterviewPage; ask: AskExtras }) {
  const room = MAX_ASK_PER_INTERVIEW - p.askQuestions.length;
  return (
      <div className="space-y-8">
        <div>
          <h3 className="mb-2 text-sm font-bold text-ink">Fits this interview</h3>
          {ask.suggestions.length ? (
            <form action={addAskFromLibraryAction.bind(null, p.job.id, p.round.id)} className="space-y-3">
              <p className="text-xs text-muted">
                Ranked by the company, {p.round.name ? `the interview (${p.round.name})` : "the interview"}, who you are meeting and the job. Room for {Math.max(0, room)} more on this interview.
              </p>
              <ul className="divide-y divide-line">
                {ask.suggestions.map((s) => (
                  <li key={s.question.id} className="flex gap-3 py-2.5 text-sm">
                    <input type="checkbox" name="askId" value={s.question.id} aria-label={`Add: ${s.question.text.slice(0, 80)}`} className="mt-0.5 size-5 shrink-0 accent-[var(--accent)]" />
                    <div className="min-w-0">
                      <div className="font-semibold text-ink">{s.question.text}</div>
                      {s.question.why ? <div className="text-xs text-muted">{s.question.why}</div> : null}
                      <div className="mt-1 flex flex-wrap gap-1">
                        {s.reasons.map((r) => (
                          <span key={r} className="rounded-full bg-people-soft px-2 py-0.5 text-xs font-bold text-people">
                            {r}
                          </span>
                        ))}
                        {s.askedHere.map((a) => (
                          <span key={a.roundId} className="rounded-full bg-product-soft px-2 py-0.5 text-xs font-bold text-product" title={a.answer ?? undefined}>
                            Asked in {a.roundName}
                          </span>
                        ))}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
              <SubmitButton title="Add the ticked questions to ask to this interview" icon={<ListPlus />} variant="secondary" pending="Adding…">
                Add ticked to this interview
              </SubmitButton>
            </form>
          ) : (
            <p className="text-sm text-muted">
              Nothing in your library fits that is not on the list already.{" "}
              <Link href="/questions-to-ask" className="font-semibold text-accent-text underline">
                Add questions or start with the starter set
              </Link>
              .
            </p>
          )}
        </div>
        <div>
          <h3 className="mb-2 text-sm font-bold text-ink">Not in your library yet</h3>
          {ask.unsaved.length ? (
            <form action={saveAsksToLibraryAction.bind(null, p.job.id, p.round.id)} className="space-y-3">
              <p className="text-xs text-muted">Saved with this company, this interview as the time to ask, and the interviewers&apos; roles. Change the tags in the library.</p>
              <ul className="space-y-2">
                {ask.unsaved.map((u) => (
                  <li key={u.text}>
                    <label className="flex gap-3 text-sm">
                      <input type="checkbox" name="text" value={u.text} defaultChecked={!u.like} className="mt-0.5 size-5 shrink-0 accent-[var(--accent)]" />
                      <span className="min-w-0">
                        <span className="text-ink">{u.text}</span>
                        {u.like ? <span className="block text-xs text-product">Looks like &ldquo;{u.like.text}&rdquo;, already in the library</span> : null}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
              <SubmitButton title="Save the ticked questions to your Questions to ask library" icon={<Save />} variant="secondary" pending="Saving…">
                Save ticked to the library
              </SubmitButton>
            </form>
          ) : (
            <p className="text-sm text-muted">{p.askQuestions.length ? "Every question on this interview is in your library." : "No questions on this interview yet."}</p>
          )}
        </div>
      </div>
  );
}

/** What the likely questions card needs to be edited: only before the call. */
function likelyEditing(db: AppDatabase, p: InterviewPage, hasKey: boolean): LikelyEditing | undefined {
  if (p.isPast) return undefined;
  const runKey = `question-match:${p.round.id}`;
  const saved = savedForRole(db, p);
  const kind = likelyRoundKind(db, p.round).label;
  const byRef = new Map(p.cards.map((c) => [c.ref, c]));
  return {
    act: editLikelyAction.bind(null, p.job.id, p.round.id),
    match: matchLikelyAction.bind(null, p.job.id, p.round.id),
    running: Boolean(runningRun(db, runKey)),
    hasKey,
    lastRun: aiLastRun(runKey),
    kind: /(round|interview|screen|call|chat)$/i.test(kind) ? kind : `${kind} round`,
    matched: Boolean(p.likely.matchedAt),
    changes: waitingChanges(p).map((c) => ({
      id: c.id,
      kind: c.kind,
      question: c.question,
      who: askerNames(p, c.personIds),
      from: c.ref ? askerNames(p, byRef.get(c.ref)?.personIds ?? []) : null,
      why: c.why,
      when: whenInPlan(p, c.when || null),
    })),
    earlier: earlierSuggestions(db, p).map((s) => ({ key: s.key, question: s.question, who: askerNames(p, s.personIds), from: s.from, savedId: s.savedId })),
    off: p.cardsOff.map((c) => ({ ref: c.ref, question: c.question })),
    roles: Object.fromEntries(
      p.cards.flatMap((c) => {
        const forRoles = rolesFor(p, c);
        return forRoles.length ? [[c.ref, { label: forRoles.map((r) => r.label).join(" and "), saved: saved.has(c.ref) }]] : [];
      }),
    ),
  };
}

export function LikelyCard({ p, after, view, edit }: { p: InterviewPage; after: AfterCallView | undefined; view: LikelyView; edit?: LikelyEditing }) {
  const who = p.people.length > 1 ? "the panel" : (p.people[0]?.name ?? "they");
  const was = p.people.length === 0 ? "were" : "was";
  return (
    <LikelyPanel
      key={view ?? "cards"}
      title={after ? `What ${who} ${was} likely to ask, and what was asked` : `What ${who} will likely ask`}
      cards={cardViews(p)}
      people={p.people.map(({ id, name }) => ({ id, name }))}
      after={after}
      initial={view}
      edit={edit}
    />
  );
}

export function Before({ db, hasKey, p, ask, after, view }: { db: AppDatabase; hasKey: boolean; p: InterviewPage; ask: AskExtras; after: AfterCallView | undefined; view: LikelyView }) {
  return (
    <div className="grid items-start gap-5 lg:grid-cols-[19rem_minmax(0,1fr)] xl:grid-cols-[21rem_minmax(0,1fr)_21rem] 2xl:grid-cols-[23rem_minmax(0,1fr)_23rem]">
      <div className="space-y-5">
        <SheetCard p={p} />
        <RunOfShow p={p} />
      </div>
      <div className="min-w-0 space-y-5 max-lg:order-first lg:row-span-2 xl:row-span-1">
        <DoNext p={p} />
        <Days p={p} />
        <LikelyCard p={p} after={after} view={view} edit={likelyEditing(db, p, hasKey)} />
      </div>
      <div className="space-y-5">
        <Meeting p={p} ai={{ hasKey, running: Boolean(runningRun(db, `person-insights:${p.round.id}`)), lastRun: aiLastRun(`person-insights:${p.round.id}`) }} />
        <AskCard p={p} ask={ask} />
      </div>
    </div>
  );
}
