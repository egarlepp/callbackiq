import {
  AudioLines,
  Building2,
  ClipboardList,
  ExternalLink,
  FileText,
  FileUp,
  FileUser,
  FolderOpen,
  Globe,
  ImageIcon,
  Layers,
  Link2,
  NotebookText,
  Paperclip,
  Pencil,
  Plus,
  Save,
  StickyNote,
  Trash2,
  Upload,
} from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { AttachSheetForm } from "@/components/attach-sheet-form";
import type { ReaderDocument } from "@/components/document-reader";
import { FoldCard } from "@/components/fold-card";
import { importStatusLabel, importTypeLabel } from "@/components/import-status";
import { toDocument } from "@/components/pack-document";
import { PeoplePicker } from "@/components/people-picker";
import { PostingActions } from "@/components/posting-actions";
import { PostingView } from "@/components/posting-view";
import { ImportNotice, OpenInTab } from "@/components/sheet-original";
import { SHEET_SCREEN_CSS, SheetView } from "@/components/sheet-view";
import { SubmitButton } from "@/components/submit-button";
import { ButtonLink, Field, inputClass, selectClass } from "@/components/ui";
import { inlineFile } from "@/lib/app/inline-file";
import { MODE_SHORT, opensAsFile } from "@/lib/cheatsheet/model";
import { JOB_FILE_KINDS } from "@/lib/db/schema";
import { ADD_FILE, ADD_LINK, ATTACH_SHEET, CV_ITEM, JD_ITEM } from "@/lib/jobs/artifact-item";
import { formatDate } from "@/lib/jobs/calendar";
import { fileTypeOf, importTypeOf, LINK_TYPE, SHEET_TYPE, TEXT_TYPE } from "@/lib/jobs/file-type";
import { JOB_FILE_KIND_LABELS } from "@/lib/jobs/labels";
import { parsePosting } from "@/lib/jobs/posting";
import { companyHref, linkHost, sourceHref } from "@/lib/links";
import type { AttachedSheetView, SheetIndexRow } from "@/lib/services/cheat-sheets";
import type { PackItemView } from "@/lib/services/company-pack";
import type { JobLinkView } from "@/lib/services/job-links";
import { JOB_FILE_PEOPLE_MAX, type JobFileView, type JobProject } from "@/lib/services/jobs";
import type { CvOption } from "@/lib/services/profile-imports";
import type { DeletePreview } from "@/lib/services/source-delete";
import { postingNeedsOrganizing } from "@/lib/services/targeting";
import {
  addJobFileAction,
  addJobLinkAction,
  attachJobDescriptionAction,
  deleteJobFileAction,
  deleteJobLinkAction,
  setJobCvAction,
  setJobFileLinksAction,
  updateJobLinkAction,
} from "../actions";
import { AddArtifactMenu, ArtifactBrowser, type ArtifactChip, type ArtifactGroup, type ArtifactRow } from "./artifact-browser";
import { ExtractButton, ImportManage, StatusChip, type JobImport } from "./job-imports";

/*
 * The job page's Artifacts tab: every document, link, import and cheat sheet
 * kept with the job, listed by kind with its file type, and read beside the
 * list (ArtifactBrowser). This file turns each into a row, with the forms
 * that change it.
 */

export interface ArtifactStep {
  id: string;
  number: number;
  name: string;
  interview: { id: string } | null;
}

interface Person {
  id: string;
  name: string;
  role: string | null;
}

export interface ArtifactsTabProps {
  job: JobProject;
  pack: readonly PackItemView[];
  cvs: readonly CvOption[];
  links: readonly JobLinkView[];
  previews: ReadonlyMap<string, DeletePreview>;
  sheetRows: readonly SheetIndexRow[];
  /** The sheets themselves, by id. */
  sheets: ReadonlyMap<string, AttachedSheetView>;
  /** The job's role profile as one line, or null when it has none or it is not saved yet. */
  structure: string | null;
  steps: readonly ArtifactStep[];
  people: readonly Person[];
  hasKey: boolean;
  today: string;
  /** The item the link into the page asked for. */
  initial: string | null;
  /** Preselects the attach form's "Tie it to", such as "step:<id>". */
  tie?: string;
}

