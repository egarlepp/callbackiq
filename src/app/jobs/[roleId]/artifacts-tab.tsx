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
  FileSearch,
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
  Undo2,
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
import { DeleteImportForm } from "@/components/delete-import-form";
import { ReplaceSheetForm } from "@/components/replace-sheet-form";
import { ImportNotice, OpenInTab } from "@/components/sheet-original";
import { SHEET_SCREEN_CSS, SheetView } from "@/components/sheet-view";
import { SubmitButton } from "@/components/submit-button";
import { Banner, ButtonLink, Field, inputClass, selectClass } from "@/components/ui";
import { inlineFile } from "@/lib/app/inline-file";
import { MODE_SHORT, opensAsFile } from "@/lib/cheatsheet/model";
import { JOB_FILE_KINDS } from "@/lib/db/schema";
import { ADD_FILE, ADD_LINK, ATTACH_SHEET, CV_ITEM, JD_ITEM } from "@/lib/jobs/artifact-item";
import { formatDate } from "@/lib/jobs/calendar";
import { fileTypeOf, importTypeOf, LINK_TYPE, SHEET_TYPE, TEXT_TYPE } from "@/lib/jobs/file-type";
import { JOB_FILE_KIND_LABELS } from "@/lib/jobs/labels";
import { parsePosting } from "@/lib/jobs/posting";
import { companyHref, cvCheckHref, jobFitHref, jobHref, linkHost, sourceHref } from "@/lib/links";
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
  deleteJobDescriptionAction,
  deleteJobFileAction,
  deleteJobLinkAction,
  deletePackItemFromJobAction,
  replaceImportAction,
  replaceJobFileAction,
  replacePackItemAction,
  setJobAddressAction,
  setJobCvAction,
  setJobFileLinksAction,
  updateJobLinkAction,
  uploadJobCvAction,
} from "../actions";
import { deleteSheetFromJobAction, undoSheetFromJobAction } from "@/app/cheat-sheets/actions";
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
  /** What the last action on this tab did, or why it didn't; shown here because the page scrolls to this card. */
  notice?: { ok?: string; error?: string };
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
      {p.notice?.error || p.notice?.ok ? (
        <div className="border-b border-line px-4 pt-4">
          {p.notice.error ? <Banner tone="error">{p.notice.error}</Banner> : null}
          {p.notice.ok ? <Banner tone="ok">{p.notice.ok}</Banner> : null}
        </div>
      ) : null}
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
      version: String(item.readAt.getTime()),
      change: {
        label: "Replace",
        title: links ? `Change the address of ${item.title}, for every job at this company` : `Put a newer version in place of ${item.title}, for every job at this company`,
        panel: (
          <form action={replacePackItemAction.bind(null, job.id, item.id)} className="space-y-3 text-sm">
            <p className="text-muted">This is in {job.company ?? "the company"}&apos;s interview pack, so it changes on every job there. The old version is deleted.</p>
            {links ? (
              <Field label="New web address">
                <input name="url" type="text" inputMode="url" required maxLength={2000} defaultValue={item.url ?? ""} className={inputClass} />
              </Field>
            ) : (
              <NewVersionFields hint="any type, up to 20 MB" />
            )}
            <SubmitButton title={links ? "Read the new address and save it in place of this one" : "Encrypt the new version and save it in place of this one"} icon={<Upload />} pending="Replacing…">
              Replace
            </SubmitButton>
          </form>
        ),
      },
      remove: {
        title: `Delete ${item.title} from the interview pack`,
        panel: (
          <DeleteForm action={deletePackItemFromJobAction.bind(null, job.id, item.id)} title={`Delete ${item.title} for every job at this company`}>
            This deletes it from {job.company ?? "the company"}&apos;s interview pack, so it goes from every job there. It can&apos;t be undone.
          </DeleteForm>
        ),
      },
      actions: (
        <ButtonLink href={`${companyHref(companyId)}#pack`} variant="secondary" icon={<Building2 />} title={`Edit the interview pack on ${job.company ?? "the company"}'s page`}>
          Open on company page
        </ButtonLink>
      ),
    }));
}

