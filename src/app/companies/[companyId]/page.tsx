import {
  BookOpenCheck,
  BriefcaseBusiness,
  Building2,
  CalendarCheck,
  CalendarClock,
  Check,
  ExternalLink,
  FilePlus2,
  Sparkles,
  FileUp,
  GitMerge,
  Globe,
  IdCard,
  MessageSquareText,
  MapPin,
  Newspaper,
  Pencil,
  Plus,
  Save,
  Trash2,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  addPersonAction,
  addToBriefAction,
  addToPackAction,
  assessPackAction,
  deletePackItemAction,
  readPackLinkAgainAction,
  fillDetailsAction,
  applyResearchDetailsAction,
  deleteBriefAdditionAction,
  deleteBriefAction,
  deleteCompanyAction,
  deletePersonAction,
  importPersonProfileAction,
  mergePersonAction,
  removePersonProfileAction,
  updateCompanyAction,
  updatePersonAction,
  writeBriefAction,
} from "../actions";
import { AddPersonForm } from "./add-person-form";
import { PersonFields } from "./person-fields";
import { PersonShared } from "./person-shared";
import { CompanyBadge } from "@/components/company-badge";
import { JobsTable } from "@/components/home-jobs";
import { jobsRoundProgress } from "@/lib/services/hiring-process";
import { CompanyLookPicker, type CompanyLookValue } from "@/components/company-look-picker";
import { BriefSections } from "@/components/brief-sections";
import { DigDeeper } from "@/components/dig-deeper";
import { FoldCard } from "@/components/fold-card";
import { PackHighlightsView } from "@/components/pack-highlights-view";
import { PackViewer } from "@/components/pack-viewer";
import { SortableTable } from "@/components/sortable-table";
import { SubmitButton } from "@/components/submit-button";
import {
  Banner,
  ButtonLink,
  Card,
  CellLink,
  Chip,
  CollapsibleCard,
  Field,
  inputClass,
  MetricCard,
  PageHeader,
  SectionLabel,
  selectClass,
} from "@/components/ui";
import { aiForTasks, aiLastRun, friendlyError, requireUnlocked } from "@/lib/app/server";
import { MAX_SEARCHES } from "@/lib/ai/research-company";
import { COMPANY_TEXT_DETAILS, detailDifferences, type CompanyTextDetail } from "@/lib/companies/company-details";
import { BRIEF_TOPIC_KEYS, BRIEF_TOPICS, MAX_TOPICS, PHRASE_MAX } from "@/lib/research/brief-topics";
import { formatDate, formatTime, localIsoDate, relativeDay } from "@/lib/jobs/calendar";
import { companyHref, interviewHref, personHref } from "@/lib/links";
import { COMPANY_COLOR_KEYS, COMPANY_ICON_KEYS, COMPANY_ICONS, type CompanyColor, type CompanyIcon } from "@/lib/jobs/company-look";
import { STAGE_LABELS } from "@/lib/jobs/labels";
import { lastRunTitle } from "@/lib/services/ai-runs";
import { companyKpis, foundDetailsFor, getCompanyPage, groupPeopleByRole, type PersonView } from "@/lib/services/companies";
import { companyPack } from "@/lib/services/company-pack";
import { interviewerRoleOptions, listJobs } from "@/lib/services/jobs";
import { getCompanyResearch } from "@/lib/services/research";

export const dynamic = "force-dynamic";

const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const dayFmt = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const DAY_MS = 86_400_000;
const ROLES_LIST_ID = "company-people-roles";
const linkClass = "font-semibold text-ink hover:text-accent-text hover:underline";

const asIcon = (v: string | null): CompanyIcon | null => ((COMPANY_ICON_KEYS as string[]).includes(v ?? "") ? (v as CompanyIcon) : null);
const asColor = (v: string | null): CompanyColor | null => ((COMPANY_COLOR_KEYS as string[]).includes(v ?? "") ? (v as CompanyColor) : null);

/** Short details pair up two to a row; ownership, often a sentence, takes a row of its own last. */
const PAIRED_DETAIL_ORDER = ["founded", "employees", "ceo", "ownership"] as const satisfies readonly CompanyTextDetail[];