const dateFmt = new Intl.DateTimeFormat("en-US", { dateStyle: "medium" });
const sizeLabel = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);
const line = (...parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join(" · ");
const count = (n: number, one: string, many = `${one}s`) => (n ? `${n} ${n === 1 ? one : many}` : null);
const COMPANY_CHIP: ArtifactChip = { label: "Company", tone: "company", title: "The same for every job at this company" };

/** Everything the tab counts: what exists, not what could be added. */
export function countArtifacts(p: Pick<ArtifactsTabProps, "job" | "pack" | "links" | "sheetRows">): number {
  const { job } = p;
  return (
    [job.cv, job.jobDescription, job.roleUrl, job.companyUrl].filter(Boolean).length +
    job.files.length +
    p.pack.length +
    p.links.length +
    job.sources.length +
    p.sheetRows.filter((r) => r.sheet).length
  );
}

export function ArtifactsTab(p: ArtifactsTabProps) {
  const { job } = p;
  const linkCount = p.links.length + p.pack.filter((i) => i.kind === "link").length + (job.roleUrl ? 1 : 0) + (job.companyUrl ? 1 : 0);
  const letters = job.files.filter((f) => f.kind === "cover_letter").length;
  const importHref = `/import?job=${encodeURIComponent(job.id)}`;

  const groups: ArtifactGroup[] = [
    {
      key: "documents",
      anchor: "documents",
      title: "Documents",
      icon: <FolderOpen />,
      rows: documentRows(p),
      empty: "No documents yet.",
      add: {
        key: ADD_FILE,
        label: "Add a file",
        title: "Add a cover letter, an offer letter or any other file to this job",
        heading: "Add a file",
        form: <AddFileForm {...p} hasLetter={letters > 0} />,
      },
    },
    {
      key: "links",
      anchor: "links",
      title: "Links",
      icon: <Link2 />,
      rows: linkRows(p),
      empty: "Keep web pages for this job here: a team blog, an interviewer's talk, the product docs.",
      add: {
        key: ADD_LINK,
        label: "Add a link",
        title: "Keep a web page with this job",
        heading: "Add a link",
        form: (
          <form action={addJobLinkAction.bind(null, job.id)} className="space-y-4">
            <LinkFields steps={p.steps} />
            <SubmitButton title="Save this link with the job; its site is asked once whether the page may open here" icon={<Link2 />} pending="Saving…">
              Add link
            </SubmitButton>
          </form>
        ),
      },
    },
    {
      key: "imports",
      anchor: "imports",
      title: "Transcripts and notes",
      icon: <FileText />,
      rows: job.sources.map((s) => importRow(s, p)),
      empty: "Nothing imported for this job yet.",
      add: { href: importHref, label: "Import a transcript or recording", title: "Import a transcript, notes or a recording for this job" },
    },
    {
      key: "sheets",
      anchor: "cheat-sheets",
      title: "Cheat sheets",
      icon: <ClipboardList />,
      // An interview whose round has a sheet attached is not waiting for one.
      rows: sheetsInOrder(p.sheetRows.filter((r) => !r.roundSheet), p.today).map((r) => sheetRow(r, p)),
      empty: "Add an interview and build its sheet here, or attach one you already have.",
      add: {
        key: ATTACH_SHEET,
        label: "Attach a sheet you already have",
        title: "Attach a cheat sheet you already have to a round, an interview or the job",
        heading: "Attach a sheet you already have",
        form: (
          <AttachSheetForm
            tie={{
              kind: "job",
              roleId: job.id,
              company: job.company,
              rounds: job.rounds.map((r) => ({ id: r.id, name: r.name, date: r.date, hasSheet: p.sheetRows.some((x) => x.sheet && x.roundId === r.id) })),
              steps: p.steps.map((s) => {
                const interview = job.rounds.find((r) => r.id === s.interview?.id);
                return { id: s.id, number: s.number, name: s.name, interview: interview?.name ?? null, date: interview?.date ?? null };
              }),
              initial: p.tie,
            }}
            back={`/jobs/${job.id}?attach=1#cheat-sheets`}
          />
        ),
      },
    },
  ];

  return (
    <FoldCard
      id="files"
      storageKey="job-artifacts"
      title="Artifacts"
      icon={<FolderOpen />}
      padded={false}
      className="scroll-mt-4"
      actions={
        <>
          <Link
            href={`/jobs/${job.id}/sheet-profile`}
            title="Set the role, industry and level this job's cheat sheets are written for"
            className="inline-flex items-center gap-1.5 text-sm font-bold text-accent-text hover:underline"
          >
            <Layers className="size-4" aria-hidden />
            {p.structure ? `Structure: ${p.structure}` : "Set the structure by role"}
          </Link>
          <Link href="/cheat-sheets" title="Open the cheat sheets of every job" className="inline-flex items-center gap-1.5 text-sm font-bold text-accent-text hover:underline">
            <ClipboardList className="size-4" aria-hidden />
            All cheat sheets
          </Link>
          <AddArtifactMenu
            choices={[
              { href: `#${ADD_FILE}`, label: "A file", title: "Add a cover letter, an offer letter or any other file", icon: <FileUp /> },
              { href: `#${ADD_LINK}`, label: "A link", title: "Keep a web page with this job", icon: <Link2 /> },
              { href: importHref, label: "A transcript or recording", title: "Import a transcript, notes or a recording for this job", icon: <Upload /> },
              { href: `#${ATTACH_SHEET}`, label: "A cheat sheet you have", title: "Attach a cheat sheet to a round, an interview or the job", icon: <ClipboardList /> },
            ]}
          />
        </>
      }
      summary={line(
        job.cv ? `CV: ${job.cv.title}` : "No CV picked",
        job.jobDescription ? "Job description" : "No job description",
        count(letters, "cover letter"),
        count(job.files.length - letters, "other file"),
        p.pack.length > 0 && "interview pack",
        count(linkCount, "link"),
        count(job.sources.length, "import"),
        count(p.sheetRows.filter((r) => r.sheet).length, "cheat sheet"),
      )}
    >
      <style>{SHEET_SCREEN_CSS}</style>
      <ArtifactBrowser groups={groups} initial={p.initial} />
    </FoldCard>
  );
}

function stepChip(steps: readonly ArtifactStep[], roleId: string, stepId: string | null | undefined): ArtifactChip[] {
  const step = stepId ? steps.find((s) => s.id === stepId) : undefined;
  return step ? [{ label: `R${step.number}`, tone: "round", title: `Round ${step.number}: ${step.name}`, href: `/jobs/${roleId}?step=${step.id}#rounds` }] : [];
}

const fileHref = (roleId: string, fileId: string) => `/api/jobs/${roleId}/files/${fileId}`;

/** A stored file as the reader takes it: the file itself when a browser can show it, else the text read from it. */
function storedFile(title: string, href: string, fileName: string, hasText: boolean): ReaderDocument {
  const inline = inlineFile(fileName);
  return {
    title,
    view: inline?.view ?? (hasText ? "text" : "none"),
    file: { name: fileName, href },
    text: hasText ? { href: `${href}?text=1` } : null,
    markdown: /\.(md|markdown)$/i.test(fileName),
    note: "This type of file cannot be shown here. Download it to open it.",
  };
}

// ── Documents ───────────────────────────────────────────────────────────────

function documentRows(p: ArtifactsTabProps): ArtifactRow[] {
  const byKind = [...p.job.files].sort((a, b) => Number(b.kind === "cover_letter") - Number(a.kind === "cover_letter"));
  return [...packRows(p, false), cvRow(p), postingRow(p), ...byKind.map((f) => fileRow(f, p))];
}

function packRows({ job, pack }: ArtifactsTabProps, links: boolean): ArtifactRow[] {
  const companyId = job.companyId;
  if (!companyId) return [];
  return pack
    .filter((i) => (i.kind === "link") === links)
    .map((item, n) => ({
      key: `pack-${item.id}`,
      anchor: !links && n === 0 ? "interview-pack" : undefined,
      title: item.title,
      meta: line(item.url ? linkHost(item.url) : "Interview pack", item.sizeBytes !== null && sizeLabel(item.sizeBytes), `added ${dateFmt.format(item.createdAt)}`),
      icon: links ? <Globe /> : item.view === "image" ? <ImageIcon /> : item.kind === "text" ? <StickyNote /> : <FileText />,
      type: links ? LINK_TYPE : item.kind === "text" ? TEXT_TYPE : fileTypeOf(item.fileName),
      chips: [COMPANY_CHIP],
      doc: toDocument(item),
      actions: (
        <ButtonLink href={`${companyHref(companyId)}#pack`} variant="secondary" icon={<Building2 />} title={`Edit the interview pack on ${job.company ?? "the company"}'s page`}>
          Open on company page
        </ButtonLink>
      ),
    }));
}

function cvRow({ job, cvs }: ArtifactsTabProps): ArtifactRow {
  const { cv } = job;
  const forms = (
    <div className="space-y-3 border-t border-line pt-4">
      {cvs.length ? (
        <form action={setJobCvAction.bind(null, job.id)} className="flex flex-wrap items-end gap-3">
          <Field label="CV sent for this job">
            <select name="cvDocId" defaultValue={cv?.docId ?? ""} className={selectClass}>
              <option value="">None</option>
              {cvs.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title} ({dateFmt.format(c.createdAt)})
                </option>
              ))}
            </select>
          </Field>
          <SubmitButton title="Save which CV you sent for this job" icon={<Save />} variant="secondary" pending="Saving…">
            Save CV
          </SubmitButton>
        </form>
      ) : null}
      <Link href="/profile#cv" title="Open your CVs on the Profile page" className="inline-flex items-center gap-1.5 text-sm font-semibold text-accent-text hover:underline">
        <FileUp className="size-4" aria-hidden />
        {cvs.length ? "Upload or replace a CV on your Profile" : "Upload your CV on your Profile"}
      </Link>
    </div>
  );
  const base = { key: CV_ITEM, anchor: "job-cv", icon: <FileUser />, chips: [], forms };
  if (!cv)
    return {
      ...base,
      title: "CV sent for this job",
      meta: cvs.length ? "Not picked yet" : "No CV uploaded yet",
      type: null,
      missing: true,
      body: <p className="text-sm text-muted">Pick the CV you sent, so you reread the right one before each interview.</p>,
    };
  return {
    ...base,
    title: cv.title,
    meta: line("CV sent for this job", `uploaded ${dateFmt.format(cv.createdAt)}`),
    type: cv.fileName ? fileTypeOf(cv.fileName) : TEXT_TYPE,
    ...(cv.fileId && cv.fileName
      ? { doc: storedFile(cv.title, fileHref(job.id, cv.fileId), cv.fileName, true) }
      : { body: <p className="text-sm text-muted">This CV has no file. Its facts are on your Profile.</p> }),
  };
}

