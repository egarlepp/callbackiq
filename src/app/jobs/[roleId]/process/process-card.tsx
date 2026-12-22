import { aiLastRun } from "@/lib/app/server";
import {
  ArrowLeft,
  Paperclip,
  ArrowRight,
  CalendarDays,
  CalendarPlus,
  CheckCircle2,
  ClipboardList,
  FileText,
  Link2,
  ListChecks,
  MessagesSquare,
  NotebookPen,
  Pencil,
  Play,
  Plus,
  Route,
  RotateCcw,
  Save,
  SkipForward,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { CallLengthField } from "@/components/call-length-field";
import { CALL_MINUTES } from "@/lib/jobs/call-length";
import Link from "next/link";
import type { ReactNode } from "react";
import { FoldCard } from "@/components/fold-card";
import { FOLD_OPEN_ONLY } from "@/components/fold";
import { InterviewerRows } from "@/components/interviewer-rows";
import { RoundKindIcon } from "@/components/round-kind-icon";
import { SubmitButton } from "@/components/submit-button";
import { Button, CellLink, Field, inputClass, selectClass } from "@/components/ui";
import { personHref } from "@/lib/links";
import type { CompanyPerson } from "@/lib/jobs/step-who";
import type { ProcessProposal } from "@/lib/db/schema";
import { formatDate, formatTime } from "@/lib/jobs/calendar";
import { roundHistory } from "@/lib/jobs/round-history";
import { currentRoundId } from "@/lib/jobs/round-phase";
import { ROUND_FORMAT_LABELS, ROUND_FORMATS, ROUND_GROUP_LABELS, ROUND_GROUPS, ROUND_KINDS, roundFormatsLabel, roundKind } from "@/lib/jobs/round-catalog";
import { STEP_STATE_LABELS, type StepView } from "@/lib/services/hiring-process";
import {
  addStepAction,
  applyProposalAction,
  bookStepAction,
  bookStepFromInviteAction,
  deleteStepAction,
  doneStepAction,
  discardProposalAction,
  linkStepAction,
  moveStepAction,
  readProcessAction,
  refreshInvitesAction,
  restoreStepAction,
  resumeStepAction,
  skipStepAction,
  updateStepAction,
} from "../../process-actions";
import { CalendarPick, type CalendarPickData } from "./calendar-pick";
import { KindPicker } from "./kind-picker";
import { AddRoundsButton, AddRoundsPanel } from "./add-rounds-toggle";
import { KindSelect } from "./kind-select";
import { QuickAddRounds } from "./quick-add";
import { WhoPicker } from "./who-picker";
import { JobPauseToggle, RoundPauseToggle } from "@/components/pause-toggle";
import type { JobHold } from "@/lib/services/paused-rounds";
import { pausedSince } from "@/lib/jobs/paused-label";
import { ProcessStrip, type StripStep } from "./process-strip";

export interface ProcessCardProps {
  roleId: string;
  steps: readonly StepView[];
  proposal: ProcessProposal | null;
  today: string;
  hasKey: boolean;
  /** Interviewer roles offered when booking. */
  roles: readonly string[];
  /** Interviews that have a cheat sheet. */
  sheets: ReadonlyMap<string, string>;
  /** The interviews with a sheet of their own, not only one attached to their round. */
  ownSheets: ReadonlySet<string>;
  /** Prep progress for the next booked interview, by interview id. */
  prep: ReadonlyMap<string, { done: number; total: number }>;
  /** Bank questions tagged with each kind, by kind key. */
  questionCounts: ReadonlyMap<string, number>;
  /** What each round holds (cheat sheets, transcripts), by step id. */
  artifacts?: ReadonlyMap<string, readonly StepArtifact[]>;
  /** Step to open first, from ?step=. */
  open?: string;
  /** The job's company, for linking people; null when the job has none. */
  company?: { id: string; name: string } | null;
  /** The company's people, offered in each round's Who picker. */
  people?: readonly CompanyPerson[];
  /** Calendar invites offered in Book it. */
  calendar?: CalendarPickData;
  /** Open Book it on the opened step (after reading the calendars from it). */
  openBooking?: boolean;
  /**
   * Prep by round: drawn without its own card (the tab is the card), rounds
   * stretched across the width, each round's panel in the color of its 3P.
   */
  bare?: boolean;
  /** Set while the whole job is on hold. */
  jobHold?: JobHold | null;
  /** Prepare, Practice or Prove for each round, by step id. */
  phases?: ReadonlyMap<string, "prepare" | "practice" | "prove" | null>;
  /** More for a round's panel (its prep, questions, debrief), by step id. */
  extras?: ReadonlyMap<string, ReactNode>;
  /** Small buttons at the top right of a round's panel (its structure, the AI's read), by step id. */
  tools?: ReadonlyMap<string, ReactNode>;
  /** What a round's own documents say about it, by step id: shown in place of its kind's typical line. */
  roundInfo?: ReadonlyMap<string, { tests: string | null; questions: number }>;
}

/** A cheat sheet, transcript, file or link that belongs to a round, shown in its detail. */
export interface StepArtifact {
  kind: "sheet" | "transcript" | "file" | "link";
  key: string;
  title: string;
  href: string;
  detail: string;
}

const STATE_CHIP: Record<StepView["state"], string> = {
  done: "bg-people-soft text-people",
  scheduled: "bg-process-soft text-process",
  "to-schedule": "border border-dashed border-muted text-muted",
  paused: "bg-product-soft text-product",
  skipped: "border border-line-2 text-muted",
};

const linkClass = "inline-flex items-center gap-1.5 text-sm font-bold text-accent-text hover:underline [&_svg]:size-4";

function whenLabel(s: StepView): string {
  if (s.interview) return formatDate(s.interview.date);
  return s.state === "skipped" ? "Not needed" : s.state === "done" ? "Done, no date" : s.state === "paused" ? "On hold, not booked" : "Not booked";
}

function KindOptions() {
  return (
    <>
      <option value="">Your own kind</option>
      {ROUND_GROUPS.map((g) => (
        <optgroup key={g} label={ROUND_GROUP_LABELS[g]}>
          {ROUND_KINDS.filter((k) => k.group === g).map((k) => (
            <option key={k.key} value={k.key}>
              {k.label}
            </option>
          ))}
        </optgroup>
      ))}
    </>
  );
}

/** Who, format, length and notes: shared by Add with all the details and Edit this round. All optional. */
function StepDetailFields({ step, p }: { step?: StepView; p: ProcessCardProps }) {
  return (
    <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
      <Field
        label="Who"
        hint={p.company ? `optional: people at ${p.company.name}, a new person, or just a name` : "optional: type each name and press Enter"}
      >
        <WhoPicker initial={step?.who ?? null} people={p.people ?? []} company={p.company?.name ?? null} />
      </Field>
      <fieldset>
        <legend className="mb-1.5 block text-sm font-bold text-ink">
          Format <span className="font-normal text-muted">tick all that apply</span>
        </legend>
        <div className="flex flex-wrap gap-x-3 gap-y-1.5 text-sm text-ink">
          {ROUND_FORMATS.map((f) => (
            <label key={f} className="flex items-center gap-1.5" title={f === "take-home" ? "Work you do before the round, such as a case study. Tick how it is presented too." : undefined}>
              <input type="checkbox" name="format" value={f} defaultChecked={step?.formats.includes(f)} className="size-4" />
              {ROUND_FORMAT_LABELS[f]}
            </label>
          ))}
        </div>
      </fieldset>
      <Field label="Minutes" hint="optional">
        <input name="minutes" type="number" min={5} max={7200} step={5} defaultValue={step?.minutes ?? ""} className={inputClass} />
      </Field>
      <div className="sm:col-span-3">
        <Field label="Notes" hint="optional">
          <textarea name="notes" rows={2} maxLength={2000} defaultValue={step?.notes ?? ""} className={inputClass} />
        </Field>
      </div>
      <label className="flex items-center gap-2 text-sm text-ink sm:col-span-3">
        <input type="checkbox" name="isFinal" defaultChecked={step?.isFinal} className="size-4" />
        This is the final round
      </label>
    </div>
  );
}

function BookingFields({ roles, today, step, people, company }: { roles: readonly string[]; today: string; step: StepView; people: readonly CompanyPerson[]; company: string | null }) {
  // The round's people at the company come along as its interviewers; names that are not people stay on the round only.
  const initial = step.whoList.flatMap((w) => (w.person ? [{ name: w.person.name, role: w.person.role }] : []));
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-[1fr_1fr_7rem] gap-3">
        <Field label="Date">
          <input name="date" type="date" required defaultValue={today} className={inputClass} />
        </Field>
        <Field label="Time">
          <input name="time" type="time" className={inputClass} />
        </Field>
        <CallLengthField hint="min" defaultValue={step.minutes !== null && step.minutes <= CALL_MINUTES.max ? step.minutes : null} />
      </div>
      <InterviewerRows initial={initial} roles={roles} people={people.map((x) => ({ name: x.name, role: x.role, title: x.title }))} company={company} />
      <Field label="Notes for the interview" hint="optional">
        <input name="bookingNotes" maxLength={4000} className={inputClass} />
      </Field>
    </div>
  );
}