function cvRow({ job, cvs }: ArtifactsTabProps): ArtifactRow {
  const { cv } = job;
  const saved = job.stage === "saved";
  const label = saved ? "CV for this job" : "CV sent for this job";
  const forms = (
    <div className="space-y-4 text-sm">
      {cvs.length ? (
        <form action={setJobCvAction.bind(null, job.id)} className="flex flex-wrap items-end gap-3">
          <Field label={label}>
            <select name="cvDocId" defaultValue={cv?.docId ?? ""} className={selectClass}>
              <option value="">None</option>
              {cvs.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title} ({dateFmt.format(c.createdAt)})
                </option>
              ))}
            </select>
          </Field>
          <SubmitButton title={saved ? "Save which CV you plan to send for this job" : "Save which CV you sent for this job"} icon={<Save />} variant="secondary" pending="Saving…">
            Save CV
          </SubmitButton>
          <ButtonLink title="Compare a CV with this job's description; the page says what goes to the AI" href={cvCheckHref(job.id, cv?.docId)} variant="secondary" icon={<FileSearch />}>
            Check against the posting
          </ButtonLink>
        </form>
      ) : null}
      <form action={uploadJobCvAction.bind(null, job.id)} className="space-y-3">
        <Field label={cvs.length ? "Or upload a newer one" : "Upload your CV"} hint=".docx, .pdf, .md or .txt; it is added to your Profile and picked for this job only">
          <input name="file" type="file" required accept=".docx,.pdf,.md,.markdown,.txt" className="text-sm" />
        </Field>
        <SubmitButton title="Encrypt the CV, add it to your Profile and pick it for this job" icon={<Upload />} variant="secondary" pending="Encrypting…">
          Upload CV
        </SubmitButton>
      </form>
      <Link href="/profile#cv" title="Open your CVs on the Profile page" className="inline-flex items-center gap-1.5 font-semibold text-accent-text hover:underline">
        <FileUser className="size-4" aria-hidden />
        Your CVs on Profile
      </Link>
    </div>
  );
  const base = { key: CV_ITEM, anchor: "job-cv", icon: <FileUser />, chips: [] };
  if (!cv)
    return {
      ...base,
      title: label,
      meta: cvs.length ? "Not picked yet" : "No CV uploaded yet",
      type: null,
      missing: true,
      body: (
        <div className="space-y-4">
          <p className="text-sm text-muted">{saved ? "Pick the CV you plan to send." : "Pick the CV you sent, so you reread the right one before each interview."}</p>
          {forms}
        </div>
      ),
    };
  return {
    ...base,
    title: cv.title,
    meta: line(label, `uploaded ${dateFmt.format(cv.createdAt)}`),
    type: cv.fileName ? fileTypeOf(cv.fileName) : TEXT_TYPE,
    version: cv.docId,
    change: { label: "Replace", title: "Pick another CV for this job, or upload a newer one", panel: forms },
    remove: {
      label: "Take off this job",
      title: "Take this CV off the job; it stays on your Profile",
      panel: (
        <DeleteForm action={setJobCvAction.bind(null, job.id)} title="Take this CV off the job; it stays on your Profile" label="Take off this job" pending="Saving…">
          The CV stays on your Profile, with its facts, and on any other job that uses it. To delete the CV itself, use your Profile.
        </DeleteForm>
      ),
    },
    ...(cv.fileId && cv.fileName
      ? { doc: storedFile(cv.title, fileHref(job.id, cv.fileId), cv.fileName, true) }
      : { body: <p className="text-sm text-muted">This CV has no file. Its facts are on your Profile.</p> }),
  };
}

function postingRow({ job }: ArtifactsTabProps): ArtifactRow {
  const jd = job.jobDescription;
  const form = (
    <form action={attachJobDescriptionAction.bind(null, job.id)} className="space-y-3 text-sm">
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
    meta: line(jd.fileName ?? "Pasted", jd.analysisOutdated ? "new version, not analyzed yet" : jd.analyzedAt ? `analyzed, ${jd.competencies} competencies` : "not analyzed yet"),
    type: jd.fileName ? fileTypeOf(jd.fileName) : TEXT_TYPE,
    version: jd.docId,
    lead: jd.analysisOutdated ? (
      <Banner tone="info">
        Job Fit still shows the {jd.competencies} {jd.competencies === 1 ? "competency" : "competencies"} read from the version before.{" "}
        <Link href={jobFitHref(job.id)} className="font-bold text-accent-text hover:underline">
          Analyze again on Job Fit
        </Link>{" "}
        to update them.
      </Banner>
    ) : null,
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
    change: {
      label: "Replace",
      title: "Put a newer job description in place of this one",
      panel: (
        <div className="space-y-3 text-sm">
          <p className="text-muted">The old one is deleted. Job Fit keeps its competencies until you analyze the new one.</p>
          {form}
        </div>
      ),
    },
    remove: {
      title: "Delete the job description",
      panel: (
        <DeleteForm action={deleteJobDescriptionAction.bind(null, job.id)} title="Delete the job description and its file">
          This deletes the job description and its file, and Job Fit has nothing to compare with until you add another. It can&apos;t be undone.
        </DeleteForm>
      ),
    },
  };
}