export default async function CompanyPage({
  params,
  searchParams,
}: {
  params: Promise<{ companyId: string }>;
  searchParams: Promise<{
    error?: string;
    written?: string;
    saved?: string;
    added?: string;
    existing?: string;
    role?: string;
    person?: string;
    removed?: string;
    merged?: string;
    profile?: string;
    detail?: string;
    add?: string;
    edit?: string;
    "added-research"?: string;
    filled?: string;
    pack?: string;
    skipped?: string;
  }>;
}) {
  const { companyId } = await params;
  const sp = await searchParams;
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  const c = getCompanyPage(db, companyId, localIsoDate(new Date()));
  const r = getCompanyResearch(db, companyId);
  if (!c || !r) notFound();
  const ai = await aiForTasks(["research-company", "research-more", "company-details", "pack-highlights"]);
  const researcher = ai["research-company"];
  const [latest, ...older] = r.briefs;
  const ageDays = latest ? Math.floor((Date.now() - latest.fetchedAt.getTime()) / DAY_MS) : null;
  const people = groupPeopleByRole(c.people).flatMap((g) => g.people);
  const selected = sp.person ? (c.people.find((p) => p.id === sp.person) ?? null) : null;
  const addOpen = sp.add === "person";
  const addPack = sp.add === "pack";
  const editAbout = sp.edit === "about";
  const today = localIsoDate(new Date());
  const jobs = listJobs(db, today).filter((j) => j.companyId === c.id);
  const roundProgressByJob = jobsRoundProgress(db, jobs.map((j) => j.id), today);
  const kpi = companyKpis(db, c.id, today);
  const base = companyHref(c.id);
  const found = foundDetailsFor(db, c.id);
  const differences = found ? detailDifferences(c, found.details, (icon) => (icon in COMPANY_ICONS ? COMPANY_ICONS[icon as CompanyIcon].label : icon)) : [];
  const researchRun = lastRunTitle(db, `research-company:${c.id}`);
  const detailsRun = lastRunTitle(db, `company-details:${c.id}`);
  const pack = companyPack(db, c.id);
  const packReadable = pack.items.some((i) => i.hasText);
  const roleOptions = interviewerRoleOptions(db);
  const initialLook: CompanyLookValue = { icon: asIcon(c.icon), color: asColor(c.color) };

  return (
    <>
      <PageHeader title={c.name} crumbs={[{ label: "Companies", href: "/companies" }]}>
        <span className="flex flex-wrap items-center gap-3">
          <CompanyBadge look={c.look} size="md" label={c.look.space} />
          <span>{c.look.space}</span>
          {c.hq ? (
            <span className="inline-flex items-center gap-1">
              <MapPin className="size-4" aria-hidden />
              {c.hq}
            </span>
          ) : null}
          {c.website ? (
            <a href={c.website} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 font-semibold text-accent-text underline">
              <Globe className="size-4" aria-hidden />
              {new URL(c.website).hostname.replace(/^www\./, "")}
            </a>
          ) : null}
          <Link href="/companies" className="font-semibold text-accent-text underline">
            All companies
          </Link>
        </span>
      </PageHeader>
      <datalist id={ROLES_LIST_ID}>
        {roleOptions.map((o) => (
          <option key={o} value={o} />
        ))}
      </datalist>
      {sp.error ? <Banner tone="error">{friendlyError(sp.error)}</Banner> : null}
      {sp.added ? <Banner tone="ok">Company added. Add the people you are meeting and its jobs below.</Banner> : null}
      {sp.existing ? <Banner tone="info">You already had this company, so it is opened here instead of added twice.</Banner> : null}
      {sp.written ? (
        <Banner tone="ok">Brief written, and any empty About details filled in. Check anything important against its sources before you rely on it.</Banner>
      ) : null}
      {sp.filled !== undefined ? (
        <Banner tone="ok">
          {Number(sp.filled) > 0
            ? `Filled in ${sp.filled === "1" ? "1 empty detail" : `${sp.filled} empty details`} in About ${c.name}. Check them; Edit changes any of them.`
            : `Nothing new to fill in About ${c.name}. Any details that differ from yours are listed there.`}
        </Banner>
      ) : null}
      {sp["added-research"] ? <Banner tone="ok">Added to the brief. The new sections are marked Added.</Banner> : null}
      {sp.pack !== undefined ? <PackBanner result={sp.pack} skipped={Number(sp.skipped) || 0} /> : null}
      {sp.saved && !sp.person ? <Banner tone="ok">Company saved.</Banner> : null}
      {sp.saved && sp.person ? <Banner tone="ok">Person saved.</Banner> : null}
      {sp.removed ? <Banner tone="ok">Person removed.</Banner> : null}
      {sp.merged ? <Banner tone="ok">Merged. Their interviews and the questions they asked are now on one person.</Banner> : null}
      {sp.detail === "added" ? <Banner tone="ok">Added to their card.</Banner> : null}
      {sp.detail === "same" ? <Banner tone="info">That line is already on their card.</Banner> : null}
      {sp.profile ? <Banner tone="ok">LinkedIn summary read. Only the summary is kept, never the PDF.</Banner> : null}

      <div className="mb-6 grid gap-3 sm:grid-cols-3 xl:grid-cols-6">
        <MetricCard
          label="Open jobs"
          icon={<BriefcaseBusiness />}
          value={kpi.openJobs}
          detail={kpi.furthestStage ? `of ${kpi.totalJobs} · furthest: ${STAGE_LABELS[kpi.furthestStage]}` : `of ${kpi.totalJobs}`}
          href="#jobs"
        />
        <MetricCard
          label="Next interview"
          icon={<CalendarClock />}
          value={kpi.next ? relativeDay(today, kpi.next.date) : "None"}
          detail={
            kpi.next
              ? `${kpi.next.name} · ${formatDate(kpi.next.date)}${kpi.next.time ? ` at ${formatTime(kpi.next.time)}` : ""}`
              : "Nothing booked"
          }
          href={kpi.next ? interviewHref(kpi.next.roleId, kpi.next.roundId) : "#jobs"}
        />
        <MetricCard
          label="Interviews done"
          icon={<CalendarCheck />}
          value={kpi.interviewsDone}
          detail={kpi.interviewsAhead ? `${kpi.interviewsAhead} booked ahead` : "None booked ahead"}
          href="#jobs"
        />
        <MetricCard label="People" icon={<Users />} value={kpi.people} detail={`${kpi.peopleMet} on an interview panel`} href="#people" />
        <MetricCard
          label="Questions asked"
          icon={<MessageSquareText />}
          value={kpi.questionsAsked}
          detail="In your Question bank"
          href={`/questions?company=${encodeURIComponent(c.id)}`}
        />
        <MetricCard
          label="Research brief"
          icon={<Newspaper />}
          value={latest ? (ageDays === 0 ? "Today" : `${ageDays}d old`) : "None"}
          detail={latest ? dayFmt.format(latest.fetchedAt) : "Write one before the interview"}
          href="#research"
        />
      </div>

      <div className="grid gap-6 xl:grid-cols-[2fr_1fr]">
        <div className="min-w-0 space-y-6">
          <FoldCard
            id="jobs"
            storageKey="company-jobs"
            summary={`${kpi.openJobs} open of ${kpi.totalJobs}`}
            title="Jobs"
            icon={<BriefcaseBusiness />}
            actions={
              <ButtonLink title="Add a new job at this company" href={`/jobs/new?company=${encodeURIComponent(c.id)}`} variant="secondary" icon={<Plus className="size-4" />}>
                Add a job here
              </ButtonLink>
            }
            padded={false}
          >
            {jobs.length ? (
              <JobsTable id="cojobs" caption={`Jobs at ${c.name}`} jobs={jobs} today={today} progress={roundProgressByJob} showCompany={false} />
            ) : (
              <p className="p-5 text-sm text-muted">No jobs here yet. A company can have several: add each role you are in the running for.</p>
            )}
          </FoldCard>

          <FoldCard
            id="people"
            storageKey="company-people"
            summary={people.map((p) => p.name).join(", ") || "No people yet"}
            title={`People${c.people.length ? ` (${c.people.length})` : ""}`}
            icon={<Users />}
            padded={false}
            actions={
              addOpen ? (
                <ButtonLink title="Close the add person form" href={`${base}#people`} variant="ghost" icon={<X className="size-4" />}>
                  Close
                </ButtonLink>
              ) : (
                <ButtonLink title="Add someone you met or will meet at this company" href={`${base}?add=person#people`} variant="secondary" icon={<UserPlus className="size-4" />}>
                  Add a person
                </ButtonLink>
              )
            }
          >
            {addOpen ? (
              <div id="add-person" className="border-b border-line bg-surface-2 p-5">
                <p className="mb-4 flex items-center gap-2 text-sm font-bold text-ink">
                  <UserPlus className="size-4 text-accent-text" aria-hidden />
                  Add a person
                </p>
                <AddPersonForm action={addPersonAction.bind(null, c.id)} people={c.people.map((p) => ({ id: p.id, name: p.name }))} rolesListId={ROLES_LIST_ID} />
              </div>
            ) : null}
            <p className="px-5 py-3 text-sm text-muted">
              Everyone you meet here. Pick them for interviews on the job&apos;s page and for &ldquo;Asked by&rdquo; in the Question bank; interviewers named on
              a job or found in a transcript appear here too. Click a name to edit, merge or add their LinkedIn summary.
            </p>
            <SortableTable
              id="ppl"
              caption="People"
              wrapClassName="relative overflow-x-auto border-t border-line"
              empty={<p className="px-5 py-6 text-sm text-muted">No people yet. Use Add a person to add the first.</p>}
              columns={[
                { key: "name", label: "Name" },
                { key: "title", label: "Title" },
                { key: "role", label: "Role in process" },
                { key: "team", label: "Team" },
                { key: "interviews", label: "Interviews", thClassName: "text-right", tdClassName: "text-right" },
                { key: "questions", label: "Questions", thClassName: "text-right", tdClassName: "text-right" },
                { key: "linkedin", label: "LinkedIn" },
              ]}
              rows={people.map((p) => ({
                key: p.id,
                className: p.id === selected?.id ? "!bg-accent/10" : undefined,
                sort: {
                  name: p.name,
                  role: p.interviewRole,
                  interviews: p.rounds.length,
                  questions: p.questionsAsked,
                  linkedin: p.profile ? 2 : p.linkedinUrl ? 1 : null,
                },
                cells: {
                  name: (
                    <CellLink href={personHref(c.id, p.id)} className="font-semibold">
                      {p.name}
                    </CellLink>
                  ),
                  title: p.title ?? <span className="text-muted">–</span>,
                  role: p.interviewRole ? <Chip tone="process">{p.interviewRole}</Chip> : <span className="text-muted">–</span>,
                  team: p.team ?? <span className="text-muted">–</span>,
                  interviews: p.rounds.length ? <CellLink href={personHref(c.id, p.id)}>{p.rounds.length}</CellLink> : <span className="text-muted">0</span>,
                  questions: p.questionsAsked ? (
                    <CellLink href={`/questions?interviewer=${encodeURIComponent(p.id)}`} title="Questions they asked, in the Question bank">
                      {p.questionsAsked}
                    </CellLink>
                  ) : (
                    <span className="text-muted">0</span>
                  ),
                  linkedin: (
                    <span className="flex flex-wrap items-center gap-2">
                      {p.linkedinUrl ? (
                        <a href={p.linkedinUrl} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 text-accent-text hover:underline">
                          <ExternalLink className="size-3.5" aria-hidden />
                          Profile
                        </a>
                      ) : null}
                      {p.profile ? <Chip tone="people">Summary</Chip> : null}
                      {!p.linkedinUrl && !p.profile ? <span className="text-muted">–</span> : null}
                    </span>
                  ),
                },
              }))}
            />
            {selected ? <PersonPanel companyId={c.id} person={selected} others={c.people.filter((o) => o.id !== selected.id)} closeHref={`${base}#people`} /> : null}
          </FoldCard>

        </div>

        <aside className="space-y-6">
          <FoldCard
            id="about"
            storageKey="company-about"
            title={`About ${c.name}`}
            icon={<Building2 />}
            actions={
              editAbout ? null : (
                <span className="flex flex-wrap items-center gap-2">
                  <form action={fillDetailsAction.bind(null, c.id)}>
                    <SubmitButton
                      title={`${ai["company-details"].name} runs a few web searches for this company's details (what they do, HQ, website, space, founded, size, ownership, CEO) and fills the empty ones; differences are listed for you to pick (uses your AI service)`}
                      lastRun={detailsRun}
                      variant="secondary"
                      icon={<Sparkles />}
                      disabled={!ai["company-details"].ready}
                      pending="Looking up…"
                    >
                      Fill details
                    </SubmitButton>
                  </form>
                  <ButtonLink title="Edit the company's details" href={`${base}?edit=about#about`} variant="secondary" icon={<Pencil className="size-4" />}>
                    Edit
                  </ButtonLink>
                </span>
              )
            }
          >
            {editAbout ? (
              <form action={updateCompanyAction.bind(null, c.id)} className="grid gap-4 sm:grid-cols-2 [&>*]:min-w-0">
                <Field label="Name" className="sm:col-span-2">
                  <input name="name" required maxLength={120} defaultValue={c.name} className={inputClass} autoComplete="off" />
                </Field>
                <Field label="Website" hint="optional">
                  <input name="website" type="text" inputMode="url" maxLength={500} defaultValue={c.website ?? ""} className={inputClass} placeholder="https://northwind.example" autoComplete="off" />
                </Field>
                <Field label="HQ" hint="headquarters; company research fills it while empty">
                  <input name="hq" maxLength={120} defaultValue={c.hq ?? ""} className={inputClass} placeholder="Austin, Texas, USA" autoComplete="off" />
                </Field>
                {(["summary", ...PAIRED_DETAIL_ORDER] as const).map((k) =>
                  k === "summary" ? (
                    <Field
                      key={k}
                      className="sm:col-span-2"
                      label={COMPANY_TEXT_DETAILS[k].label}
                      hint={`${COMPANY_TEXT_DETAILS[k].hint}; research fills it while empty`}
                    >
                      <textarea name={k} rows={3} maxLength={COMPANY_TEXT_DETAILS[k].max} defaultValue={c[k] ?? ""} className={inputClass} />
                    </Field>
                  ) : (
                    <Field
                      key={k}
                      className={k === "ownership" ? "sm:col-span-2" : undefined}
                      label={COMPANY_TEXT_DETAILS[k].label}
                      hint={COMPANY_TEXT_DETAILS[k].hint}
                    >
                      <input name={k} maxLength={COMPANY_TEXT_DETAILS[k].max} defaultValue={c[k] ?? ""} className={inputClass} autoComplete="off" />
                    </Field>
                  ),
                )}
                <details className="rounded-lg border border-line p-3 sm:col-span-2">
                  <summary className="cursor-pointer text-sm font-bold text-ink">Icon and color</summary>
                  <div className="mt-3">
                    <CompanyLookPicker company={c.name} initial={initialLook} names={{ icon: "companyIcon", color: "companyColor", touched: "companyLookSet" }} />
                  </div>
                </details>
                <Field label="Your notes" hint="encrypted here, never sent anywhere" className="sm:col-span-2">
                  <textarea
                    name="notes"
                    rows={8}
                    defaultValue={c.notes ?? ""}
                    className={inputClass}
                    placeholder="What a recruiter told you, people you know there, things to check…"
                  />
                </Field>
                <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
                  <SubmitButton title="Save the company's details" icon={<Save />} pending="Saving…">
                    Save company
                  </SubmitButton>
                  <ButtonLink title="Close without saving" href={`${base}#about`} variant="ghost" icon={<X className="size-4" />}>
                    Cancel
                  </ButtonLink>
                </div>
              </form>
            ) : (
              <dl className="grid grid-cols-2 gap-x-4 gap-y-4 text-sm [&>div]:min-w-0">
                {c.summary ? (
                  <div className="col-span-2">
                    <dt className="font-bold text-ink">{COMPANY_TEXT_DETAILS.summary.label}</dt>
                    <dd className="mt-0.5 text-ink">{c.summary}</dd>
                  </div>
                ) : null}
                <div>
                  <dt className="font-bold text-ink">HQ</dt>
                  <dd className="mt-0.5 flex items-start gap-1.5">
                    {c.hq ? (
                      <>
                        <MapPin className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden />
                        <span>{c.hq}</span>
                      </>
                    ) : (
                      <span className="text-muted">Not set</span>
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="font-bold text-ink">Website</dt>
                  <dd className="mt-0.5">
                    {c.website ? (
                      <a
                        href={c.website}
                        target="_blank"
                        rel="noopener noreferrer nofollow"
                        className="inline-flex items-center gap-1.5 break-all text-accent-text hover:underline"
                      >
                        <Globe className="size-4 shrink-0" aria-hidden />
                        {new URL(c.website).hostname.replace(/^www\./, "")}
                      </a>
                    ) : (
                      <span className="text-muted">Not set</span>
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="font-bold text-ink">Space</dt>
                  <dd className="mt-1 flex items-center gap-2">
                    <CompanyBadge look={c.look} label={c.look.space} />
                    {c.look.space}
                  </dd>
                </div>
                {PAIRED_DETAIL_ORDER.map((k) => (
                  <div key={k} className={k === "ownership" ? "col-span-2" : undefined}>
                    <dt className="font-bold text-ink">{COMPANY_TEXT_DETAILS[k].label}</dt>
                    <dd className="mt-0.5">{c[k] ? <span className="text-ink">{c[k]}</span> : <span className="text-muted">Not set</span>}</dd>
                  </div>
                ))}
                {!c.summary && !c.founded && !c.ceo ? (
                  <p className="col-span-2 text-xs text-muted">
                    Use <strong>Fill details</strong> and {ai["company-details"].name} looks these up and fills the empty ones; a fresh research brief fills them too. You can edit
                    any of them afterwards.
                  </p>
                ) : null}
                <div className="col-span-2">
                  <dt className="font-bold text-ink">
                    Your notes <span className="font-normal text-muted">encrypted here, never sent anywhere</span>
                  </dt>
                  <dd className="mt-1">
                    {c.notes ? <p className="whitespace-pre-wrap text-ink">{c.notes}</p> : <span className="text-muted">No notes yet. Use Edit to add some.</span>}
                  </dd>
                </div>
              </dl>
            )}
            {differences.length && found ? (
              <form action={applyResearchDetailsAction.bind(null, c.id)} className="mt-4 rounded-lg border border-line bg-surface-2 p-3 text-sm">
                <p className="flex items-start gap-2 text-ink">
                  <Sparkles className="mt-0.5 size-4 shrink-0 text-accent-text" aria-hidden />
                  <span>
                    Research on {dayFmt.format(found.at)} found {differences.length === 1 ? "a detail that differs" : "details that differ"} from yours. Tick
                    the ones to use; check them first.
                  </span>
                </p>
                <ul className="mt-2 space-y-1.5">
                  {differences.map((d) => (
                    <li key={d.key}>
                      <label className="flex items-start gap-2">
                        <input type="checkbox" name="use" value={d.key} className="mt-1 size-4 accent-[var(--accent)]" />
                        <span>
                          <span className="font-bold text-ink">{d.label}:</span> {d.found}
                          {d.current ? <span className="block text-xs text-muted">Yours: {d.current}</span> : null}
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
                <div className="mt-2">
                  <SubmitButton title="Replace your details with the ticked ones the research found" variant="secondary" icon={<Check />} pending="Saving…">
                    Use ticked details
                  </SubmitButton>
                </div>
              </form>
            ) : null}
          </FoldCard>

          {c.jobs.length === 0 ? (
            <CollapsibleCard title="Delete this company" icon={<Trash2 />}>
              <p className="mb-3 text-sm text-muted">Deletes the company, its people, notes, interview pack and research briefs. Questions that named it keep their text.</p>
              <form action={deleteCompanyAction.bind(null, c.id)}>
                <SubmitButton title="Delete this company; its jobs stay, without a company" variant="danger" icon={<Trash2 />} pending="Deleting…">
                  Delete {c.name}
                </SubmitButton>
              </form>
            </CollapsibleCard>
          ) : null}
        </aside>
      </div>

      <FoldCard
        id="pack"
        storageKey={`company-pack:${c.id}`}
        defaultOpen={false}
        title={`Interview pack${pack.items.length ? ` (${pack.items.length})` : ""}`}
        icon={<BookOpenCheck />}
        className="mt-6"
        summary={
          pack.items.length
            ? pack.items.map((i) => i.title).join(", ")
            : "The guide the company gives every candidate: add a PDF, links or text"
        }
        actions={
          <span className="flex flex-wrap items-center gap-2">
            {pack.items.length ? (
              <form action={assessPackAction.bind(null, c.id)}>
                <SubmitButton
                  title={
                    packReadable
                      ? `${ai["pack-highlights"].name} reads the text of this pack and pulls out the interview stages, what they look for, how to prepare and practical details (uses your AI service)`
                      : "Nothing in this pack has text to read yet: add a readable file or link, or paste the text"
                  }
                  lastRun={lastRunTitle(db, `pack-highlights:${c.id}`)}
                  variant="secondary"
                  icon={<Sparkles />}
                  disabled={!ai["pack-highlights"].ready || !packReadable}
                  pending="Reading…"
                >
                  AI Assessment
                </SubmitButton>
              </form>
            ) : null}
            {addPack ? (
              <ButtonLink title="Close the add content form" href={`${base}#pack`} variant="secondary" icon={<X className="size-4" />}>
                Close
              </ButtonLink>
            ) : (
              <ButtonLink title="Add documents, links or pasted text to this company's interview pack" href={`${base}?add=pack#pack`} variant="secondary" icon={<Plus className="size-4" />}>
                Add content
              </ButtonLink>
            )}
          </span>
        }
      >
        <div className="space-y-6">
          {addPack ? <AddToPackForm action={addToPackAction.bind(null, c.id)} /> : null}
          {pack.assessment ? <PackHighlightsView assessment={pack.assessment} /> : null}
          {pack.items.length ? (
            <div>
              <SectionLabel>Documents and links</SectionLabel>
              <PackViewer items={pack.items} readAgain={readPackLinkAgainAction.bind(null, c.id)} remove={deletePackItemAction.bind(null, c.id)} />
              {!ai["pack-highlights"].ready ? (
                <p className="mt-3 text-xs text-muted">
                  AI Assessment needs an AI service: connect one in{" "}
                  <Link href="/settings" className="underline">
                    Settings
                  </Link>
                  .
                </p>
              ) : null}
            </div>
          ) : addPack ? null : (
            <p className="text-sm text-muted">
              Nothing here yet. Many companies send every candidate a general guide to the company and its interviews. Add it once with{" "}
              <strong className="text-ink">Add content</strong> and it also shows in the Documents of every job here.
            </p>
          )}
        </div>
      </FoldCard>

      <FoldCard
        id="research"
        storageKey={`company-research:${c.id}`}
        defaultOpen={false}
        title="Research brief"
        icon={<Newspaper />}
        className="mt-6"
        summary={latest ? `Written ${dayFmt.format(latest.fetchedAt)}${latest.roleTitle ? ` for ${latest.roleTitle}` : ""}` : "No brief yet"}
      >
        <form action={writeBriefAction.bind(null, c.id)} className="mb-5 space-y-4">
          <DigDeeper
            controls={
              <>
                {r.roles.length ? (
                  <label className="block text-sm">
                    <span className="font-bold text-ink">For the role</span>
                    <select
                      name="role"
                      defaultValue={r.roles.some((x) => x.id === sp.role) ? sp.role : r.roles[0]?.id}
                      className={`mt-1.5 block ${selectClass}`}
                    >
                      <option value="">No particular role</option>
                      {r.roles.map((role) => (
                        <option key={role.id} value={role.id}>
                          {role.title}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
                <SubmitButton
                  title={`${researcher.name} searches the web and writes a short brief on this company, with any Dig deeper topics and phrase you picked, and fills empty About details (uses your AI service)`}
                  lastRun={researchRun}
                  icon={<Globe />}
                  variant={latest ? "secondary" : "primary"}
                  disabled={!researcher.ready}
                  pending="Searching the web and writing… (about a minute)"
                >
                  {latest ? "Write a fresh brief" : "Research on the web"}
                </SubmitButton>
              </>
            }
          >
            <p className="mb-3 text-sm text-muted">
              Pick up to {MAX_TOPICS} topics and type a phrase. <strong className="text-ink">Write a fresh brief</strong> includes them as extra sections;{" "}
              {latest ? (
                <>
                  <strong className="text-ink">Add to this brief</strong> researches only them and adds them to the brief below.
                </>
              ) : (
                "write a brief first to add to it later."
              )}
            </p>
            <div className="flex flex-wrap gap-2">
              {BRIEF_TOPIC_KEYS.map((t) => (
                <label key={t} title={`Also research ${BRIEF_TOPICS[t].ask}`} className="cursor-pointer">
                  <input type="checkbox" name="topic" value={t} className="peer sr-only" />
                  <span className="inline-flex items-center rounded-full border border-line px-3 py-1 text-xs font-bold text-text transition-colors peer-checked:border-accent peer-checked:bg-accent/15 peer-checked:text-accent-text peer-focus-visible:ring-2 peer-focus-visible:ring-accent hover:border-accent">
                    {BRIEF_TOPICS[t].label}
                  </span>
                </label>
              ))}
            </div>
            <label className="mt-3 block max-w-xl text-sm">
              <span className="font-bold text-ink">Or search for a phrase</span>
              <input
                name="phrase"
                maxLength={PHRASE_MAX}
                className={`mt-1.5 ${inputClass}`}
                placeholder="such as their SOC 2 audit, or the EMEA expansion"
                autoComplete="off"
              />
            </label>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              {latest ? (
                <SubmitButton
                  title={`${ai["research-more"].name} searches the web for the picked topics and phrase only, and adds them to this brief as new sections (uses your AI service)`}
                  lastRun={researchRun}
                  icon={<FilePlus2 />}
                  formAction={addToBriefAction.bind(null, c.id, latest.id)}
                  disabled={!ai["research-more"].ready}
                  pending="Searching and adding… (under a minute)"
                >
                  Add to this brief
                </SubmitButton>
              ) : null}
              <SubmitButton
                title={`${researcher.name} searches the web and writes a fresh brief on this company, including the picked topics and phrase (uses your AI service)`}
                lastRun={researchRun}
                icon={<Globe />}
                variant="secondary"
                disabled={!researcher.ready}
                pending="Searching the web and writing… (about a minute)"
              >
                {latest ? "Write a fresh brief with these" : "Research with these"}
              </SubmitButton>
            </div>
          </DigDeeper>
          <p className="max-w-3xl text-xs text-muted">
            What leaves this computer: only the company name, the role title and any topics and phrase you picked, sent to {researcher.name}, which runs up to{" "}
            {MAX_SEARCHES} web searches (a few more for extra topics). Nothing from your transcripts, answers, CV, profile, notes or people is sent.{" "}
            {researcher.name === "Claude"
              ? "Each brief costs about $0.05 in searches plus tokens, usually well under $0.50 in total on Opus."
              : `${researcher.name} bills the searches and tokens at its own prices.`}{" "}
            {!researcher.ready ? (
              <>
                Connect an AI service in{" "}
                <Link href="/settings" className="underline">
                  Settings
                </Link>{" "}
                first, or pick another online model for Company research there.
              </>
            ) : null}
          </p>
        </form>
        {latest ? (
          <>
            <p className="mb-3 text-xs text-muted">
              {dateFmt.format(latest.fetchedAt)}
              {latest.roleTitle ? ` · for ${latest.roleTitle}` : ""}
              {latest.searchCount !== null ? ` · ${latest.searchCount} searches` : ""}
              {latest.model ? ` · ${latest.model}` : ""}
            </p>
            {ageDays !== null && ageDays > 30 ? <Banner tone="warn">This brief is {ageDays} days old. Write a fresh one before the interview.</Banner> : null}
            <BriefSections
              markdown={latest.markdown}
              searchable
              additions={latest.additions.map((a) => ({ id: a.id, markdown: a.markdown, note: `Added ${dayFmt.format(a.createdAt)}` }))}
            />
            {latest.additions.length ? (
              <details className="mt-4">
                <summary className="cursor-pointer text-sm font-bold text-accent-text">Added research ({latest.additions.length})</summary>
                <ul className="mt-2 space-y-2 text-sm">
                  {latest.additions.map((a) => (
                    <li key={a.id} className="flex flex-wrap items-center gap-3">
                      <span className="text-ink">{a.asked.join(", ")}</span>
                      <span className="text-xs text-muted">
                        {dateFmt.format(a.createdAt)}
                        {a.searchCount !== null ? ` · ${a.searchCount} searches` : ""}
                      </span>
                      <form action={deleteBriefAdditionAction.bind(null, c.id, a.id)}>
                        <SubmitButton title="Remove these added sections from the brief" variant="danger" icon={<Trash2 />} pending="Removing…">
                          Remove
                        </SubmitButton>
                      </form>
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
            {latest.allSources.length ? (
              <details className="mt-5">
                <summary className="cursor-pointer text-sm font-bold text-accent-text">Sources ({latest.allSources.length})</summary>
                <ul className="mt-2 space-y-2 text-sm">
                  {latest.allSources.map((s) => (
                    <li key={s.url}>
                      <a href={s.url} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-start gap-1.5 text-accent-text hover:underline">
                        <ExternalLink className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                        <span>{s.title}</span>
                      </a>
                      <span className="block pl-5 text-xs text-muted">
                        {new URL(s.url).hostname}
                        {s.cited ? " · cited in the brief" : " · found in a search"}
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
            <form action={deleteBriefAction.bind(null, c.id, latest.id)} className="mt-5">
              <SubmitButton title="Delete this research brief" variant="danger" icon={<Trash2 />} pending="Deleting…">
                Delete this brief
              </SubmitButton>
            </form>
          </>
        ) : (
          <div className="rounded-xl border border-dashed border-line-2 p-8 text-center text-sm text-muted">No brief yet.</div>
        )}
        {older.length ? (
          <details className="mt-6">
            <summary className="cursor-pointer text-sm font-bold text-accent-text">Earlier briefs ({older.length})</summary>
            <div className="mt-3 space-y-4">
              {older.map((b) => (
                <Card key={b.id} title={dateFmt.format(b.fetchedAt)}>
                  <BriefSections
                    markdown={b.markdown}
                    prefix={`brief-${b.id.slice(0, 8)}`}
                    additions={b.additions.map((a) => ({ id: a.id, markdown: a.markdown, note: `Added ${dayFmt.format(a.createdAt)}` }))}
                  />
                </Card>
              ))}
            </div>
          </details>
        ) : null}
      </FoldCard>
    </>
  );
}

function PackBanner({ result, skipped }: { result: string; skipped: number }) {
  const already = skipped ? ` ${skipped === 1 ? "1 was" : `${skipped} were`} already in the pack.` : "";
  if (result === "assessed") return <Banner tone="ok">Highlights ready under Interview pack.</Banner>;
  if (result === "read") return <Banner tone="ok">Link read again.</Banner>;
  if (result === "deleted") return <Banner tone="ok">Removed from the interview pack.</Banner>;
  const n = Number(result);
  if (!Number.isInteger(n) || n < 0) return null;
  if (n === 0) return <Banner tone="info">Nothing new to add.{already}</Banner>;
  return (
    <Banner tone="ok">
      Added {n === 1 ? "1 item" : `${n} items`} to the interview pack.{already} It also shows in the Documents of each job here.
    </Banner>
  );
}

function AddToPackForm({ action }: { action: (form: FormData) => Promise<void> }) {
  return (
    <form action={action} className="grid gap-4 rounded-lg border border-line bg-surface-2 p-4 lg:grid-cols-3">
      <Field label="Documents" hint="20 MB in all">
        <input name="files" type="file" multiple className="w-full text-sm file:mr-3 file:min-h-11 file:rounded-md file:border file:border-line-2 file:bg-surface file:px-4 file:font-bold file:text-ink" />
        <span className="mt-1.5 block text-xs text-muted">PDFs and pictures open here. Word, HTML and text files show as text. Any other file is kept to download.</span>
      </Field>
      <Field label="Links" hint="one per line">
        <textarea name="links" rows={4} className={inputClass} placeholder="https://northwind.example/interviewing" autoComplete="off" />
        <span className="mt-1.5 block text-xs text-muted">Each page is read from this computer when you add it.</span>
      </Field>
      <Field label="Or paste text" hint="such as a recruiter's email">
        <textarea name="text" rows={4} className={inputClass} />
      </Field>
      <Field label="Title" hint="optional, used when you add one thing" className="lg:col-span-2">
        <input name="title" maxLength={200} className={inputClass} placeholder="Candidate guide" autoComplete="off" />
      </Field>
      <div className="flex items-end">
        <SubmitButton title="Encrypt the files and save everything in this company's interview pack" icon={<Plus />} pending="Adding…">
          Add to pack
        </SubmitButton>
      </div>
    </form>
  );
}

/** The person picked in the People table: their interviews, details, LinkedIn summary, merge and remove. */
function PersonPanel({ companyId, person: p, others, closeHref }: { companyId: string; person: PersonView; others: PersonView[]; closeHref: string }) {
  const subline = [p.title, p.interviewRole, p.team].filter(Boolean).join(" · ");
  return (
    <section id={`person-${p.id}`} aria-label={p.name} className="scroll-mt-4 border-t-2 border-accent bg-surface-2/60">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-5 py-3">
        <IdCard className="size-5 text-accent-text" aria-hidden />
        <span className="text-base font-bold text-ink">{p.name}</span>
        {subline ? <span className="text-sm text-muted">{subline}</span> : null}
        <span className="flex-1" />
        <ButtonLink title="Close this person's card" href={closeHref} variant="ghost" icon={<X className="size-4" />}>
          Close
        </ButtonLink>
      </div>
      <div className="space-y-5 p-5">
        {p.rounds.length ? (
          <div>
            <SectionLabel>Interviews</SectionLabel>
            <ul className="space-y-1 text-sm">
              {p.rounds.map((r) => (
                <li key={r.roundId}>
                  <Link href={`/jobs/${r.roleId}/interview/${r.roundId}`} className={linkClass}>
                    {r.name}
                  </Link>{" "}
                  <span className="text-muted">
                    · {formatDate(r.date, true)} ·{" "}
                    <Link href={`/jobs/${r.roleId}`} className="hover:text-accent-text hover:underline">
                      {r.roleTitle}
                    </Link>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {p.questionsAsked ? (
          <p className="text-sm">
            <Link href={`/questions?interviewer=${encodeURIComponent(p.id)}`} className="font-semibold text-accent-text underline">
              {p.questionsAsked === 1 ? "1 question" : `${p.questionsAsked} questions`} they asked, in the Question bank
            </Link>
          </p>
        ) : null}

        <PersonShared companyId={companyId} personId={p.id} name={p.name} details={p.details} />

        <form action={updatePersonAction.bind(null, companyId, p.id)} className="space-y-4">
          <PersonFields
            rolesListId={ROLES_LIST_ID}
            defaults={{ name: p.name, title: p.title, interviewRole: p.interviewRole, team: p.team, linkedinUrl: p.linkedinUrl, notes: p.notes }}
          />
          <SubmitButton title="Save this person's details" icon={<Save />} variant="secondary" pending="Saving…">
            Save person
          </SubmitButton>
        </form>

        <div className="rounded-lg border border-line p-3">
          <p className="flex items-center gap-2 text-sm font-bold text-ink">
            <IdCard className="size-4 text-accent-text" aria-hidden />
            LinkedIn summary
            {p.linkedinUrl ? (
              <a href={p.linkedinUrl} target="_blank" rel="noopener noreferrer nofollow" className="ml-auto inline-flex items-center gap-1 text-xs font-semibold text-accent-text underline">
                <ExternalLink className="size-3.5" aria-hidden />
                Open profile
              </a>
            ) : null}
          </p>
          {p.profile ? (
            <div className="mt-2 space-y-2 text-sm">
              <p className="font-semibold text-ink">{p.profile.headline}</p>
              <p className="text-muted">{p.profile.summary}</p>
              {p.profile.roles.length ? (
                <ul className="list-disc pl-5 text-muted">
                  {p.profile.roles.slice(0, 5).map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
              ) : null}
              <form action={removePersonProfileAction.bind(null, companyId, p.id)}>
                <SubmitButton title="Remove the summary read from their LinkedIn PDF" variant="danger" icon={<Trash2 />} pending="Removing…">
                  Remove summary
                </SubmitButton>
              </form>
            </div>
          ) : (
            <p className="mt-1 text-xs text-muted">
              On their LinkedIn profile, choose More, then Save to PDF, and upload it here. The AI reads it into a short summary with contact
              details removed first; the PDF is not kept.
            </p>
          )}
          <form action={importPersonProfileAction.bind(null, companyId, p.id)} className="mt-3 flex flex-wrap items-center gap-3">
            <input name="pdf" type="file" accept=".pdf,application/pdf" required className="text-sm" aria-label={`LinkedIn PDF for ${p.name}`} />
            <SubmitButton
              lastRun={aiLastRun(`interviewer-profile:person:${p.id}`)}
              title="Read their LinkedIn Save to PDF file into a short summary (uses your AI service)"
              variant="secondary"
              icon={<FileUp />}
              pending="Reading…"
            >
              {p.profile ? "Replace from PDF" : "Read PDF"}
            </SubmitButton>
          </form>
        </div>

        <div className="flex flex-wrap items-end gap-4 border-t border-line pt-4">
          {others.length ? (
            <form action={mergePersonAction.bind(null, companyId, p.id)} className="flex flex-wrap items-end gap-2">
              <label className="block text-sm">
                <span className="font-bold text-ink">Same person as</span>
                <select name="into" required defaultValue="" className={`mt-1.5 block ${selectClass}`}>
                  <option value="" disabled>
                    Choose…
                  </option>
                  {others.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
              </label>
              <SubmitButton title="Merge this person into the existing one and keep their interviews" variant="secondary" icon={<GitMerge />} pending="Merging…">
                Merge into them
              </SubmitButton>
            </form>
          ) : null}
          <details className="ml-auto">
            <summary title="Remove this person from the company, after a check" className="cursor-pointer list-none text-sm font-semibold text-danger [&::-webkit-details-marker]:hidden">
              <span className="inline-flex items-center gap-1">
                <Trash2 className="size-4" aria-hidden />
                Remove {p.name}
              </span>
            </summary>
            <form action={deletePersonAction.bind(null, companyId, p.id)} className="mt-2 max-w-xs space-y-2">
              <p className="text-xs text-muted">They leave every interview they were in; questions they asked keep their text but lose &ldquo;Asked by&rdquo;.</p>
              <SubmitButton title="Remove this person from the company" variant="danger" icon={<Trash2 />} pending="Removing…">
                Yes, remove
              </SubmitButton>
            </form>
          </details>
        </div>
      </div>
    </section>
  );
}
