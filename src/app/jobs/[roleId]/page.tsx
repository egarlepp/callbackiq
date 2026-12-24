import type { LoopKey } from "@/lib/services/home-loop";
import { currentRoundId, roundPhase } from "@/lib/jobs/round-phase";
import { JobTabs } from "./job-tabs";
import { ClampBox } from "./clamp-box";
import { LoopCards, RoundChips, type LoopMetric } from "./loop-strip";
import { RoundExtras } from "./round-extras";
import { RoundBody, RoundTools } from "./round-requirements";
import { jobLoop, loopBase } from "@/lib/services/job-loops";
import { PostingActions } from "@/components/posting-actions";
import { PostingView } from "@/components/posting-view";
import { parsePosting } from "@/lib/jobs/posting";
import { organizeNotes } from "@/lib/jobs/notes-markdown";
import { JobFitSections } from "./job-fit-sections";
import { postingNeedsOrganizing } from "@/lib/services/targeting";
import { CallLengthField } from "@/components/call-length-field";
import { JobRegionCell } from "@/components/job-region-cell";
import { JobRegionFields } from "@/components/job-region-fields";
import { RegionChips } from "@/components/region-chips";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Bookmark,
  BookOpen,
  CalendarDays,
  CalendarPlus,
  CalendarSync,
  ClipboardList,
  ExternalLink,
  Eye,
  FilePlus2,
  FileSearch,
  FileText,
  FolderOpen,
  Gift,
  Globe,
  Info,
  Layers,
  LayoutGrid,
  Lightbulb,
  Link2,
  MessagesSquare,
  Newspaper,
  NotebookPen,
  Pencil,
  Route,
  Save,
  Send,
  Target,
  Trash2,
  Unlink,
  Upload,
  Users,
  Video,
} from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import {
  addRoundAction,
  deleteRoundAction,
  updateDetailsAction,
  updateRoundAction,
  updateStatusAction,
} from "../actions";
import { SubmitButton } from "@/components/submit-button";
import { ButtonLink,
  Banner,
  Button,
  Card,
  CellLink,
  Chip,
  Field,
  inputClass,
  PageHeader,
  selectClass,
} from "@/components/ui";
import { cvCheckHref, interviewHref, jobCrumbs, jobFitHref, personHref } from "@/lib/links";
import { markAppliedAction } from "./cv-check/actions";
import {
  InterviewerRows,
  type KnownPerson,
} from "@/components/interviewer-rows";
import { companyPeople } from "@/lib/services/companies";
import { aiLastRun, claudeStatus, requireUnlocked } from "@/lib/app/server";
import type { UnlockedContext } from "@/lib/app/runtime";
import { WORK_ARRANGEMENTS } from "@/lib/db/schema";
import {
  formatDate,
  formatTime,
  gridRange,
  isValidIsoDate,
  localIsoDate,
  parseMonth,
  monthYearShort,
  relativeDay,
  weekdayShort,
} from "@/lib/jobs/calendar";
import {
  ARRANGEMENT_LABELS,
  JOB_FILE_KIND_LABELS,
  ROUND_SUGGESTIONS,
} from "@/lib/jobs/labels";
import {
  getJob,
  interviewerRoleOptions,
  jobTimeline,
  listJobs,
  type JobFileView,
  type JobProject,
  type RoundView,
} from "@/lib/services/jobs";
import { countdown } from "@/lib/jobs/prep";
import {
  nextSortDir,
  parseInterviewSort,
  sortInterviews,
  type InterviewSort,
  type SortDir,
} from "@/lib/jobs/interview-sort";
import { RoundRow } from "./round-row";
import { RoundImports } from "./job-imports";
import { deletePreview } from "@/lib/services/source-delete";
import { AboutTabs } from "./about-tabs";
import { CompanyPanel, companyAbout, type CompanyAbout } from "./company-panel";
import { StatusCard } from "./status-card";
import { CompanyBadge } from "@/components/company-badge";
import { CompanyLookPicker } from "@/components/company-look-picker";
import { companyIconSchema, companyColorSchema } from "@/lib/jobs/company-look";
import { getJobBrief, roundPrep } from "@/lib/services/job-prep";
import { roundPrepPlan } from "@/lib/services/prep-steps";
import {
  invitesForJob,
  roundCalendarInfo,
  type RoundCalendarInfo,
} from "@/lib/services/calendar-sync";
import {
  acknowledgeChangeAction,
  unlinkEventAction,
} from "../calendar/actions";
import { BriefPanel } from "./brief-panel";
import { DebriefPanel } from "./debrief-panel";
import { noteRecipients } from "@/lib/services/thank-you-notes";
import { RoundPanel } from "./round-panel";
import { JobCalendar } from "./job-calendar";
import { roundRecaps } from "@/lib/services/round-prep";
import {
  getLibraryEntryDetails,
  listVerifiedFacts,
} from "@/lib/services/library";
import {
  pathKeeping,
  type BestAnswerParams,
} from "@/components/best-answer-panel";
import {
  sheetIndex,
  getSheetById,
  type SheetIndexRow,
} from "@/lib/services/cheat-sheets";
import { profileLabel } from "@/lib/cheatsheet/role-profile";
import { getJobProfile } from "@/lib/services/role-profiles";
import { companyPack } from "@/lib/services/company-pack";
import { itemFromParams } from "@/lib/jobs/artifact-item";
import { missedNote, pausedSince } from "@/lib/jobs/paused-label";
import { JobPauseToggle } from "@/components/pause-toggle";
import { jobHolds, pausedInterviewIds } from "@/lib/services/paused-rounds";
import { listJobLinks, type JobLinkView } from "@/lib/services/job-links";
import { getCompareSettings, getOffer, interviewsAhead } from "@/lib/services/offers";
import { agreedTerms, daysLeftLabel, deadlineClash } from "@/lib/jobs/offer";
import { getUserProfile } from "@/lib/services/user-profile";
import { keptLines } from "@/lib/services/negotiation";
import { OfferTab } from "./offer-tab";
import { ArtifactsTab, countArtifacts } from "./artifacts-tab";
import { jobLessons } from "@/lib/services/job-lessons";
import { LessonsTab } from "./lessons-tab";
import type { StepArtifact } from "./process/process-card";
import { listLessons } from "@/lib/services/lessons";
import {
  kindEdits,
  roundBoxSettings,
  roundDocumentsForJob,
  roundState,
} from "@/lib/services/round-requirements";
import {
  getProposal,
  jobPeople,
  listProcess,
  processCounts,
  questionsByKind,
} from "@/lib/services/hiring-process";
import type { CalendarPickData } from "./process/calendar-pick";
import { ProcessCard } from "./process/process-card";
import {
  arrangementLook,
  outcomeLook,
  PAUSED_LOOK,
  stageLook,
  JobPaused,
  StatusPill,
} from "@/components/status-pill";
import { listCvOptions } from "@/lib/services/profile-imports";

export const dynamic = "force-dynamic";

const dateFmt = new Intl.DateTimeFormat("en-US", { dateStyle: "medium" });

/** Shows a stored link as its host name; stored links are always http(s), checked when saved. */
function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function ExternalLinkLine({
  href,
  icon,
  label,
}: {
  href: string;
  icon: ReactNode;
  label: string;
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer noopener"
      className="inline-flex items-center gap-1.5 font-bold text-accent-text hover:underline"
    >
      <span className="[&_svg]:size-4">{icon}</span>
      {label}: {hostOf(href)}
      <ExternalLink className="size-3.5" aria-hidden />
    </a>
  );
}