/** Who a planned round is with: people at the company link to their card; other names are plain text. */
function WhoList({ entries, companyId }: { entries: StepView["whoList"]; companyId: string | null }) {
  return (
    <span className="flex flex-wrap gap-x-1">
      {entries.map((w, i) => (
        <span key={w.name}>
          {w.person && companyId ? (
            <CellLink href={personHref(companyId, w.person.id)} title={`Open ${w.person.name} on the company page`}>
              {w.person.name}
            </CellLink>
          ) : (
            w.name
          )}
          {w.person?.role ? <span className="text-muted"> ({w.person.role})</span> : null}
          {i < entries.length - 1 ? "," : null}
        </span>
      ))}
    </span>
  );
}

/** Book it by typing the date and time. */
function ManualBooking({ p, step }: { p: ProcessCardProps; step: StepView }) {
  return (
    <form action={bookStepAction.bind(null, p.roleId, step.id)} className="mt-2 space-y-3 rounded-lg border border-line p-3">
      <BookingFields roles={p.roles} today={p.today} step={step} people={p.people ?? []} company={p.company?.name ?? null} />
      <SubmitButton title="Turn this round into an interview with a date" icon={<CalendarPlus />} pending="Booking…">
        Book as an interview
      </SubmitButton>
      <p className="text-xs text-muted">Adds it to Interviews and your Home calendar, with its own interview page.</p>
    </form>
  );
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="font-bold text-muted">{label}</dt>
      <dd className="text-ink">{children}</dd>
    </>
  );
}