function postingRow({ job }: ArtifactsTabProps): ArtifactRow {
  const jd = job.jobDescription;
  const form = (
    <form action={attachJobDescriptionAction.bind(null, job.id)} className="mt-3 space-y-3">
      <Field label="File" hint=".txt, .md, .docx or .pdf">
        <input name="file" type="file" accept=".txt,.md,.markdown,.docx,.pdf" className="text-sm" />
      </Field>
      <Field label="Or paste it">
        <textarea name="text" rows={5} className={inputClass} />
      </Field>
      <SubmitButton title="Encrypt and save the job description" icon={<Upload />} variant="secondary" pending="Encrypting…">
        Save job description
      </SubmitButton>
    </form>
  );
  const base = { key: JD_ITEM, title: "Job description", icon: <FileText />, chips: [] };
  if (!jd) return { ...base, meta: "Not added yet", type: null, missing: true, body: form };
  return {
    ...base,
    meta: line(jd.fileName ?? "Pasted", jd.analyzedAt ? `analyzed, ${jd.competencies} competencies` : "not analyzed yet"),
    type: jd.fileName ? fileTypeOf(jd.fileName) : TEXT_TYPE,
    actions: (
      <PostingActions
        roleId={job.id}
        originalName={jd.fileName}
        originalHref={jd.fileId ? `${fileHref(job.id, jd.fileId)}?download=1` : null}
        needsOrganizing={postingNeedsOrganizing(jd.text)}
        returnTo="job"
      />
    ),
    body: jd.text ? (
      <PostingView blocks={parsePosting(jd.text)} className="max-h-[80vh] overflow-y-auto rounded-lg border border-line p-5" />
    ) : (
      <p className="text-sm text-muted">There is no text to show.</p>
    ),
    forms: <Fold label="Replace it">{form}</Fold>,
  };
}