function DetailsCard({
  job,
  about,
  tab,
  fit,
}: {
  job: JobProject;
  about: CompanyAbout | null;
  tab: "job" | "company";
  fit: string | null;
}) {
  const empty =
    !job.workArrangement &&
    !job.regions.length &&
    !job.companyUrl &&
    !job.roleUrl &&
    !job.about &&
    !job.whatsInItForMe &&
    !job.jobDescription?.text;
  const posting = job.jobDescription?.text ?? null;
  return (
    <Card
      id="details"
      title="About this"
      icon={<Info />}
      className="scroll-mt-32"
    >
      <AboutTabs
        initial={tab}
        companyName={job.company}
        company={<CompanyPanel job={job} about={about} />}
        job={
          <>
            <div className="text-sm">
              <JobFitSections
                lead={
                  <>
                    {job.workArrangement ? (
                      <Chip>{ARRANGEMENT_LABELS[job.workArrangement]}</Chip>
                    ) : null}
                    {job.regions.length ? (
                      <span className="inline-flex items-center gap-1.5">
                        <span className="font-bold text-ink">Region:</span>
                        <RegionChips regions={job.regions} />
                      </span>
                    ) : null}
                    {job.companyUrl ? (
                      <ExternalLinkLine
                        href={job.companyUrl}
                        icon={<Globe />}
                        label="Company"
                      />
                    ) : null}
                    {job.roleUrl ? (
                      <ExternalLinkLine
                        href={job.roleUrl}
                        icon={<Link2 />}
                        label="Role"
                      />
                    ) : null}
                  </>
                }
                sections={[
                  {
                    id: "fit-jd",
                    label: "Job description",
                    icon: <FileText />,
                    aside: fit,
                    open: true,
                    actions: (
                      <Link
                        href={jobFitHref(job.id)}
                        title="Open this job on Job Fit: readiness, competencies and questions"
                        className="inline-flex items-center gap-1.5 text-sm font-bold text-accent-text hover:underline"
                      >
                        <Target className="size-4" aria-hidden />
                        Open in Job Fit
                      </Link>
                    ),
                    content: posting ? (
                      <>
                        <div className="mb-3">
                          <PostingActions
                            roleId={job.id}
                            originalName={job.jobDescription?.fileName ?? null}
                            originalHref={
                              job.jobDescription?.fileId
                                ? `/api/jobs/${job.id}/files/${job.jobDescription.fileId}?download=1`
                                : null
                            }
                            needsOrganizing={postingNeedsOrganizing(posting)}
                            returnTo="job"
                          />
                        </div>
                        <PostingView blocks={parsePosting(posting)} />
                      </>
                    ) : (
                      <p className="text-muted">
                        No job description yet. Add it under{" "}
                        <Link
                          href={`/jobs/${job.id}?tab=artifacts#files`}
                          className="font-semibold text-accent-text underline"
                        >
                          Artifacts
                        </Link>{" "}
                        and it shows here laid out the way Job Fit shows it.
                      </p>
                    ),
                  },
                  ...(job.about
                    ? [
                        {
                          id: "fit-summary",
                          label: "Your summary",
                          icon: <NotebookPen />,
                          aside: "The AI can see it",
                          content: (
                            <PostingView
                              blocks={parsePosting(organizeNotes(job.about))}
                            />
                          ),
                        },
                      ]
                    : []),
                  ...(job.whatsInItForMe
                    ? [
                        {
                          id: "fit-wiifm",
                          label: "What's in it for me",
                          icon: <Gift />,
                          aside: "private",
                          content: (
                            <PostingView
                              blocks={parsePosting(
                                organizeNotes(job.whatsInItForMe),
                              )}
                            />
                          ),
                        },
                      ]
                    : []),
                ]}
              />
            </div>
            <details className="mt-4 border-t border-line pt-4" open={empty}>
              <summary className="inline-flex cursor-pointer items-center gap-1.5 text-sm font-bold text-accent-text">
                <Pencil className="size-3.5" aria-hidden />
                {empty ? "Add details" : "Edit details"}
              </summary>
              <form
                action={updateDetailsAction.bind(null, job.id)}
                className="mt-3 space-y-4"
              >
                <div className="grid gap-4 sm:grid-cols-3">
                  <Field label="Work arrangement">
                    <select
                      name="workArrangement"
                      defaultValue={job.workArrangement ?? ""}
                      className={`${selectClass} w-full`}
                    >
                      <option value="">Not sure yet</option>
                      {WORK_ARRANGEMENTS.map((a) => (
                        <option key={a} value={a}>
                          {ARRANGEMENT_LABELS[a]}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Company link">
                    <input
                      name="companyUrl"
                      inputMode="url"
                      maxLength={500}
                      defaultValue={job.companyUrl ?? ""}
                      className={inputClass}
                      placeholder="https://acme.example"
                    />
                  </Field>
                  <Field label="Role link">
                    <input
                      name="roleUrl"
                      inputMode="url"
                      maxLength={500}
                      defaultValue={job.roleUrl ?? ""}
                      className={inputClass}
                      placeholder="https://acme.example/careers/123"
                    />
                  </Field>
                </div>
                <JobRegionFields regions={job.regions} />
                <div className="grid gap-4 md:grid-cols-2">
                  <Field
                    label="Your summary of the job"
                    hint="The AI can see it"
                  >
                    <textarea
                      name="about"
                      rows={5}
                      maxLength={4000}
                      defaultValue={job.about ?? ""}
                      className={inputClass}
                    />
                  </Field>
                  <Field
                    label="What's in it for me"
                    hint="private; never sent to the AI"
                  >
                    <textarea
                      name="whatsInItForMe"
                      rows={5}
                      maxLength={4000}
                      defaultValue={job.whatsInItForMe ?? ""}
                      className={inputClass}
                    />
                  </Field>
                </div>
                {job.companyId ? (
                  <div className="rounded-lg border border-line p-4">
                    <div className="mb-2 text-sm font-bold text-ink">
                      Company icon and color
                    </div>
                    <CompanyLookPicker
                      company={job.company ?? undefined}
                      initial={{
                        icon:
                          companyIconSchema.safeParse(job.companyIcon).data ??
                          null,
                        color:
                          companyColorSchema.safeParse(job.companyColor).data ??
                          null,
                      }}
                      names={{
                        icon: "companyIcon",
                        color: "companyColor",
                        touched: "companyLookSet",
                      }}
                    />
                    <p className="mt-2 text-xs text-muted">
                      Applies to every job at {job.company}.
                    </p>
                  </div>
                ) : null}
                <SubmitButton
                  title="Save the job's details"
                  icon={<Save />}
                  variant="secondary"
                  pending="Saving…"
                >
                  Save details
                </SubmitButton>
              </form>
            </details>
          </>
        }
      />
    </Card>
  );
}

function RoundFields({
  round,
  today,
  date,
  roles,
  people,
  company = null,
}: {
  round?: RoundView;
  today: string;
  date?: string;
  roles: readonly string[];
  people: readonly KnownPerson[];
  company?: string | null;
}) {
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-[1fr_1fr_auto_9rem]">
        <Field label="Interview">
          <input
            name="roundName"
            list="round-names"
            required
            maxLength={80}
            defaultValue={round?.name ?? "Hiring manager"}
            className={inputClass}
          />
        </Field>
        <Field label="Date">
          <input
            name="date"
            type="date"
            required
            defaultValue={round?.date ?? date ?? today}
            className={inputClass}
          />
        </Field>
        <Field label="Time">
          <input
            name="time"
            type="time"
            defaultValue={round?.time ?? ""}
            className={inputClass}
          />
        </Field>
        <CallLengthField defaultValue={round?.durationMinutes} />
      </div>
      <InterviewerRows
        initial={round?.people ?? []}
        roles={roles}
        people={people}
        company={company}
      />
      <Field label="Notes" hint="optional">
        <input
          name="notes"
          maxLength={4000}
          defaultValue={round?.notes ?? ""}
          className={inputClass}
        />
      </Field>
    </div>
  );
}

function PeopleList({ people }: { people: RoundView["people"] }) {
  if (!people.length) return <span className="text-muted">Not added</span>;
  return (
    <ul className="space-y-1">
      {people.map((p) => (
        <li key={p.name}>
          {p.companyId ? (
            <CellLink href={personHref(p.companyId, p.id)}>{p.name}</CellLink>
          ) : (
            <span className="font-semibold text-ink">{p.name}</span>
          )}
          {p.role ? <span className="text-muted"> · {p.role}</span> : null}
        </li>
      ))}
    </ul>
  );
}

/** Invites for Book it on this job's rounds; only what is already read, never a fetch. */
async function jobCalendar(
  ctx: UnlockedContext,
  roleId: string,
): Promise<CalendarPickData> {
  const c = await invitesForJob(ctx, roleId);
  return {
    connected: c.connected,
    read: c.fetchedAt !== null,
    failing: c.failing,
    invites: c.invites,
  };
}

function CalendarLine({
  roleId,
  roundId,
  info,
}: {
  roleId: string;
  roundId: string;
  info: RoundCalendarInfo | undefined;
}) {
  if (!info) return null;
  const flagged = info.note || info.state !== "ok";
  return (
    <div
      className={`mt-2 rounded-md text-sm ${flagged ? (info.state === "ok" ? "border border-accent/40 bg-surface-2 p-3" : "border border-danger/40 bg-danger-soft p-3") : ""}`}
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <span className="inline-flex items-center gap-1.5 text-muted">
          <CalendarSync className="size-3.5" aria-hidden />
          From your calendar
          {info.state === "cancelled"
            ? ": cancelled"
            : info.state === "missing"
              ? ": no longer in it"
              : ""}
        </span>
        {info.meetingUrl && info.state === "ok" ? (
          <a
            href={info.meetingUrl}
            target="_blank"
            rel="noreferrer noopener"
            className="inline-flex items-center gap-1.5 font-bold text-accent-text"
          >
            <Video className="size-3.5" aria-hidden />
            Join meeting
          </a>
        ) : null}
      </div>
      {info.note ? (
        <p className="mt-1.5 font-semibold text-ink">{info.note}</p>
      ) : null}
      {flagged ? (
        <div className="mt-2 flex flex-wrap gap-2">
          {info.note ? (
            <form action={acknowledgeChangeAction.bind(null, roleId, roundId)}>
              <SubmitButton
                title="Accept the change from the calendar invite"
                variant="secondary"
                icon={<Eye />}
                pending="Saving…"
              >
                Got it
              </SubmitButton>
            </form>
          ) : null}
          {info.state !== "ok" ? (
            <form action={unlinkEventAction.bind(null, roleId, roundId)}>
              <SubmitButton
                title="Stop updating this interview from its calendar invite"
                variant="ghost"
                icon={<Unlink />}
                pending="Saving…"
              >
                Stop following the invite
              </SubmitButton>
            </form>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function PrepLink({
  href,
  icon,
  title,
  detail,
}: {
  href: string;
  icon: ReactNode;
  title: string;
  detail: string;
}) {
  return (
    <Link
      href={href}
      className="flex items-start gap-3 rounded-lg px-2 py-2.5 hover:bg-surface-2"
    >
      <span className="mt-0.5 text-accent-text [&_svg]:size-4">{icon}</span>
      <span className="min-w-0">
        <span className="block font-bold text-ink">{title}</span>
        <span className="block text-[13px] text-muted">{detail}</span>
      </span>
    </Link>
  );
}

/** A column header that sorts the Interviews table; clicking the current column flips the order. */
function SortHeader({
  base,
  col,
  label,
  current,
  className = "",
}: {
  base: string;
  col: InterviewSort;
  label: string;
  current: { sort: InterviewSort; dir: SortDir };
  className?: string;
}) {
  const active = current.sort === col;
  const dir: SortDir = nextSortDir(col, current);
  return (
    <th
      className={`py-2.5 font-bold ${className}`}
      aria-sort={
        active ? (current.dir === "asc" ? "ascending" : "descending") : "none"
      }
    >
      <Link
        href={`${base}?isort=${col}&idir=${dir}#interviews`}
        scroll={false}
        className={`inline-flex items-center gap-1 hover:text-ink ${active ? "text-ink" : ""}`}
      >
        {label}
        {active ? (
          current.dir === "asc" ? (
            <ArrowUp className="size-3" aria-hidden />
          ) : (
            <ArrowDown className="size-3" aria-hidden />
          )
        ) : (
          <ArrowUpDown className="size-3 opacity-40" aria-hidden />
        )}
      </Link>
    </th>
  );
}

export default async function JobPage({
  params,
  searchParams,
}: {
  params: Promise<{ roleId: string }>;
  searchParams: Promise<
    {
      error?: string;
      saved?: string;
      organized?: string;
      /** Opens About this on a tab: "company". */
      about?: string;
      added?: string;
      created?: string;
      drafted?: string;
      remaining?: string;
      failed?: string;
      prepAdded?: string;
      fromCalendar?: string;
      date?: string;
      cal?: string;
      open?: string;
      synopsis?: string;
      ok?: string;
      isort?: string;
      idir?: string;
      attach?: string;
      /** Opens a round's structure drawer: the round's step id. */
      req?: string;
      /** The section of that drawer to unfold. */
      sec?: string;
      step?: string;
      pick?: string;
      docs?: string;
      /** The item to open on Artifacts, such as "file-<id>" or "link-<id>". */
      item?: string;
      /** Preselects the attach form's "Tie it to", such as "step:<id>". */
      tie?: string;
      /** The round Prep by round opens: an interview id, or a hiring step id for a round not booked yet. */
      prep?: string;
      prepEdit?: string;
      /** The tab to open: overview, prep, offer, interviews, artifacts, lessons or about. */
      tab?: string;
      /** What to change on the Offer tab: its terms or a new update, an ask (its id, or "new" with a term), or the note asking for time. */
      edit?: string;
      ask?: string;
      term?: string;
      more?: string;
    } & BestAnswerParams
  >;
}) {
  const { roleId } = await params;
  const sp = await searchParams;
  const ctx = await requireUnlocked();
  const job = getJob(ctx.database.db, roleId);
  if (!job) notFound();
  const today = localIsoDate(new Date());
  // Interviews on hold are listed, but are neither coming up nor waiting for a debrief.
  const pausedIds = pausedInterviewIds(ctx.database.db);
  const hold = jobHolds(ctx.database.db).get(job.id) ?? null;
  const jobPaused = hold !== null && hold.round === null;
  const upcoming = job.rounds.filter((r) => r.date >= today && !pausedIds.has(r.id));
  const cvs = listCvOptions(ctx.database.db);
  const brief = getJobBrief(ctx.database.db, job.id, today);
  const lessons = listLessons(ctx.database.db);
  const about = job.companyId
    ? companyAbout(ctx.database.db, job.companyId, job.id, today)
    : null;
  const nextRound = upcoming[0];
  const now = new Date();
  const nextSteps = nextRound
    ? roundPrep(ctx.database.db, nextRound.id, today, now)
    : [];
  const hasKey = (await claudeStatus()).ready;
  const past = job.rounds.filter((r) => r.date <= today && !pausedIds.has(r.id));
  const fromCalendar = roundCalendarInfo(
    ctx.database.db,
    job.rounds.map((r) => r.id),
  );
  const importPreviews = new Map(
    job.sources.map((s) => [s.id, deletePreview(ctx.database.db, s.id)]),
  );
  const prefillDate = sp.date && isValidIsoDate(sp.date) ? sp.date : undefined;
  // The loop for this job (null once it is closed), read the same way as Home's rings and cross-job loop.
  const loop = jobLoop(
    ctx.database.db,
    listJobs(ctx.database.db, today),
    job.id,
    loopBase(ctx.database.db, null, now),
    today,
    now,
  );

  const roles = interviewerRoleOptions(ctx.database.db);
  // The company's people, offered by name when adding interviewers.
  const people: KnownPerson[] = job.companyId
    ? companyPeople(ctx.database.db, job.companyId).map((p) => ({
        name: p.name,
        role: p.interviewRole,
        title: p.title,
      }))
    : [];
  const recaps = roundRecaps(
    ctx.database.db,
    job.rounds.map((r) => r.id),
  );
  const bestDetails = getLibraryEntryDetails(
    ctx.database.db,
    [...recaps.values()].flatMap((rc) =>
      rc.questions.flatMap((q) => (q.best ? [q.best.id] : [])),
    ),
  );
  const bestVerifiedFacts =
    sp.bestEdit && bestDetails.has(sp.bestEdit)
      ? listVerifiedFacts(ctx.database.db)
      : [];
  const bestParams: BestAnswerParams = {
    bestOpen: sp.bestOpen,
    bestEdit: sp.bestEdit,
    bestDone: sp.bestDone,
    bestError: sp.bestError,
  };
  // Best answer actions return to the round's open transcript panel, keeping the page's own view settings.
  const bestHere = (roundId: string) =>
    pathKeeping(
      `/jobs/${job.id}`,
      sp,
      ["about", "cal", "isort", "idir", "prep"],
      { open: `transcript-${roundId}` },
    );
  const sheetRows = sheetIndex(ctx.database.db, { roleId: job.id });
  const jobProfile = getJobProfile(ctx.database.db, job.id);
  const sheetStructure = jobProfile?.active ? profileLabel(jobProfile) : null;
  // Where each interview's sheet opens: its own, or the one attached to its round.
  const sheets = new Map(
    sheetRows.flatMap((r) => {
      const href = r.sheet ? r.href : r.roundSheet?.href;
      return r.roundId && href ? [[r.roundId, href] as const] : [];
    }),
  );
  const ownSheets = new Set(
    sheetRows.flatMap((r) => (r.roundId && r.sheet ? [r.roundId] : [])),
  );
  const calMonth = parseMonth(sp.cal, today);
  const calRange = gridRange(calMonth);
  const timeline = jobTimeline(
    ctx.database.db,
    job.id,
    calRange.from,
    calRange.to,
  );
  const sorting = parseInterviewSort(sp.isort, sp.idir);
  const sortedRounds = sortInterviews(
    job.rounds.map((r) => ({ ...r, debriefed: r.debrief !== null })),
    sorting.sort,
    sorting.dir,
    today,
  );
  const prepDone = nextSteps.filter((x) => x.done).length;
  const process = listProcess(ctx.database.db, job.id, today);
  const lessonView = jobLessons(ctx.database.db, process);
  const stepPeople = jobPeople(ctx.database.db, job.id);
  const pc = processCounts(process);
  const prepByRound = new Map(
    process.flatMap((s) => {
      if (s.state !== "scheduled" || !s.interview) return [];
      const items =
        s.interview.id === nextRound?.id
          ? nextSteps
          : roundPrep(ctx.database.db, s.interview.id, today, now);
      return [
        [
          s.interview.id,
          { done: items.filter((x) => x.done).length, total: items.length },
        ] as const,
      ];
    }),
  );
  const debriefed = past.filter((r) => r.debrief).length;
  const jobLinks = listJobLinks(ctx.database.db, job.id);
  const stepArtifacts = artifactsByStep(
    process,
    sheetRows,
    job.sources,
    job.files,
    jobLinks,
    job.id,
  );

  // The round the chips mark as "now" never follows what is open below; it is where the job is.
  const currentStepId = currentRoundId(process);
  const currentStep = process.find((s) => s.id === currentStepId) ?? null;
  const openStepId =
    sp.step ??
    (sp.prep
      ? process.find((s) => s.interview?.id === sp.prep || s.id === sp.prep)?.id
      : undefined) ??
    currentStepId ??
    undefined;
  const initialTab = pickTab(sp);
  const offer = getOffer(ctx.database.db, job.id);
  const offerBy = offer && job.outcome === null && job.stage !== "closed" ? agreedTerms(offer, offer.asks).answerBy : null;
  const offerClash =
    offerBy && offer ? deadlineClash([{ roleId: job.id, company: job.company ?? job.title, answerBy: offerBy }], interviewsAhead(ctx.database.db, today), today) : null;
  const phases = new Map(
    process.map(
      (s) =>
        [s.id, roundPhase(s.state, s.interview?.date ?? null, today)] as const,
    ),
  );
  const focusRound = loop?.focus.round ?? null;
  const roundKindEdits = kindEdits(ctx.database.db);
  const roundDocs = roundDocumentsForJob(ctx.database.db, job.id);
  const roundKindPins = roundBoxSettings(ctx.database.db);
  const roundStates = new Map(
    process.map(
      (s) =>
        [
          s.id,
          roundState(s.kind, s.requirements, roundKindEdits, roundKindPins),
        ] as const,
    ),
  );
  const roundPast = (s: (typeof process)[number]) =>
    s.state === "done" ||
    Boolean(s.state !== "paused" && s.interview && s.interview.date < today);
  const roundProps = (s: (typeof process)[number]) => ({
    roleId: job.id,
    stepId: s.id,
    kind: s.kind,
    state: roundStates.get(s.id) ?? roundState(s.kind, s.requirements, roundKindEdits, roundKindPins),
    documents: roundDocs.get(s.id) ?? [],
    hasKey,
    hasRoundNotes: Boolean(s.notes?.trim()),
    lastRun: aiLastRun(`round-adapt:${s.id}`),
    past: roundPast(s),
    number: s.number,
    name: s.name,
  });
  const roundTools = new Map(
    process
      .filter((s) => s.state !== "skipped")
      .map(
        (s) =>
          [
            s.id,
            <RoundTools
              key={s.id}
              {...roundProps(s)}
              open={sp.req === s.id}
              section={sp.req === s.id ? sp.sec : undefined}
            />,
          ] as const,
      ),
  );
  const roundInfo = new Map(
    process.map((s) => {
      const st = roundStates.get(s.id);
      return [
        s.id,
        { tests: st?.tests ?? null, questions: st?.questions.length ?? 0 },
      ] as const;
    }),
  );
  const roundExtras = new Map(
    process.map((s) => {
      const round = s.interview
        ? (job.rounds.find((r) => r.id === s.interview?.id) ?? null)
        : null;
      const isPast = roundPast(s);
      const prep =
        round && !isPast && round.date >= today
          ? roundPrepPlan(ctx.database.db, round.id, today, now)
          : null;
      // A round with its own questions to expect drills those, in its Questions to expect box.
      const drilled =
        !isPast &&
        !roundStates.get(s.id)?.questions.length &&
        loop !== null &&
        loop.focus.questions.length > 0 &&
        ((focusRound?.state === "booked" && focusRound.roundId === round?.id) ||
          (focusRound?.state === "unbooked" && focusRound.stepId === s.id));
      return [
        s.id,
        <div key={s.id} className="space-y-3">
          {s.state === "skipped" ? null : <RoundBody {...roundProps(s)} />}
          <RoundExtras
            roleId={job.id}
            companyId={job.companyId}
            round={round}
            past={isPast}
            prep={prep}
            editingPrep={sp.prepEdit === "1" && sp.prep === round?.id}
            drill={
              drilled && loop
                ? {
                    questions: loop.focus.questions,
                    next: loop.loop.columns[1]?.next ?? null,
                  }
                : null
            }
            asked={round ? (recaps.get(round.id)?.questions ?? []) : []}
          />
        </div>,
      ] as const;
    }),
  );
  const nextLabel = nextRound ? countdown(today, nextRound.date) : "Not booked";
  const loopMetrics: Record<LoopKey, LoopMetric[]> = {
    prepare: [
      {
        label: "Next interview",
        value: !nextRound && hold ? "Paused" : nextLabel,
        title: nextRound
          ? `${nextRound.name}, ${formatDate(nextRound.date, true)}`
          : hold
            ? `${hold.round?.name ?? "The whole job"} is on hold`
            : "No interview booked yet",
        href: currentStepId ? `#step-${currentStepId}` : undefined,
      },
      {
        label: "Prep done",
        value: nextSteps.length ? `${prepDone} of ${nextSteps.length}` : "–",
        title: "Prep steps done for the next interview",
      },
    ],
    practice: [
      {
        label: "Questions asked",
        value: String(job.questionCount + job.companyOnlyQuestionCount),
        title: `${job.questionCount} asked for this job, ${job.companyOnlyQuestionCount} more at ${job.company ?? "the company"}`,
        href: `/questions?role=${job.id}`,
      },
      {
        label: "Practice score",
        value:
          job.practice.avgScore === null
            ? "–"
            : job.practice.avgScore.toFixed(1),
        title: `${job.practice.scored} scored answers for this job`,
      },
    ],
    prove: [
      {
        label: "Rounds",
        value: `${pc.done} of ${pc.total}`,
        title: "Rounds done out of the rounds in the hiring process",
      },
      {
        label: "Debriefed",
        value: past.length ? `${debriefed} of ${past.length}` : "–",
        title: "Interviews so far with a debrief written",
      },
    ],
  };
  const pack = job.companyId ? companyPack(ctx.database.db, job.companyId) : { items: [], assessment: null };
  const artifacts = {
    job,
    pack: pack.items,
    links: jobLinks,
    sheetRows,
  };
  const artifactCount = countArtifacts(artifacts);
  const fitSummary = job.jobDescription?.analyzedAt
    ? `${job.jobDescription.competencies} competencies from the job description`
    : job.jobDescription
      ? "Not analyzed yet: analyze it on Job Fit to see what this role tests"
      : null;

  const linked: {
    href: string;
    icon: ReactNode;
    title: string;
    detail: string;
  }[] = [
    {
      href: jobFitHref(job.id),
      icon: <Target />,
      title: "Job Fit",
      detail: job.jobDescription?.analyzedAt
        ? `${job.jobDescription.competencies} competencies; practice what this role tests`
        : job.jobDescription
          ? "Analyze the job description with AI"
          : "Add the job description first",
    },
    {
      href: `/questions?role=${job.id}`,
      icon: <MessagesSquare />,
      title: "Questions asked for this role",
      detail: job.questionCount
        ? `${job.questionCount} in your bank`
        : "None yet: import a transcript or your notes",
    },
    {
      href: job.sources.length ? "#imports" : `/import?job=${job.id}`,
      icon: <Upload />,
      title: "Transcripts and notes",
      detail: job.sources.length
        ? `${job.sources.length} imported for this role; see them under Artifacts`
        : "Import one after each interview",
    },
    {
      href: cvCheckHref(job.id),
      icon: <FileSearch />,
      title: "CV check",
      detail: "Compare your CV with the job description",
    },
    {
      href: job.companyId
        ? `/companies/${job.companyId}#research`
        : "/companies",
      icon: <Newspaper />,
      title: "Company and research",
      detail: job.research.lastAt
        ? `${job.research.briefs} ${job.research.briefs === 1 ? "brief" : "briefs"}, last ${dateFmt.format(job.research.lastAt)}`
        : "No brief yet",
    },
    {
      href: job.practice.lastMockId
        ? `/mock/${job.practice.lastMockId}`
        : `/mock?role=${job.id}`,
      icon: <Users />,
      title: "Mock interviews",
      detail: job.practice.mocks
        ? `${job.practice.mocks} for this role`
        : "Run one for this role",
    },
    {
      href: "/library",
      icon: <BookOpen />,
      title: "Practice and best answers",
      detail: job.practice.sessions
        ? `${job.practice.sessions} targeted practice ${job.practice.sessions === 1 ? "session" : "sessions"}`
        : "Start targeted practice from Targeting",
    },
  ];

  return (
    <>
      <datalist id="round-names">
        {ROUND_SUGGESTIONS.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>
      <PageHeader
        title={job.company ? `${job.title} at ${job.company}` : job.title}
        crumbs={jobCrumbs(job, { includeJob: false })}
        icon={
          <CompanyBadge
            look={job.look}
            size="md"
            label={`${job.company ?? job.title}: ${job.look.space}`}
          />
        }
        meta={
          <span className="flex w-full flex-wrap items-center gap-2">
            <StatusPill look={stageLook(job.stage)} />
            {job.outcome ? (
              <StatusPill look={outcomeLook(job.outcome)} />
            ) : null}
            {job.stage === "closed" ? null : (
              <JobPauseToggle roleId={job.id} job="This job" hold={jobPaused ? hold : null} today={today} />
            )}
            {hold?.round ? <JobPaused hold={hold} today={today} /> : null}
            {job.workArrangement ? (
              <StatusPill look={arrangementLook(job.workArrangement)} />
            ) : null}
            <JobRegionCell
              roleId={job.id}
              job={job.title}
              regions={job.regions}
              empty={<span className="text-sm text-muted">No region</span>}
            />
            {job.companyUrl ? (
              <ExternalLinkLine
                href={job.companyUrl}
                icon={<Globe />}
                label="Company"
              />
            ) : null}
            {job.roleUrl ? (
              <ExternalLinkLine
                href={job.roleUrl}
                icon={<Link2 />}
                label="Role"
              />
            ) : null}
            <span className="ml-auto inline-flex flex-wrap items-center gap-1.5">
              {linked.map((l) => (
                <Link
                  key={l.title}
                  href={l.href}
                  title={`${l.title}: ${l.detail}`}
                  aria-label={`${l.title}: ${l.detail}`}
                  className="grid size-8 place-items-center rounded-md border border-line bg-surface text-accent-text hover:border-accent hover:bg-surface-2 [&_svg]:size-4"
                >
                  {l.icon}
                </Link>
              ))}
            </span>
          </span>
        }
      />
      {sp.error && initialTab !== "artifacts" ? (
        <Banner tone="error">{sp.error}</Banner>
      ) : null}
      {hold && jobPaused ? (
        <Banner tone="warn">
          This job {pausedSince(hold.since, today)}. Interviews still to come
          keep their dates and prep but do not count as coming up until you
          resume it.{missedNote(hold.interviewDate, today)}
        </Banner>
      ) : null}
      {sp.created ? (
        <Banner tone="ok">
          {job.stage === "saved"
            ? "Job saved."
            : "Job added. Add its interviews under Interviews so they show on your calendar on Home."}
        </Banner>
      ) : null}
      {job.stage === "saved" ? <SavedJobCard roleId={job.id} hasPosting={job.jobDescription !== null} /> : null}
      {sp.saved ? <Banner tone="ok">Saved.</Banner> : null}
      {sp.organized === "1" ? (
        <Banner tone="ok">
          The job description is organized as Markdown. Its wording is
          unchanged.
        </Banner>
      ) : null}
      {sp.organized === "0" ? (
        <Banner tone="ok">
          The job description had nothing more to organize.
        </Banner>
      ) : null}
      {sp.added ? (
        <Banner tone="ok">
          Added to the company&apos;s people. Give them a part in the process on
          the company page.
        </Banner>
      ) : null}
      {sp.synopsis ? (
        <Banner tone="ok">
          Debrief filled in from the transcript. Check it under the interview,
          then Save debrief.
        </Banner>
      ) : null}
      {sp.ok && initialTab !== "artifacts" ? (
        <Banner tone="ok">{sp.ok}</Banner>
      ) : null}
      {sp.fromCalendar ? (
        <Banner tone="ok">
          Added from your calendar. If the invite moves or is cancelled, this
          interview follows it and is flagged.
        </Banner>
      ) : null}
      {sp.drafted === "1" && sp.remaining === undefined ? (
        <Banner tone="ok">
          Thank-you notes drafted. Read them closely before you send them.
        </Banner>
      ) : null}
      {sp.remaining !== undefined ? (
        <Banner tone={sp.failed && sp.failed !== "0" ? "warn" : "ok"}>
          {sp.drafted} best {sp.drafted === "1" ? "answer" : "answers"} drafted
          from your verified facts. Check each one in the{" "}
          <Link href="/library" className="font-bold underline">
            Library
          </Link>{" "}
          before you verify it.
          {sp.remaining && sp.remaining !== "0"
            ? ` ${sp.remaining} still to draft: press the button again.`
            : ""}
          {sp.failed && sp.failed !== "0"
            ? ` ${sp.failed} could not be drafted.`
            : ""}
        </Banner>
      ) : null}
      {sp.prepAdded ? (
        <Banner tone="ok">
          {sp.prepAdded} prep {sp.prepAdded === "1" ? "question" : "questions"}{" "}
          added to your bank for this job.
        </Banner>
      ) : null}

      <RoundChips steps={process} currentId={currentStepId} phases={phases} today={today} />
      <LoopCards loop={loop?.loop ?? null} metrics={loopMetrics} />

      <JobTabs
        initial={initialTab}
        tabs={[
          {
            key: "overview",
            label: "Overview",
            icon: <LayoutGrid />,
            title:
              "Status, what the AI sees about this job, linked pages and the calendar",
            content: (
              <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_minmax(0,1fr)]">
                <div className="flex min-w-0 flex-col gap-6">
                  <StatusCard
                    action={updateStatusAction.bind(null, job.id)}
                    stage={job.stage}
                    outcome={job.outcome}
                    pay={job.pay}
                  />
                  <Card title="Linked to this job" icon={<Layers />}>
                    <nav
                      className="-mx-2 flex flex-col"
                      aria-label="Linked to this job"
                    >
                      {linked.map((l) => (
                        <PrepLink
                          key={l.title}
                          href={l.href}
                          icon={l.icon}
                          title={l.title}
                          detail={l.detail}
                        />
                      ))}
                    </nav>
                  </Card>
                </div>
                <ClampBox label="What the AI sees">
                  {brief ? (
                    <BriefPanel
                      roleId={job.id}
                      brief={brief}
                      notes={job.briefNotes}
                      open
                    />
                  ) : null}
                </ClampBox>
                <div className="flex min-w-0 flex-col gap-6">
                  <JobCalendar
                    roleId={job.id}
                    month={calMonth}
                    today={today}
                    entries={timeline}
                  />
                </div>
              </div>
            ),
          },
          {
            key: "prep",
            label: "Prep by round",
            icon: <Route />,
            badge: currentStep ? `R${currentStep.number}` : null,
            title:
              "One round at a time: its prep, questions, people and files, or its debrief once it is done",
            content: (
              <ProcessCard
                bare
                jobHold={jobPaused ? hold : null}
                roleId={job.id}
                steps={process}
                proposal={getProposal(ctx.database.db, job.id)}
                today={today}
                hasKey={hasKey}
                roles={roles}
                sheets={sheets}
                ownSheets={ownSheets}
                prep={prepByRound}
                questionCounts={questionsByKind(ctx.database.db)}
                artifacts={stepArtifacts}
                open={openStepId}
                company={
                  job.companyId && job.company
                    ? { id: job.companyId, name: job.company }
                    : null
                }
                people={stepPeople.people}
                calendar={
                  process.some((s) => s.state === "to-schedule")
                    ? await jobCalendar(ctx, job.id)
                    : undefined
                }
                openBooking={sp.pick === "1"}
                phases={phases}
                extras={roundExtras}
                tools={roundTools}
                roundInfo={roundInfo}
              />
            ),
          },
          ...(offer || job.stage === "offer" || sp.tab === "offer"
            ? [
                {
                  key: "offer",
                  label: "Offer",
                  icon: <Gift />,
                  badge: offerBy ? daysLeftLabel(today, offerBy) : null,
                  title: "What they offered, what you'll ask for and when to answer",
                  content: (
                    <OfferTab
                      job={{ id: job.id, title: job.title, company: job.company, answered: job.outcome !== null }}
                      offer={offer}
                      today={today}
                      home={getCompareSettings(ctx.database.db).currency}
                      facts={sp.ask ? listVerifiedFacts(ctx.database.db) : []}
                      sender={getUserProfile(ctx.database.db).name}
                      askFor={offerClash?.askFor ?? null}
                      lines={offer ? keptLines(ctx.database.db, offer.id) : []}
                      edit={sp.edit}
                      ask={sp.ask}
                      term={sp.term}
                      more={sp.more === "1"}
                    />
                  ),
                },
              ]
            : []),
          {
            key: "interviews",
            label: "Interviews",
            icon: <CalendarDays />,
            badge: job.rounds.length ? String(job.rounds.length) : null,
            title:
              "Every interview for this job, with its transcript, debrief and thank-you notes",
            content: (
              <Card
                title="Interviews"
                icon={<CalendarDays />}
                id="interviews"
                className="scroll-mt-4"
                padded={false}
                actions={
                  <span
                    title={`${job.rounds.length} interview${job.rounds.length === 1 ? "" : "s"} for this job`}
                    className="rounded-full bg-chip px-2.5 py-0.5 text-xs font-bold text-ink tabular-nums"
                  >
                    {job.rounds.length}
                  </span>
                }
              >
                {job.rounds.length ? (
                  <div className="relative overflow-x-auto">
                    <table className="w-full border-collapse text-sm">
                      <thead>
                        <tr className="bg-surface-2 text-left text-[13px] text-muted">
                          <SortHeader
                            base={`/jobs/${job.id}`}
                            col="number"
                            label="#"
                            current={sorting}
                            className="w-14 pl-4"
                          />
                          <SortHeader
                            base={`/jobs/${job.id}`}
                            col="when"
                            label="When"
                            current={sorting}
                            className="px-3"
                          />
                          <SortHeader
                            base={`/jobs/${job.id}`}
                            col="name"
                            label="Interview"
                            current={sorting}
                            className="px-3"
                          />
                          <SortHeader
                            base={`/jobs/${job.id}`}
                            col="people"
                            label="Interviewers"
                            current={sorting}
                            className="px-3"
                          />
                          <SortHeader
                            base={`/jobs/${job.id}`}
                            col="status"
                            label="Status"
                            current={sorting}
                            className="px-5"
                          />
                        </tr>
                      </thead>
                      {sortedRounds.map(({ round: r, number }) => {
                        const paused = pausedIds.has(r.id);
                        const done = r.date <= today && !paused;
                        const recap = recaps.get(r.id) ?? {
                          sources: [],
                          questions: [],
                        };
                        return (
                          <RoundRow
                            key={r.id}
                            roundId={r.id}
                            number={number}
                            label={r.name}
                            colSpan={4}
                            defaultOpen={Boolean(sp.open?.endsWith(r.id))}
                            cells={
                              <>
                                <td className="px-3 py-3 whitespace-nowrap">
                                  <div
                                    className={`font-bold ${r.date >= today ? "text-ink" : "text-muted"}`}
                                  >
                                    {weekdayShort(r.date)}{" "}
                                    {Number(r.date.slice(8))}{" "}
                                    {monthYearShort(r.date)}
                                  </div>
                                  <div className="text-xs text-muted">
                                    {r.time
                                      ? formatTime(r.time)
                                      : "No time set"}
                                    {r.durationMinutes
                                      ? ` · ${r.durationMinutes} min`
                                      : null}
                                  </div>
                                </td>
                                <td className="px-3 py-3">
                                  <CellLink
                                    href={interviewHref(job.id, r.id)}
                                    className="font-bold"
                                  >
                                    {r.name}
                                  </CellLink>
                                  {r.notes ? (
                                    <p className="mt-0.5 text-muted">
                                      {r.notes}
                                    </p>
                                  ) : null}
                                  <CalendarLine
                                    roleId={job.id}
                                    roundId={r.id}
                                    info={fromCalendar.get(r.id)}
                                  />
                                  <RoundImports
                                    roleId={job.id}
                                    roundId={r.id}
                                    imports={job.sources}
                                    previews={importPreviews}
                                    hasKey={hasKey}
                                    happened={done}
                                  />
                                </td>
                                <td className="px-3 py-3">
                                  <PeopleList people={r.people} />
                                </td>
                                <td className="px-5 py-3 whitespace-nowrap">
                                  {paused ? <StatusPill look={PAUSED_LOOK} /> : null}
                                  <div
                                    className={
                                      r.date >= today && !paused
                                        ? "font-bold text-accent-text"
                                        : "text-muted"
                                    }
                                  >
                                    {relativeDay(today, r.date)}
                                  </div>
                                  <Link
                                    href={`/jobs/${job.id}/interview/${r.id}`}
                                    className="inline-flex items-center gap-1 text-xs font-bold text-accent-text hover:underline"
                                  >
                                    <CalendarDays
                                      className="size-3"
                                      aria-hidden
                                    />
                                    Interview page
                                  </Link>
                                  {!done ? (
                                    <Link
                                      href={sheets.get(r.id) ?? `/jobs/${job.id}/sheet/${r.id}`}
                                      className={`inline-flex items-center gap-1 text-xs font-bold hover:underline ${sheets.has(r.id) ? "text-people" : "text-accent-text"}`}
                                    >
                                      <ClipboardList
                                        className="size-3"
                                        aria-hidden
                                      />
                                      {sheets.has(r.id)
                                        ? "Cheat sheet ready"
                                        : "Build cheat sheet"}
                                    </Link>
                                  ) : null}
                                  {done ? (
                                    <div
                                      className={`text-xs ${r.debrief ? "text-people" : "text-product"}`}
                                    >
                                      {r.debrief
                                        ? "Debriefed"
                                        : "No debrief yet"}
                                    </div>
                                  ) : null}
                                  {done && r.thankYou?.length ? (
                                    <div className="text-xs text-muted">
                                      Thank-you:{" "}
                                      {
                                        r.thankYou.filter((n) => n.sentAt)
                                          .length
                                      }{" "}
                                      of {r.thankYou.length} sent
                                    </div>
                                  ) : null}
                                  {recap.questions.length ? (
                                    <div className="text-xs text-muted">
                                      {recap.questions.length}{" "}
                                      {recap.questions.length === 1
                                        ? "question"
                                        : "questions"}
                                    </div>
                                  ) : recap.sources.length ? (
                                    <div className="text-xs text-muted">
                                      Transcript attached
                                    </div>
                                  ) : null}
                                </td>
                              </>
                            }
                          >
                            <div className="flex flex-wrap gap-x-6 gap-y-2">
                              <Link
                                href={`/jobs/${job.id}/interview/${r.id}`}
                                className="inline-flex items-center gap-1.5 self-start text-sm font-bold text-accent-text hover:underline"
                              >
                                <CalendarDays
                                  className="size-3.5"
                                  aria-hidden
                                />
                                Open the interview page
                              </Link>
                              <Link
                                href={sheets.get(r.id) ?? `/jobs/${job.id}/sheet/${r.id}`}
                                className="inline-flex items-center gap-1.5 self-start text-sm font-bold text-accent-text hover:underline"
                              >
                                <ClipboardList
                                  className="size-3.5"
                                  aria-hidden
                                />
                                {sheets.has(r.id)
                                  ? "Cheat sheet"
                                  : "Build a cheat sheet"}
                              </Link>
                              <details
                                id={`transcript-${r.id}`}
                                className="w-full scroll-mt-4 [&:not([open])]:w-auto"
                                open={sp.open === `transcript-${r.id}`}
                              >
                                <summary className="inline-flex cursor-pointer items-center gap-1.5 text-sm font-bold text-accent-text">
                                  <FileText className="size-3.5" aria-hidden />
                                  {recap.sources.length
                                    ? `Transcript and questions${recap.questions.length ? ` (${recap.questions.length})` : ""}`
                                    : "Attach a transcript"}
                                </summary>
                                <div className="mt-3">
                                  <RoundPanel
                                    roleId={job.id}
                                    roundId={r.id}
                                    recap={recap}
                                    prepQuestions={r.prepQuestions}
                                    hasKey={hasKey}
                                    isPast={done}
                                    best={{
                                      details: bestDetails,
                                      verifiedFacts: bestVerifiedFacts,
                                      here: bestHere(r.id),
                                      params: bestParams,
                                    }}
                                  />
                                </div>
                              </details>
                              {done ? (
                                <details
                                  id={`debrief-${r.id}`}
                                  className="w-full scroll-mt-4 [&:not([open])]:w-auto"
                                  open={sp.open === `debrief-${r.id}`}
                                >
                                  <summary className="inline-flex cursor-pointer items-center gap-1.5 text-sm font-bold text-accent-text">
                                    <NotebookPen
                                      className="size-3.5"
                                      aria-hidden
                                    />
                                    {r.debrief
                                      ? `Debrief${r.thankYou?.length ? ` and thank-you notes (${r.thankYou.filter((n) => n.sentAt).length} of ${r.thankYou.length} sent)` : " and thank-you notes"}`
                                      : "Write your debrief"}
                                  </summary>
                                  <div className="mt-3">
                                    <DebriefPanel
                                      roleId={job.id}
                                      round={r}
                                      hasKey={hasKey}
                                      hasTranscript={recap.sources.some(
                                        (src) =>
                                          src.kind === "transcript" ||
                                          src.kind === "notes",
                                      )}
                                      thankYouDetails={
                                        r.thankYou?.length
                                          ? noteRecipients(
                                              ctx.database.db,
                                              r.id,
                                            )
                                          : undefined
                                      }
                                    />
                                  </div>
                                </details>
                              ) : null}
                              <details className="w-full [&:not([open])]:w-auto">
                                <summary className="inline-flex cursor-pointer items-center gap-1.5 text-sm font-bold text-accent-text">
                                  <Pencil className="size-3.5" aria-hidden />
                                  Edit or reschedule
                                </summary>
                                <form
                                  action={updateRoundAction.bind(
                                    null,
                                    job.id,
                                    r.id,
                                  )}
                                  className="mt-3 space-y-4"
                                >
                                  <RoundFields
                                    round={r}
                                    today={today}
                                    roles={roles}
                                    people={people}
                                    company={job.company ?? null}
                                  />
                                  <SubmitButton
                                    title="Save this interview's details"
                                    icon={<Save />}
                                    variant="secondary"
                                    pending="Saving…"
                                  >
                                    Save interview
                                  </SubmitButton>
                                </form>
                                <form
                                  action={deleteRoundAction.bind(
                                    null,
                                    job.id,
                                    r.id,
                                  )}
                                  className="mt-2"
                                >
                                  <Button
                                    title="Delete this interview and its notes"
                                    type="submit"
                                    variant="danger"
                                    icon={<Trash2 />}
                                  >
                                    Delete this interview
                                  </Button>
                                </form>
                              </details>
                            </div>
                          </RoundRow>
                        );
                      })}
                    </table>
                  </div>
                ) : (
                  <p className="px-5 py-4 text-sm text-muted">
                    No interviews yet. Add one when it is booked, and it shows
                    on your calendar on Home.
                  </p>
                )}
                <details
                  className="border-t border-line px-5 py-4"
                  open={job.rounds.length === 0 || Boolean(prefillDate)}
                >
                  <summary className="inline-flex cursor-pointer items-center gap-1.5 text-sm font-bold text-accent-text">
                    <CalendarPlus className="size-4" aria-hidden />
                    Add an interview
                  </summary>
                  <form
                    action={addRoundAction.bind(null, job.id)}
                    className="mt-3 space-y-4"
                  >
                    <RoundFields
                      today={today}
                      date={prefillDate}
                      roles={roles}
                      people={people}
                      company={job.company ?? null}
                    />
                    <SubmitButton
                      title="Add an interview to this job"
                      icon={<CalendarPlus />}
                      pending="Adding…"
                    >
                      Add interview
                    </SubmitButton>
                  </form>
                </details>
              </Card>
            ),
          },
          {
            key: "artifacts",
            label: "Artifacts",
            icon: <FolderOpen />,
            badge: artifactCount ? String(artifactCount) : null,
            title:
              "Your CV, the job description, other files, links, transcripts and cheat sheets",
            content: (
              <ArtifactsTab
                {...artifacts}
                cvs={cvs}
                previews={importPreviews}
                sheets={
                  new Map(
                    sheetRows.flatMap((r) => {
                      const sheet = r.sheetId
                        ? getSheetById(ctx.database.db, r.sheetId)
                        : null;
                      return sheet ? [[sheet.id, sheet] as const] : [];
                    }),
                  )
                }
                structure={sheetStructure}
                steps={process}
                people={stepPeople.people}
                hasKey={hasKey}
                today={today}
                initial={itemFromParams(sp)}
                tie={sp.tie}
                notice={{ ok: sp.ok, error: sp.error }}
              />
            ),
          },
          {
            key: "lessons",
            label: "Lessons",
            icon: <Lightbulb />,
            badge: lessons.length ? String(lessons.length) : null,
            title:
              "How your lessons went in this job's rounds, what to focus on next, and debrief points not yet lessons",
            content: (
              <LessonsTab
                roleId={job.id}
                view={lessonView}
                hasKey={hasKey}
                lastRun={aiLastRun(`lesson-score-job:${job.id}`)}
                drillQuestionIds={loop?.focus.questions.map((q) => q.id) ?? []}
              />
            ),
          },
          {
            key: "about",
            label: "About",
            icon: <Info />,
            title:
              "The job description as on Job Fit, your notes on the job, and its company",
            content: (
              <DetailsCard
                job={job}
                about={about}
                tab={sp.about === "company" ? "company" : "job"}
                fit={fitSummary}
              />
            ),
          },
        ]}
      />
    </>
  );
}

const TABS = [
  "overview",
  "prep",
  "offer",
  "interviews",
  "artifacts",
  "lessons",
  "about",
] as const;

/** The tab a link lands on: ?tab= when given, else the tab that holds what the link opens. */
/** On a job not applied to yet: check the CV, then say you applied. */
function SavedJobCard({ roleId, hasPosting }: { roleId: string; hasPosting: boolean }) {
  return (
    <section className="mb-6 flex flex-wrap items-center gap-x-6 gap-y-3 rounded-xl border border-line bg-surface-2 px-5 py-4">
      <div className="min-w-60 flex-1">
        <h2 className="flex items-center gap-2 font-bold text-ink">
          <Bookmark className="size-4 text-accent-text" aria-hidden />
          Saved, not applied yet
        </h2>
        <p className="mt-0.5 text-sm text-muted">
          {hasPosting
            ? "Check your CV against the job description before you send it. Adding an interview also moves the job on to Applied."
            : "Add the job description, then check your CV against it before you send it."}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {hasPosting ? (
          <ButtonLink title="Compare your CV with this job's description" href={cvCheckHref(roleId)} variant="secondary" icon={<FileSearch />}>
            Check my CV
          </ButtonLink>
        ) : (
          <ButtonLink title="Add this job's description in Job Fit" href={jobFitHref(roleId)} variant="secondary" icon={<FilePlus2 />}>
            Add job description
          </ButtonLink>
        )}
        <form action={markAppliedAction.bind(null, roleId)}>
          <SubmitButton title="Move this job from Saved to Applied, dated today" icon={<Send />} pending="Saving…">
            I applied
          </SubmitButton>
        </form>
      </div>
    </section>
  );
}

function pickTab(sp: {
  tab?: string;
  prep?: string;
  step?: string;
  pick?: string;
  about?: string;
  open?: string;
  isort?: string;
  attach?: string;
  docs?: string;
  organized?: string;
  item?: string;
}): string {
  if (sp.tab && (TABS as readonly string[]).includes(sp.tab)) return sp.tab;
  if (sp.prep || sp.step || sp.pick) return "prep";
  if (sp.about) return "about";
  if (sp.open || sp.isort) return "interviews";
  if (sp.item || sp.attach || sp.docs || sp.organized) return "artifacts";
  return "overview";
}

/**
 * What each round holds, for its detail in the Rounds section: cheat sheets
 * (its interview's and any attached to the round) and the transcripts and
 * notes imported for its interview.
 */
function artifactsByStep(
  steps: readonly { id: string; interview: { id: string } | null }[],
  sheetRows: readonly SheetIndexRow[],
  sources: readonly {
    id: string;
    title: string;
    roundId: string | null;
    interviewDate: string | null;
    createdAt: Date;
  }[],
  files: readonly JobFileView[],
  links: readonly JobLinkView[],
  roleId: string,
): Map<string, StepArtifact[]> {
  const out = new Map<string, StepArtifact[]>();
  const add = (stepId: string, a: StepArtifact) =>
    out.set(stepId, [...(out.get(stepId) ?? []), a]);
  for (const r of sheetRows) {
    if (!r.step || !r.sheet) continue;
    add(r.step.id, {
      kind: "sheet",
      key: r.sheetId ?? r.href,
      title: r.sheetName ?? (r.roundId ? `Cheat sheet: ${r.name}` : r.name),
      href: r.href,
      detail: [
        r.roundId ? "Its interview's sheet" : "Attached to the round",
        r.sheet.marked ? `${r.sheet.marked} to check` : null,
      ]
        .filter(Boolean)
        .join(" · "),
    });
  }
  const stepByInterview = new Map(
    steps.flatMap((st) =>
      st.interview ? [[st.interview.id, st.id] as const] : [],
    ),
  );
  for (const src of sources) {
    const stepId = src.roundId ? stepByInterview.get(src.roundId) : undefined;
    if (!stepId) continue;
    add(stepId, {
      kind: "transcript",
      key: src.id,
      title: src.title,
      href: `/sources/${src.id}`,
      detail: `Transcript or notes · ${src.interviewDate ? formatDate(src.interviewDate, true) : dateFmt.format(src.createdAt)}`,
    });
  }
  for (const f of files) {
    if (!f.step) continue;
    add(f.step.id, {
      kind: "file",
      key: f.id,
      title: f.title,
      href: `/jobs/${roleId}?item=file-${f.id}#files`,
      detail: [
        JOB_FILE_KIND_LABELS[f.kind],
        f.people.map((p) => p.name).join(", "),
      ]
        .filter(Boolean)
        .join(" · "),
    });
  }
  for (const l of links) {
    if (!l.stepId) continue;
    add(l.stepId, {
      kind: "link",
      key: l.id,
      title: l.title,
      href: `/jobs/${roleId}?item=link-${l.id}#files`,
      detail: l.note ? `Link · ${l.note}` : "Link",
    });
  }
  return out;
}