function StepPanel({
  p,
  step,
  index,
  count,
  linkable,
}: {
  p: ProcessCardProps;
  step: StepView;
  index: number;
  count: number;
  linkable: { id: string; label: string }[];
}) {
  const kind = step.kind;
  const iv = step.interview;
  const page = iv ? `/jobs/${p.roleId}/interview/${iv.id}` : null;
  const prep = iv ? p.prep.get(iv.id) : undefined;
  const tagged = kind ? (p.questionCounts.get(kind.key) ?? 0) : 0;
  const info = p.roundInfo?.get(step.id);
  const tools = p.tools?.get(step.id);
  const formats = roundFormatsLabel(step.formats);
  return (
    <div className="relative space-y-3">
      {tools ? <div className="absolute top-0 right-0 z-10">{tools}</div> : null}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <div>
          <div className={`flex flex-wrap items-center gap-3 ${tools ? "pr-24 lg:pr-0" : ""}`}>
            <span className="grid size-10 place-items-center rounded-lg bg-surface-2 text-accent-text">
              <RoundKindIcon icon={kind?.icon} className="size-5" />
            </span>
            <div className="min-w-0">
              <div className="text-xs font-bold tracking-wider text-muted uppercase">
                Round {step.number}
                {kind ? ` · ${kind.label}` : ""}
              </div>
              <h3 className={`text-xl font-bold ${step.state === "skipped" ? "text-muted line-through" : "text-ink"}`}>{step.name}</h3>
            </div>
            {step.state === "paused" && !p.jobHold ? null : (
              <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${STATE_CHIP[step.state]}`}>{STEP_STATE_LABELS[step.state]}</span>
            )}
            {step.state === "done" || step.state === "skipped" || p.jobHold ? null : (
              <RoundPauseToggle roleId={p.roleId} step={{ id: step.id, name: step.name, paused: step.state === "paused", pausedAt: step.pausedAt, date: iv?.date ?? null }} today={p.today} />
            )}
            {step.isFinal ? <span className="rounded-full bg-product-soft px-2.5 py-0.5 text-xs font-bold text-product">Final round</span> : null}
          </div>
          <dl className="mt-3 grid grid-cols-[80px_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
            <Detail label="Who">
              {iv?.people.length ? (
                iv.people.map((x) => (x.role ? `${x.name} (${x.role})` : x.name)).join(", ")
              ) : step.whoList.length ? (
                <WhoList entries={step.whoList} companyId={p.company?.id ?? null} />
              ) : (
                <span className="text-muted">Not known yet: add it under Edit this round</span>
              )}
            </Detail>
            <Detail label="When">
              {iv ? `${formatDate(iv.date)}${iv.time ? ` at ${formatTime(iv.time)}` : ""}` : <span className="text-muted">{whenLabel(step)}</span>}
            </Detail>
            {formats || step.minutes ? (
              <Detail label="Format">{[formats, step.minutes ? `${step.minutes} min` : null].filter(Boolean).join(" · ")}</Detail>
            ) : null}
            <Detail label="Added by">
              {step.source === "claude" ? (
                <span>
                  The AI, with your OK
                  {step.sourceQuote ? (
                    <span className="mt-1 block text-[13px] text-muted">
                      “{step.sourceQuote}” <span className="not-italic">({step.sourceLabel ?? "source"})</span>
                    </span>
                  ) : (
                    <span className="mt-1 block text-[13px] text-muted">{step.sourceLabel ?? "No source"}</span>
                  )}
                </span>
              ) : step.source === "interview" ? (
                "Made for an interview you added"
              ) : (
                "You"
              )}
            </Detail>
          </dl>
        </div>
        <div className="text-sm">
          {kind ? (
            <>
              <div className="text-xs font-bold tracking-wider text-accent-text uppercase">{info?.tests ? "What this round tests" : "What it usually tests"}</div>
              <p className="mt-1 text-ink">{info?.tests ?? kind.tests}</p>
              <div className="mt-3 text-xs font-bold tracking-wider text-accent-text uppercase">Questions to expect</div>
              {info?.questions ? (
                <p className="mt-1 text-ink">
                  {info.questions} {info.questions === 1 ? "question" : "questions"} from this round&apos;s documents, listed below.
                </p>
              ) : null}
              <p className="mt-1">
                {tagged ? (
                  <Link href={`/questions?round=${encodeURIComponent(kind.label)}`} className="font-semibold text-accent-text underline">
                    {tagged} {tagged === 1 ? "question" : "questions"} in your bank tagged Asked in: {kind.label}
                  </Link>
                ) : (
                  <span className="text-muted">No bank questions tagged Asked in: {kind.label} yet.</span>
                )}
              </p>
            </>
          ) : (
            <p className="text-muted">Pick a kind under Edit this round to see what it usually tests and which questions to expect.</p>
          )}
          {step.notes ? (
            <>
              <div className="mt-3 text-xs font-bold tracking-wider text-accent-text uppercase">Notes</div>
              <p className="mt-1 whitespace-pre-wrap text-ink">{step.notes}</p>
            </>
          ) : null}
          {step.state === "skipped" && step.skipReason ? <p className="mt-3 text-muted">Skipped: {step.skipReason}</p> : null}
        </div>
        <div className="text-sm">
          {tools ? <div className="float-right hidden h-9 w-24 lg:block" aria-hidden /> : null}
          {step.state === "done" && page && iv ? (
            <div className="flex flex-col gap-2.5">
              <div className="text-xs font-bold tracking-wider text-accent-text uppercase">This round</div>
              <Link href={`${page}?tab=after`} className={linkClass}>
                <CalendarDays aria-hidden />
                Open the interview page
              </Link>
              <Link href={`/jobs/${p.roleId}?open=transcript-${iv.id}#round-${iv.id}`} className={linkClass}>
                <FileText aria-hidden />
                Transcript and questions
              </Link>
              <Link href={`${page}?tab=after#debrief`} className={linkClass}>
                <NotebookPen aria-hidden />
                {iv.debriefed ? "Debrief and thank-you notes" : "Write your debrief"}
              </Link>
            </div>
          ) : null}
          {step.state === "done" && !iv ? (
            <div className="space-y-2">
              <div className="text-xs font-bold tracking-wider text-accent-text uppercase">Done</div>
              <p className="text-muted">You marked it done. Who, notes and format can still go under Edit this round if you want them.</p>
            </div>
          ) : null}
          {step.state === "scheduled" && page && iv ? (
            <div className="flex flex-col gap-2.5">
              {prep ? (
                <>
                  <div className="text-xs font-bold tracking-wider text-accent-text uppercase">
                    Prep {prep.done} of {prep.total}
                  </div>
                  <div className="h-1.5 rounded-full bg-line-2" aria-hidden>
                    <div className="h-1.5 rounded-full bg-accent" style={{ width: `${prep.total ? Math.round((prep.done / prep.total) * 100) : 0}%` }} />
                  </div>
                </>
              ) : (
                <div className="text-xs font-bold tracking-wider text-accent-text uppercase">Booked</div>
              )}
              <Link href={page} className="inline-flex min-h-11 items-center gap-2 self-start rounded-md bg-accent px-4 text-sm font-bold text-on-accent hover:brightness-110 [&_svg]:size-4">
                <CalendarDays aria-hidden />
                Open the interview page
              </Link>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <Link href={p.sheets.get(iv.id) ?? `/jobs/${p.roleId}/sheet/${iv.id}`} className={linkClass}>
                  <ClipboardList aria-hidden />
                  {p.sheets.has(iv.id) ? "Cheat sheet" : "Build a cheat sheet"}
                </Link>
                {p.sheets.has(iv.id) ? null : (
                  <Link
                    href={`/jobs/${p.roleId}?tab=artifacts&attach=1&tie=${encodeURIComponent(`round:${iv.id}`)}#cheat-sheets`}
                    title="Attach a cheat sheet you already have to this interview instead of building one"
                    className={linkClass}
                  >
                    <Paperclip aria-hidden />
                    Add one you have
                  </Link>
                )}
              </div>
              <Link href={`/jobs/${p.roleId}?open=round-${iv.id}#round-${iv.id}`} className={linkClass}>
                <Pencil aria-hidden />
                Edit or reschedule
              </Link>
            </div>
          ) : null}
          {step.state === "to-schedule" ? (
            <div className="space-y-2">
              <div className="text-xs font-bold tracking-wider text-accent-text uppercase">Next</div>
              <p className="text-muted">Not booked yet. Book it when you have a date; who and notes can wait.</p>
              <details className="group" open={p.openBooking && p.open === step.id ? true : undefined}>
                <summary className="inline-flex min-h-10 cursor-pointer list-none items-center gap-2 rounded-md bg-accent px-4 text-sm font-bold text-on-accent hover:brightness-110 group-open:hidden [&::-webkit-details-marker]:hidden [&_svg]:size-4">
                  <CalendarPlus aria-hidden />
                  Book it
                </summary>
                {p.calendar ? (
                  <div className="mt-1">
                    <CalendarPick
                      data={p.calendar}
                      roles={p.roles}
                      people={(p.people ?? []).map((x) => ({ name: x.name, role: x.role, title: x.title }))}
                      company={p.company?.name ?? null}
                      book={bookStepFromInviteAction.bind(null, p.roleId, step.id)}
                      refresh={refreshInvitesAction.bind(null, p.roleId, step.id)}
                    />
                  </div>
                ) : null}
                {p.calendar?.read && p.calendar.invites.length ? (
                  <details className="mt-2">
                    <summary className="inline-flex cursor-pointer items-center gap-1.5 text-sm font-bold text-accent-text">
                      <CalendarPlus className="size-4" aria-hidden />
                      Or type the date and time
                    </summary>
                    <ManualBooking p={p} step={step} />
                  </details>
                ) : (
                  <ManualBooking p={p} step={step} />
                )}
              </details>
              {linkable.length ? (
                <details>
                  <summary className="inline-flex cursor-pointer items-center gap-1.5 text-sm font-bold text-accent-text">
                    <Link2 className="size-4" aria-hidden />
                    Link an interview you already added
                  </summary>
                  <form action={linkStepAction.bind(null, p.roleId, step.id)} className="mt-2 flex flex-wrap items-end gap-2">
                    <select name="roundId" aria-label="Interview to link" className={`${selectClass} min-w-0 flex-1`}>
                      {linkable.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.label}
                        </option>
                      ))}
                    </select>
                    <SubmitButton title="Link this round to the interview you picked" icon={<Link2 />} variant="secondary" pending="Linking…">
                      Link
                    </SubmitButton>
                  </form>
                </details>
              ) : null}
            </div>
          ) : null}
          {step.state === "paused" && step.heldByJob && p.jobHold ? (
            <div className="space-y-2.5">
              <div className="text-xs font-bold tracking-wider text-product uppercase">Job paused</div>
              <p className="text-muted">The whole job {pausedSince(p.jobHold.since, p.today)}. This round keeps its date and prep, and counts again once you resume the job.</p>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <JobPauseToggle roleId={p.roleId} job="This job" hold={p.jobHold} today={p.today} />
                {page ? (
                  <Link href={page} className={linkClass}>
                    <CalendarDays aria-hidden />
                    Open the interview page
                  </Link>
                ) : null}
              </div>
            </div>
          ) : null}
          {step.state === "paused" && !step.heldByJob ? (
            <form action={resumeStepAction.bind(null, p.roleId, step.id)} className="space-y-2.5">
              <div className="text-xs font-bold tracking-wider text-product uppercase">Paused</div>
              <p className="text-muted">
                {iv ? "On hold. It keeps its date and prep, but does not count as coming up until you resume it." : "On hold. Resume it when the process moves again, then book it."}
              </p>
              {iv && iv.date < p.today ? (
                <p className="text-ink">
                  Its date has passed, so resuming it now would count it as done. If it did not happen,{" "}
                  <Link href={`/jobs/${p.roleId}?open=round-${iv.id}#round-${iv.id}`} title="Change this interview's date" className="font-bold text-accent-text underline">
                    set the new date first
                  </Link>
                  .
                </p>
              ) : null}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <SubmitButton title="Take this round off hold" icon={<Play />} pending="Saving…">
                  Resume
                </SubmitButton>
                {page ? (
                  <Link href={page} className={linkClass}>
                    <CalendarDays aria-hidden />
                    Open the interview page
                  </Link>
                ) : null}
              </div>
            </form>
          ) : null}
          {step.state === "skipped" ? (
            <form action={restoreStepAction.bind(null, p.roleId, step.id)} className="space-y-2">
              <div className="text-xs font-bold tracking-wider text-accent-text uppercase">Skipped</div>
              <p className="text-muted">It stays in the process so you can see the whole path, and it does not count toward Rounds.</p>
              <SubmitButton title="Undo skipping this round" icon={<RotateCcw />} variant="secondary" pending="Saving…">
                Put it back
              </SubmitButton>
            </form>
          ) : null}
        </div>
      </div>

      {p.extras?.get(step.id) ?? null}

      <RoundArtifacts roleId={p.roleId} step={step} items={p.artifacts?.get(step.id) ?? []} hasSheet={iv ? p.ownSheets.has(iv.id) : false} />

      <div className="flex flex-wrap items-start gap-x-5 gap-y-2 border-t border-line pt-3">
        <details className="w-full [&:not([open])]:w-auto">
          <summary className="inline-flex cursor-pointer items-center gap-1.5 text-sm font-bold text-accent-text">
            <Pencil className="size-3.5" aria-hidden />
            Edit this round
          </summary>
          <form action={updateStepAction.bind(null, p.roleId, step.id)} className="mt-3 space-y-4">
            <KindSelect initialKind={kind?.key ?? null} initialName={step.name} />
            <StepDetailFields step={step} p={p} />
            <SubmitButton title="Save this round" icon={<Save />} variant="secondary" pending="Saving…">
              Save round
            </SubmitButton>
          </form>
        </details>
        {index > 0 ? (
          <form action={moveStepAction.bind(null, p.roleId, step.id, -1)}>
            <button title="Move this round one place earlier" type="submit" className={linkClass}>
              <ArrowLeft aria-hidden />
              Move earlier
            </button>
          </form>
        ) : null}
        {index < count - 1 ? (
          <form action={moveStepAction.bind(null, p.roleId, step.id, 1)}>
            <button title="Move this round one place later" type="submit" className={linkClass}>
              <ArrowRight aria-hidden />
              Move later
            </button>
          </form>
        ) : null}
        {step.state === "to-schedule" || step.state === "scheduled" || step.state === "paused" ? (
          <form action={doneStepAction.bind(null, p.roleId, step.id)}>
            <button title="Mark this round as done" type="submit" className={linkClass}>
              <CheckCircle2 aria-hidden />
              Mark as done
            </button>
          </form>
        ) : null}
        {step.markedDone ? (
          <form action={restoreStepAction.bind(null, p.roleId, step.id)}>
            <button title="Mark this round as not done" type="submit" className={linkClass}>
              <RotateCcw aria-hidden />
              Not done after all
            </button>
          </form>
        ) : null}
        {step.state !== "skipped" && step.state !== "done" ? (
          <details className="w-full [&:not([open])]:w-auto">
            <summary className="inline-flex cursor-pointer items-center gap-1.5 text-sm font-bold text-accent-text">
              <SkipForward className="size-3.5" aria-hidden />
              Mark as skipped
            </summary>
            <form action={skipStepAction.bind(null, p.roleId, step.id)} className="mt-3 flex flex-wrap items-end gap-2">
              <Field label="Why" hint="optional">
                <input name="reason" maxLength={300} className={inputClass} placeholder="Folded into the demo round" />
              </Field>
              <SubmitButton title="Skip this round; it stays in the list, crossed out" icon={<SkipForward />} variant="secondary" pending="Saving…">
                Skip this round
              </SubmitButton>
            </form>
          </details>
        ) : null}
        <details className="w-full [&:not([open])]:w-auto">
          <summary title="Remove this round from the hiring process, after a check" className="inline-flex cursor-pointer items-center gap-1.5 text-sm font-bold text-danger">
            <Trash2 className="size-3.5" aria-hidden />
            Remove
          </summary>
          <form action={deleteStepAction.bind(null, p.roleId, step.id)} className="mt-3 space-y-2 text-sm">
            {iv ? (
              <label className="flex items-center gap-2 text-ink">
                <input type="checkbox" name="alsoInterview" className="size-4" />
                Also delete its interview, with its debrief and thank-you notes
              </label>
            ) : null}
            <p className="text-muted">
              {iv ? "Leave the box clear to keep the interview: it comes back as a round of its own." : "Removes it from this job's process."}
            </p>
            <Button title="Remove this round from the hiring process" type="submit" variant="danger" icon={<Trash2 />}>
              Remove this round
            </Button>
          </form>
        </details>
      </div>
    </div>
  );
}