function fileRow(f: JobFileView, { job, steps, people }: ArtifactsTabProps): ArtifactRow {
  const kind = JOB_FILE_KIND_LABELS[f.kind];
  return {
    key: `file-${f.id}`,
    title: f.title,
    meta: line(f.kind !== "other" && f.title !== kind && kind, f.sizeBytes !== null && sizeLabel(f.sizeBytes), `added ${dateFmt.format(f.createdAt)}`),
    icon: inlineFile(f.fileName ?? "")?.view === "image" ? <ImageIcon /> : <FileText />,
    type: fileTypeOf(f.fileName, f.mimeType),
    chips: [...stepChip(steps, job.id, f.step?.id), ...f.people.map((x): ArtifactChip => ({ label: x.name, tone: "people", openOnly: true }))],
    doc:
      f.fileId && f.fileName
        ? storedFile(f.title, fileHref(job.id, f.fileId), f.fileName, Boolean(f.text))
        : { title: f.title, view: f.text ? "text" : "none", text: f.text ? { body: f.text } : null },
    actions: (
      <form action={deleteJobFileAction.bind(null, job.id, f.id)}>
        <SubmitButton title={`Delete ${f.title}`} variant="danger" icon={<Trash2 />} pending="Deleting…">
          Delete
        </SubmitButton>
      </form>
    ),
    forms:
      steps.length || people.length ? (
        <Fold label={f.step || f.people.length ? "Change round or people" : "Align to a round or people"}>
          <form action={setJobFileLinksAction.bind(null, job.id, f.id)} className="mt-3 space-y-3">
            <FileLinkFields steps={steps} people={people} stepId={f.step?.id ?? null} personIds={f.people.map((x) => x.id)} />
            <SubmitButton title={`Save the round and people for ${f.title}`} icon={<Save />} variant="secondary" pending="Saving…">
              Save
            </SubmitButton>
          </form>
        </Fold>
      ) : null,
  };
}