function fileRow(f: JobFileView, { job, steps, people }: ArtifactsTabProps): ArtifactRow {
  const kind = JOB_FILE_KIND_LABELS[f.kind];
  return {
    key: `file-${f.id}`,
    title: f.title,
    meta: line(f.kind !== "other" && f.title !== kind && kind, f.sizeBytes !== null && sizeLabel(f.sizeBytes), f.replacedAt ? `replaced ${dateFmt.format(f.replacedAt)}` : `added ${dateFmt.format(f.createdAt)}`),
    icon: inlineFile(f.fileName ?? "")?.view === "image" ? <ImageIcon /> : <FileText />,
    type: fileTypeOf(f.fileName, f.mimeType),
    chips: [...stepChip(steps, job.id, f.step?.id), ...f.people.map((x): ArtifactChip => ({ label: x.name, tone: "people", openOnly: true }))],
    doc:
      f.fileId && f.fileName
        ? storedFile(f.title, fileHref(job.id, f.fileId), f.fileName, Boolean(f.text))
        : { title: f.title, view: f.text ? "text" : "none", text: f.text ? { body: f.text } : null },
    version: f.fileId ?? undefined,
    change: {
      label: "Replace",
      title: `Put a newer version in place of ${f.title}`,
      panel: (
        <form action={replaceJobFileAction.bind(null, job.id, f.id)} className="space-y-3 text-sm">
          <p className="text-muted">The new version takes this file&apos;s place, with the same round and people. The old version is deleted.</p>
          <NewVersionFields hint={f.kind === "cover_letter" ? ".txt, .md, .docx or .pdf" : "any type, up to 20 MB"} accept={f.kind === "cover_letter" ? ".txt,.md,.markdown,.docx,.pdf" : undefined} />
          <SubmitButton title={`Encrypt the new version and save it in place of ${f.title}`} icon={<Upload />} pending="Encrypting…">
            Replace
          </SubmitButton>
        </form>
      ),
    },
    remove: {
      title: `Delete ${f.title}`,
      panel: (
        <DeleteForm action={deleteJobFileAction.bind(null, job.id, f.id)} title={`Delete ${f.title} for good`}>
          This deletes the file from the job. It can&apos;t be undone.
        </DeleteForm>
      ),
    },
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
  const own = (key: string, which: "roleUrl" | "companyUrl", title: string, url: string, meta: string, icon: ReactNode): ArtifactRow => ({
    key,
    title,
    meta: line(linkHost(url), meta),
    icon,
    type: LINK_TYPE,
    chips: [],
    doc: { title, view: "link", link: { url, frameable: null }, note: LINK_NOTE },
    version: url,
    change: {
      label: "Edit",
      title: "Change this address",
      panel: (
        <form action={setJobAddressAction.bind(null, job.id, which)} className="space-y-3 text-sm">
          <Field label="Web address" hint="it changes in the job's details too">
            <input name="url" type="text" inputMode="url" required maxLength={2000} defaultValue={url} className={inputClass} />
          </Field>
          <SubmitButton title="Save the new address" icon={<Save />} pending="Saving…">
            Save link
          </SubmitButton>
        </form>
      ),
    },
    remove: {
      title: "Remove this link from the job",
      panel: (
        <DeleteForm action={setJobAddressAction.bind(null, job.id, which)} title="Remove this link from the job's details">
          This removes the address from the job&apos;s details too.
        </DeleteForm>
      ),
    },
  });
  return [
    ...(job.roleUrl ? [own("posting-link", "roleUrl", "Job posting", job.roleUrl, "from the job's details", <Globe key="i" />)] : []),
    ...(job.companyUrl ? [own("company-link", "companyUrl", `${job.company ?? "Company"} website`, job.companyUrl, "from the job's details", <Building2 key="i" />)] : []),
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
    version: JSON.stringify([l.url, l.title, l.note, l.stepId]),
    remove: {
      title: `Delete the link ${l.title} from this job`,
      panel: (
        <DeleteForm action={deleteJobLinkAction.bind(null, job.id, l.id)} title={`Delete the link ${l.title} and its note`}>
          This deletes the link{l.note ? " and your note on it" : ""} from the job.
        </DeleteForm>
      ),
    },
    lead: l.note ? (
      <p className="flex items-start gap-2 rounded-lg bg-surface-2 px-4 py-3 text-sm whitespace-pre-wrap text-text">
        <StickyNote className="mt-0.5 size-4 shrink-0 text-accent-text" aria-hidden />
        <span>
          <span className="font-bold text-ink">Your note: </span>
          {l.note}
        </span>
      </p>
    ) : null,
    change: {
      label: "Edit",
      title: "Change the address, title, note or round",
      panel: (
        <form action={updateJobLinkAction.bind(null, job.id, l.id)} className="space-y-4">
          <LinkFields steps={steps} link={l} />
          <SubmitButton title={`Save your changes to ${l.title}`} icon={<Save />} variant="secondary" pending="Saving…">
            Save link
          </SubmitButton>
        </form>
      ),
    },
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
  const preview = previews.get(item.id);
  const recording = item.format === "audio";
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
      <Fold label="Move or unlink">
        <div className="mt-3">
          <ImportManage roleId={job.id} item={item} preview={undefined} />
        </div>
      </Fold>
    ),
    change: {
      label: "Replace",
      title: `Put a newer version in place of ${item.title}`,
      panel: recording ? (
        <div className="space-y-3 text-sm">
          <p className="text-muted">A recording is transcribed on the Import page. Import the new one there, then delete this one here.</p>
          <ButtonLink
            href={`/import?job=${encodeURIComponent(job.id)}${item.roundId ? `&interview=${encodeURIComponent(item.roundId)}` : ""}&mode=recording`}
            variant="secondary"
            icon={<Upload />}
            title="Import the new recording for the same interview"
          >
            Import the new recording
          </ButtonLink>
        </div>
      ) : (
        <form action={replaceImportAction.bind(null, job.id, item.id)} className="space-y-3 text-sm">
          <p className="text-muted">
            The new version keeps the title, interview and date, and waits for you to extract it. The old text is deleted, with its speaker names, sections
            and lesson scores. Questions and answers already read from it stay in your bank.
          </p>
          <NewVersionFields hint=".txt, .md, .docx or .pdf" accept=".txt,.md,.markdown,.docx,.pdf" />
          <SubmitButton title="Encrypt the new version and save it in place of this one" icon={<Upload />} pending="Encrypting…">
            Replace
          </SubmitButton>
        </form>
      ),
    },
    remove: preview
      ? { title: `Delete ${item.title}`, panel: <DeleteImportForm docId={item.id} preview={preview} recording={recording} back={jobHref(job.id)} /> }
      : undefined,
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
  const back = (item?: string) => `/jobs/${job.id}?tab=artifacts${item ? `&item=${item}` : ""}#files`;
  const manage: Pick<ArtifactRow, "version" | "change" | "remove"> = {
    version: String(sheet.updatedAt.getTime()),
    change: {
      label: "Replace",
      title: `Put a newer version in place of ${base.title}`,
      panel: <ReplaceSheetForm sheetId={sheet.id} back={back(base.key)} />,
    },
    remove: {
      title: `Delete the cheat sheet ${base.title}`,
      panel: (
        <DeleteForm action={deleteSheetFromJobAction.bind(null, sheet.id)} title={`Delete the cheat sheet ${base.title} for good`} back={back()}>
          This deletes the sheet and its file{r.roundId ? "; the interview stays" : r.roleId ? "" : ", for every job at the company"}. It can&apos;t be undone.
        </DeleteForm>
      ),
    },
  };
  const open = (
    <>
      {sheet.canUndo ? (
        <form action={undoSheetFromJobAction.bind(null, sheet.id)}>
          <input type="hidden" name="back" value={back(base.key)} />
          <SubmitButton title="Put back the sheet as it was before its last change" variant="secondary" icon={<Undo2 />} pending="Undoing…">
            Undo last change
          </SubmitButton>
        </form>
      ) : null}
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
      ...manage,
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
    ...manage,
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

/** The file and paste fields for a newer version of something. */
function NewVersionFields({ hint, accept }: { hint: string; accept?: string }) {
  return (
    <>
      <Field label="New version" hint={hint}>
        <input name="file" type="file" accept={accept} className="text-sm" />
      </Field>
      <Field label="Or paste the text">
        <textarea name="text" rows={4} className={inputClass} />
      </Field>
    </>
  );
}

/** What deleting does, and the button that does it. */
function DeleteForm({
  action,
  title,
  label = "Delete",
  pending = "Deleting…",
  back,
  children,
}: {
  action: (form: FormData) => Promise<void>;
  title: string;
  label?: string;
  pending?: string;
  back?: string;
  children: ReactNode;
}) {
  return (
    <form action={action} className="flex flex-wrap items-center gap-3 text-sm">
      {back ? <input type="hidden" name="back" value={back} /> : null}
      <p className="min-w-60 flex-1">{children}</p>
      <SubmitButton title={title} variant="danger" icon={<Trash2 />} pending={pending}>
        {label}
      </SubmitButton>
    </form>
  );
}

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