/**
 * The round's artifacts: its interview's cheat sheet, sheets attached to the
 * round itself, and transcripts or notes from its interview. Attaching opens
 * the job's Artifacts card with this round already picked.
 */
function RoundArtifacts({ roleId, step, items, hasSheet }: { roleId: string; step: StepView; items: readonly StepArtifact[]; hasSheet: boolean }) {
  const attach = `/jobs/${roleId}?attach=1&tie=${encodeURIComponent(`step:${step.id}`)}#cheat-sheets`;
  return (
    <div className="border-t border-line pt-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <div className="inline-flex items-center gap-1.5 text-xs font-bold tracking-wider text-accent-text uppercase">
          <Paperclip className="size-3.5" aria-hidden />
          Artifacts{items.length ? ` (${items.length})` : ""}
        </div>
        <Link href={attach} className={linkClass}>
          <Paperclip aria-hidden />
          Attach a cheat sheet to this round
        </Link>
        {step.interview && !hasSheet ? (
          <Link href={`/jobs/${roleId}/sheet/${step.interview.id}`} className={linkClass}>
            <ClipboardList aria-hidden />
            Build its interview&apos;s sheet
          </Link>
        ) : null}
      </div>
      {items.length ? (
        <ul className="mt-2 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {items.map((a) => (
            <li key={a.key}>
              <Link href={a.href} className="flex items-start gap-2.5 rounded-lg border border-line px-3 py-2 text-sm hover:border-accent/60 hover:bg-accent/10">
                <span className="mt-0.5 text-accent-text [&_svg]:size-4" aria-hidden>
                  {a.kind === "sheet" ? <ClipboardList /> : a.kind === "file" ? <Paperclip /> : a.kind === "link" ? <Link2 /> : <FileText />}
                </span>
                <span className="min-w-0">
                  <span className="block truncate font-bold text-ink">{a.title}</span>
                  <span className="block text-xs text-muted">{a.detail}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-sm text-muted">
          Nothing attached yet. A cheat sheet goes here whether you attach it to the round or to its interview, and so does any file or link from Artifacts you align to this round.
        </p>
      )}
    </div>
  );
}