function AddFileForm({ job, steps, people, hasLetter }: ArtifactsTabProps & { hasLetter: boolean }) {
  return (
    <form action={addJobFileAction.bind(null, job.id)} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="What is it?">
          <select name="kind" defaultValue={hasLetter ? "other" : "cover_letter"} className={`${selectClass} w-full`}>
            {JOB_FILE_KINDS.map((k) => (
              <option key={k} value={k}>
                {JOB_FILE_KIND_LABELS[k]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Title" hint="optional">
          <input name="title" maxLength={200} className={inputClass} placeholder="Offer letter, recruiter email…" />
        </Field>
      </div>
      {steps.length || people.length ? <FileLinkFields steps={steps} people={people} stepId={null} personIds={[]} /> : null}
      <Field label="File" hint="cover letters: .txt, .md, .docx or .pdf; anything else: any type">
        <input name="file" type="file" className="text-sm" />
      </Field>
      <Field label="Or paste the text">
        <textarea name="text" rows={5} className={inputClass} />
      </Field>
      <SubmitButton title="Encrypt the file and attach it to this job" icon={<FileUp />} pending="Encrypting…">
        Add file
      </SubmitButton>
    </form>
  );
}

// ── Links ───────────────────────────────────────────────────────────────────

const LINK_NOTE = "Only the address and your note are kept here, not the page.";

function linkRows(p: ArtifactsTabProps): ArtifactRow[] {
  const { job } = p;
  const own = (key: string, title: string, url: string, meta: string, icon: ReactNode): ArtifactRow => ({
    key,
    title,
    meta: line(linkHost(url), meta),
    icon,
    type: LINK_TYPE,
    chips: [],
    doc: { title, view: "link", link: { url, frameable: null }, note: LINK_NOTE },
    forms: (
      <Link href={`/jobs/${job.id}?tab=about#details`} title="Change this address in the job's details" className="inline-flex items-center gap-1.5 text-sm font-semibold text-accent-text hover:underline">
        <Pencil className="size-4" aria-hidden />
        Change it in the job&apos;s details
      </Link>
    ),
  });
  return [
    ...(job.roleUrl ? [own("posting-link", "Job posting", job.roleUrl, "from the job's details", <Globe key="i" />)] : []),
    ...(job.companyUrl ? [own("company-link", `${job.company ?? "Company"} website`, job.companyUrl, "from the job's details", <Building2 key="i" />)] : []),
    ...packRows(p, true),
    ...p.links.map((l) => jobLinkRow(l, p)),
  ];
}

function jobLinkRow(l: JobLinkView, { job, steps }: ArtifactsTabProps): ArtifactRow {
  return {
    key: `link-${l.id}`,
    title: l.title,
    meta: line(linkHost(l.url), `added ${dateFmt.format(l.createdAt)}`),
    icon: <Globe />,
    type: LINK_TYPE,
    chips: stepChip(steps, job.id, l.stepId),
    doc: { title: l.title, view: "link", link: { url: l.url, frameable: l.frameable }, note: LINK_NOTE },
    actions: (
      <form action={deleteJobLinkAction.bind(null, job.id, l.id)}>
        <SubmitButton title={`Delete the link ${l.title} from this job`} variant="danger" icon={<Trash2 />} pending="Deleting…">
          Delete
        </SubmitButton>
      </form>
    ),
    lead: l.note ? (
      <p className="flex items-start gap-2 rounded-lg bg-surface-2 px-4 py-3 text-sm whitespace-pre-wrap text-text">
        <StickyNote className="mt-0.5 size-4 shrink-0 text-accent-text" aria-hidden />
        <span>
          <span className="font-bold text-ink">Your note: </span>
          {l.note}
        </span>
      </p>
    ) : null,
    forms: (
      <Fold label="Edit the link, note or round">
        <form action={updateJobLinkAction.bind(null, job.id, l.id)} className="mt-3 space-y-4">
          <LinkFields steps={steps} link={l} />
          <SubmitButton title={`Save your changes to ${l.title}`} icon={<Save />} variant="secondary" pending="Saving…">
            Save link
          </SubmitButton>
        </form>
      </Fold>
    ),
  };
}

function LinkFields({ steps, link }: { steps: readonly ArtifactStep[]; link?: JobLinkView }) {
  return (
    <>
      <Field label="Web address">
        <input name="url" type="text" inputMode="url" required maxLength={2000} defaultValue={link?.url} placeholder="https://" className={inputClass} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Title" hint="optional; the address if blank">
          <input name="title" maxLength={200} defaultValue={link?.title} placeholder="Engineering blog, product docs…" className={inputClass} />
        </Field>
        <StepField steps={steps} stepId={link?.stepId ?? null} />
      </div>
      <Field label="Your note" hint="optional">
        <textarea name="note" rows={2} maxLength={1000} defaultValue={link?.note ?? ""} placeholder="Why it matters for this job" className={inputClass} />
      </Field>
    </>
  );
}

// ── Transcripts and notes ───────────────────────────────────────────────────

function importRow(item: JobImport, { job, steps, previews, hasKey }: ArtifactsTabProps): ArtifactRow {
  const interview = item.roundId ? job.rounds.find((r) => r.id === item.roundId)?.name : null;
  const step = item.roundId ? steps.find((s) => s.interview?.id === item.roundId) : undefined;
  return {
    key: `import-${item.id}`,
    title: item.title,
    meta: line(
      interview ?? "No interview",
      item.interviewDate ? formatDate(item.interviewDate) : dateFmt.format(item.createdAt),
      importTypeLabel(item.kind, item.format),
      importStatusLabel(item.status, item.questions),
    ),
    icon: item.format === "audio" ? <AudioLines /> : item.kind === "notes" ? <NotebookText /> : <FileText />,
    type: importTypeOf(item.format, item.fileName, item.mimeType),
    chips: stepChip(steps, job.id, step?.id),
    doc: {
      title: item.title,
      view: item.hasText ? "text" : "none",
      text: item.hasText ? { href: `/api/jobs/${job.id}/imports/${item.id}` } : null,
      markdown: item.hasSpeakers || item.format === "markdown",
      note: "There is no text yet. Open the import to see how it is going.",
    },
    actions: (
      <>
        <ExtractButton item={item} hasKey={hasKey} />
        <ButtonLink href={sourceHref(item.id)} variant="secondary" icon={<ExternalLink />} title="Open this import's page: who said what, its questions and its recording">
          Open the import
        </ButtonLink>
      </>
    ),
    // The line above already says "In the bank"; an import that still waits, or failed, stands out.
    lead:
      item.status === "reviewed" ? undefined : (
        <div>
          <StatusChip item={item} />
        </div>
      ),
    forms: (
      <Fold label="Move, unlink or delete">
        <div className="mt-3 space-y-3">
          <ImportManage roleId={job.id} item={item} preview={previews.get(item.id)} />
        </div>
      </Fold>
    ),
  };
}

// ── Cheat sheets ────────────────────────────────────────────────────────────

/** Upcoming first, the soonest at the top, then past ones, newest first. */
function sheetsInOrder(rows: readonly SheetIndexRow[], today: string): SheetIndexRow[] {
  return [...rows.filter((r) => r.date >= today).reverse(), ...rows.filter((r) => r.date < today)];
}

function sheetRow(r: SheetIndexRow, { job, steps, sheets, sheetRows, today }: ArtifactsTabProps): ArtifactRow {
  const sheet = r.sheetId ? sheets.get(r.sheetId) : undefined;
  const place = r.sheetName && r.sheetName !== r.name ? r.name : r.step ? null : r.roundId ? "Not in the rounds" : r.roleId ? "The whole job" : "Any job at the company";
  const who = r.interviewers.length ? r.interviewers.join(", ") : null;
  const when = formatDate(r.date, true);
  const base = {
    key: `sheet-${r.sheetId ?? r.roundId}`,
    title: r.sheetName ?? r.name,
    icon: <ClipboardList />,
    chips: stepChip(steps, job.id, r.step?.id),
  };
  if (!sheet || !r.sheet) {
    const attachHref = `/jobs/${job.id}?tab=artifacts&attach=1&tie=${encodeURIComponent(`round:${r.roundId}`)}#${ATTACH_SHEET}`;
    const attachTitle = `Attach a cheat sheet you already have for ${r.name}`;
    return {
      ...base,
      meta: line(when, who, "no sheet yet"),
      type: null,
      missing: true,
      links: [
        { href: r.href, label: "Build", title: `Build the cheat sheet for ${r.name}`, icon: <Plus /> },
        { href: attachHref, label: "Attach", title: attachTitle, icon: <Paperclip /> },
      ],
      body: (
        <div className="space-y-4 text-sm text-muted">
          <p>No cheat sheet yet. Build one from the job, the people you meet and your verified facts, or attach one you already have.</p>
          <div className="flex flex-wrap gap-3">
            <ButtonLink href={r.href} icon={<ClipboardList />} title={`Build the cheat sheet for ${r.name}`}>
              {r.date >= today ? "Build one" : "Build one anyway"}
            </ButtonLink>
            <ButtonLink href={attachHref} variant="secondary" icon={<Paperclip />} title={attachTitle}>
              Attach one
            </ButtonLink>
          </div>
        </div>
      ),
    };
  }
  // The interview this round was booked as can still have a sheet built for it.
  const unbuilt = r.roundId || !r.step ? undefined : sheetRows.find((x) => x.roundSheet && x.step?.id === r.step?.id);
  const open = (
    <>
      <ButtonLink href={r.href} variant="secondary" icon={<Pencil />} title="Open the sheet's own page to edit or print it">
        Edit or print
      </ButtonLink>
      {unbuilt ? (
        <ButtonLink href={unbuilt.href} variant="secondary" icon={<Plus />} title={`Build a cheat sheet for ${unbuilt.name} as well; this one stays`}>
          Build one too
        </ButtonLink>
      ) : null}
    </>
  );
  const meta = line(when, who, place, MODE_SHORT[r.sheet.mode], r.sheet.shortened && "shortened by AI", r.sheet.marked > 0 && `${r.sheet.marked} to check`);
  const original = sheet.original;
  const view = original ? inlineFile(original.name)?.view : undefined;
  // Pasted or plain text too long for the layout reads as text.
  const asText = original && !view && opensAsFile(sheet.content);
  const href = `/api/cheat-sheets/${sheet.id}/original`;
  // One the AI shortened shows its short version; the file is a click away.
  if (original && !r.sheet.shortened && (view === "html" || view === "pdf" || asText))
    return {
      ...base,
      meta,
      type: fileTypeOf(original.name, original.mimeType),
      lead: <ImportNotice content={sheet.content} hasFile shortenHref={`${r.href}#shorten`} />,
      doc: {
        title: base.title,
        view: view === "html" || view === "pdf" ? view : "text",
        file: { name: original.name, href },
        ...(asText ? { text: { href }, markdown: /\.(md|markdown)$/i.test(original.name) } : {}),
      },
      actions: (
        <>
          <OpenInTab sheetId={sheet.id} name={original.name} />
          {open}
        </>
      ),
    };
  return {
    ...base,
    meta,
    type: original ? fileTypeOf(original.name, original.mimeType) : SHEET_TYPE,
    actions:
      original && r.sheet.shortened ? (
        <>
          <OpenInTab sheetId={sheet.id} name={original.name} />
          {open}
        </>
      ) : (
        open
      ),
    lead: <ImportNotice content={sheet.content} hasFile={Boolean(original)} />,
    body: (
      <div className="relative max-h-[80vh] overflow-auto">
        <SheetView
          title={sheet.company ?? sheet.jobTitle ?? sheet.title}
          logistics={line(r.name, when, who && `with ${who}`)}
          content={sheet.content}
          sources={sheet.sources}
          asOf={sheet.researchAt ? `Research as of ${dateFmt.format(sheet.researchAt)}` : null}
        />
      </div>
    ),
  };
}

// ── Shared bits ─────────────────────────────────────────────────────────────

function Fold({ label, children }: { label: string; children: ReactNode }) {
  return (
    <details className="border-t border-line pt-4 text-sm">
      <summary className="cursor-pointer font-semibold text-accent-text">{label}</summary>
      {children}
    </details>
  );
}

function StepField({ steps, stepId }: { steps: readonly ArtifactStep[]; stepId: string | null }) {
  return (
    <Field label="For round" hint="optional">
      <select name="hiringStepId" defaultValue={stepId ?? ""} className={`${selectClass} w-full`} disabled={!steps.length}>
        <option value="">{steps.length ? "Any round" : "Add rounds on Prep by round first"}</option>
        {steps.map((s) => (
          <option key={s.id} value={s.id}>
            Round {s.number}: {s.name}
          </option>
        ))}
      </select>
    </Field>
  );
}

/** The optional round select and people picker for a job file. */
function FileLinkFields({ steps, people, stepId, personIds }: { steps: readonly ArtifactStep[]; people: readonly Person[]; stepId: string | null; personIds: readonly string[] }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <StepField steps={steps} stepId={stepId} />
      <Field label="People" hint="optional, one or more">
        <PeoplePicker people={people} initial={personIds} name="interviewerId" label="People this file is for" max={JOB_FILE_PEOPLE_MAX} emptyText="Add people on the company page first" />
      </Field>
    </div>
  );
}