function ProposalReview({ p }: { p: ProcessCardProps }) {
  const proposal = p.proposal;
  if (!proposal) return null;
  const numberOf = new Map(p.steps.map((s) => [s.id, s]));
  return (
    <form action={applyProposalAction.bind(null, p.roleId)} className="mb-5 rounded-xl border border-product/40 bg-product-soft/40 p-4">
      <div className="flex flex-wrap items-start gap-3">
        <Sparkles className="mt-0.5 size-5 text-product" aria-hidden />
        <div className="min-w-0 flex-1">
          <h3 className="font-bold text-ink">The AI&apos;s read of the hiring process</h3>
          <p className="text-sm text-muted">
            Read: {proposal.read.join(", ")}. Nothing changes until you press Add. The AI never removes, reorders or renames your rounds.
          </p>
        </div>
      </div>
      <ul className="mt-3 divide-y divide-line rounded-lg border border-line bg-surface">
        {proposal.steps.map((s, i) => {
          const match = s.matchesStepId ? numberOf.get(s.matchesStepId) : undefined;
          const after = s.afterStepId ? numberOf.get(s.afterStepId) : undefined;
          const kind = roundKind(s.kind);
          return (
            <li key={i} className="grid gap-3 p-3 text-sm md:grid-cols-[minmax(0,1.3fr)_minmax(0,1.4fr)_minmax(0,1fr)]">
              {match ? (
                <>
                  <div>
                    <div className="flex items-center gap-2 font-bold text-ink">
                      <RoundKindIcon icon={match.kind?.icon} className="size-4 text-accent-text" />
                      Round {match.number}: {match.name}
                    </div>
                    <div className="mt-1 inline-block rounded-full bg-people-soft px-2 py-0.5 text-xs font-bold text-people">Already in your process</div>
                  </div>
                  <div className="text-muted">
                    {s.quote ? <span className="text-ink">“{s.quote}”</span> : null} {s.source ? `(${s.source})` : null}
                  </div>
                  <div>
                    {s.detail || s.when || (s.who && !match.who && !match.interview?.people.length) ? (
                      <label className="flex items-start gap-2 text-ink">
                        <input type="checkbox" name={`pick-${i}`} defaultChecked className="mt-0.5 size-4" />
                        <span>
                          Add to its notes: {[s.detail, s.when ? `timing ${s.when}` : "", s.who && !match.who && !match.interview?.people.length ? `with ${s.who}` : ""].filter(Boolean).join("; ")}
                        </span>
                      </label>
                    ) : (
                      <span className="text-muted">Nothing new to add.</span>
                    )}
                  </div>
                </>
              ) : (
                <>
                  <div className="space-y-2">
                    <label className="flex items-center gap-2 font-bold text-ink">
                      <input type="checkbox" name={`pick-${i}`} defaultChecked={s.quoteFound} className="size-4" />
                      Add as a new round
                    </label>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <label className="block">
                        <span className="sr-only">Kind</span>
                        <select name={`kind-${i}`} defaultValue={kind?.key ?? ""} className={`${selectClass} w-full`}>
                          <KindOptions />
                        </select>
                      </label>
                      <label className="block">
                        <span className="sr-only">Name</span>
                        <input name={`name-${i}`} defaultValue={s.name} maxLength={80} className={inputClass} />
                      </label>
                    </div>
                    <label className="block">
                      <span className="text-xs font-bold text-muted">Who</span>
                      <input name={`who-${i}`} defaultValue={s.who} maxLength={200} className={inputClass} />
                    </label>
                  </div>
                  <div>
                    {s.quoteFound ? (
                      <>
                        <p className="text-ink">“{s.quote}”</p>
                        <p className="text-xs text-muted">{s.source}</p>
                      </>
                    ) : (
                      <p className="font-semibold text-product">The AI&apos;s guess: no document says so. Left unticked.</p>
                    )}
                    {s.when ? <p className="mt-1 text-xs text-muted">Timing: {s.when}</p> : null}
                  </div>
                  <div className="text-muted">{after ? `Goes after round ${after.number}: ${after.name}` : "Goes at the start"}</div>
                </>
              )}
            </li>
          );
        })}
      </ul>
      <div className="mt-3 flex flex-wrap gap-2">
        <SubmitButton title="Add the ticked rounds to the hiring process" icon={<Plus />} pending="Adding…">
          Add what is ticked
        </SubmitButton>
        <Button title="Throw away the AI's suggested rounds" type="submit" formAction={discardProposalAction.bind(null, p.roleId)} variant="secondary" icon={<X />}>
          Discard
        </Button>
      </div>
    </form>
  );
}

/**
 * The job's hiring process: a strip of rounds from first screen to offer, the
 * picked round's card under it, and ways to add rounds by hand or from
 * Claude's read of transcripts, debriefs and pasted emails.
 */
export function ProcessCard(p: ProcessCardProps) {
  const steps = p.steps;
  const counts = {
    done: steps.filter((s) => s.state === "done").length,
    total: steps.filter((s) => s.state !== "skipped").length,
  };
  const linkable = steps.flatMap((s) => (s.source === "interview" && s.state === "scheduled" && s.interview ? [{ id: s.interview.id, label: `${s.name}, ${formatDate(s.interview.date)}` }] : []));
  const strip: StripStep[] = steps.map((s, i) => ({
    history: roundHistory(steps, i, p.today) ?? undefined,
    id: s.id,
    number: s.number,
    name: s.name,
    state: s.state,
    stateLabel: STEP_STATE_LABELS[s.state],
    icon: s.kind?.icon ?? null,
    when: s.interview ? formatDate(s.interview.date) : "",
    isFinal: s.isFinal,
    artifacts: p.artifacts?.get(s.id)?.length ?? 0,
    phase: p.phases?.get(s.id) ?? null,
  }));
  const currentId = currentRoundId(steps);
  const initial =
    (p.open && steps.find((s) => s.id === p.open)?.id) ??
    currentId ??
    steps.at(-1)?.id ??
    null;
  const empty = steps.length === 0;

  const body = (
    <>
      {p.proposal ? (
        <div className={FOLD_OPEN_ONLY}>
          <ProposalReview p={p} />
        </div>
      ) : null}

      {empty ? null : (
        <ProcessStrip
          jobPaused={Boolean(p.jobHold)}
          steps={strip}
          initialId={initial}
          currentId={currentId}
          stretch={p.bare}
          trailing={p.bare ? <AddRoundsButton initialOpen={empty} /> : undefined}
          panels={steps.map((s, i) => (
            <StepPanel key={s.id} p={p} step={s} index={i} count={steps.length} linkable={s.state === "to-schedule" ? linkable : []} />
          ))}
        />
      )}

      <AddRoundsPanel initialOpen={empty} className={empty ? "" : "mt-4 border-t border-line pt-4"}>
        {empty ? (
          <p className="mb-2 text-sm text-muted">
            Sketch the steps to the offer as soon as you know them: just the name of each round, in order. Dates, people and booking come later, round by round.
          </p>
        ) : null}
        <QuickAddRounds roleId={p.roleId} steps={steps.map((s) => ({ id: s.id, number: s.number, name: s.name }))} />
        <details className="rounded-lg border border-line px-3 py-2 open:pb-4">
          <summary className="inline-flex cursor-pointer items-center gap-1.5 text-sm font-bold text-accent-text">
            <Plus className="size-4" aria-hidden />
            Add a round with all the details
          </summary>
          <form action={addStepAction.bind(null, p.roleId)} className="mt-3 space-y-4">
            <KindPicker />
            <StepDetailFields p={p} />
            <Field label="Where in the process">
              <select name="placement" defaultValue="end" className={`${selectClass} w-full sm:w-auto`}>
                <option value="end">At the end</option>
                <option value="start">At the start</option>
                {steps.map((s) => (
                  <option key={s.id} value={s.id}>
                    After round {s.number}: {s.name}
                  </option>
                ))}
              </select>
            </Field>
            <details className="rounded-lg border border-line p-3">
              <summary className="inline-flex cursor-pointer items-center gap-1.5 text-sm font-bold text-accent-text">
                <CalendarPlus className="size-4" aria-hidden />I already have a date: book it now
              </summary>
              <div className="mt-3">
                <p className="mb-3 text-xs text-muted">Leave the date empty to add the round without booking it.</p>
                <div className="grid grid-cols-[1fr_1fr_7rem] gap-3">
                  <Field label="Date">
                    <input name="date" type="date" className={inputClass} />
                  </Field>
                  <Field label="Time">
                    <input name="time" type="time" className={inputClass} />
                  </Field>
                  <CallLengthField hint="min" />
                </div>
                <div className="mt-3">
                  <InterviewerRows initial={[]} roles={p.roles} people={(p.people ?? []).map((x) => ({ name: x.name, role: x.role, title: x.title }))} company={p.company?.name ?? null} />
                </div>
              </div>
            </details>
            <SubmitButton title="Add this round to the hiring process" icon={<Plus />} pending="Adding…">
              Add round
            </SubmitButton>
          </form>
        </details>
      </AddRoundsPanel>

      <div className={`mt-4 flex flex-wrap items-start gap-x-6 gap-y-2 border-t border-line pt-3 ${FOLD_OPEN_ONLY}`}>
        <details className="w-full [&:not([open])]:w-auto">
          <summary className="inline-flex cursor-pointer items-center gap-1.5 text-sm font-bold text-accent-text">
            <Sparkles className="size-4" aria-hidden />
            Ask the AI to read the process
          </summary>
          <form action={readProcessAction.bind(null, p.roleId)} className="mt-3 space-y-3">
            <p className="text-sm text-muted">
              The AI reads this job&apos;s transcripts and notes and the next steps in your debriefs, and lists the rounds they mention, each with the words it came from. You pick what to add.
            </p>
            <Field label="Anything else to read" hint="optional: paste a recruiter email or your own notes on the process">
              <textarea name="pasted" rows={4} maxLength={20000} className={inputClass} />
            </Field>
            {p.hasKey ? (
              <SubmitButton
                lastRun={aiLastRun(`hiring-process:${p.roleId}`)}
                title="The AI reads the text you pasted and suggests the rounds (uses your AI service)"
                icon={<Sparkles />}
                pending="The AI is reading…"
              >
                Read the process
              </SubmitButton>
            ) : (
              <p className="text-sm">
                <Link href="/settings" className="font-semibold text-accent-text underline">
                  Connect an AI service in Settings
                </Link>{" "}
                to use this.
              </p>
            )}
          </form>
        </details>
        <span className="inline-flex items-center gap-1.5 text-sm text-muted">
          <ListChecks className="size-4" aria-hidden />
          Interviews you add below get a round here too.
        </span>
        <Link href="/questions" className="inline-flex items-center gap-1.5 text-sm font-bold text-accent-text hover:underline">
          <MessagesSquare className="size-4" aria-hidden />
          Question bank
        </Link>
      </div>
    </>
  );
  if (p.bare) {
    return (
      <div id="rounds" className="scroll-mt-32">
        {empty ? (
          <div className="mb-3 flex justify-end">
            <AddRoundsButton initialOpen={empty} />
          </div>
        ) : null}
        {body}
      </div>
    );
  }
  return (
    <FoldCard
      id="rounds"
      storageKey="job-rounds-v2"
      title="Rounds"
      icon={<Route />}
      summary={empty ? "Plan the steps to the offer" : `${counts.done} of ${counts.total} done · from first call to offer`}
      className="mb-6 scroll-mt-4"
      defaultOpen={empty || p.proposal !== null}
      peek={!empty}
      actions={<AddRoundsButton initialOpen={empty} />}
    >
      {body}
    </FoldCard>
  );
}
