import { ArrowLeft, CalendarDays, ClipboardList, Link2, Pencil, RefreshCw, Save, Trash2, Undo2 } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { JobPicker } from "@/components/job-picker";
import { ReplaceSheetForm } from "@/components/replace-sheet-form";
import { SheetEditor } from "@/components/sheet-editor";
import { ImportNotice, SheetOriginal } from "@/components/sheet-original";
import { ShortenSheet } from "@/components/sheet-shorten";
import { PrintButton } from "@/components/sheet-print-button";
import { SHEET_CSS, SheetView } from "@/components/sheet-view";
import { SubmitButton } from "@/components/submit-button";
import { Banner, Button, CollapsibleCard, Field, inputClass, PageHeader, selectClass } from "@/components/ui";
import { requireUnlocked } from "@/lib/app/server";
import { backToJobLabel, companyHref, jobCrumbs } from "@/lib/links";
import { FLAG_LABELS, layoutFit, markedLines, MODE_LABELS, opensAsFile } from "@/lib/cheatsheet/model";
import { formatDate } from "@/lib/jobs/calendar";
import { getSheetById, sheetIndex, shortenSize, stepLabel, stepRefs } from "@/lib/services/cheat-sheets";
import { jobOptions } from "@/lib/services/jobs";
import { deleteAttachedAction, editAttachedAction, moveToRoundAction, retieSheetAction, undoAttachedAction } from "../actions";

export const dynamic = "force-dynamic";

/** A sheet you attached to a job or a company: viewed, printed and edited like any other. */
export default async function AttachedSheetPage({
  params,
  searchParams,
}: {
  params: Promise<{ sheetId: string }>;
  searchParams: Promise<{ error?: string; ok?: string }>;
}) {
  const { sheetId } = await params;
  const sp = await searchParams;
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  const sheet = getSheetById(db, sheetId);
  if (!sheet) notFound();
  // An interview's sheet lives on the interview's own page.
  if (sheet.roundId && sheet.roleId) redirect(`/jobs/${sheet.roleId}/sheet/${sheet.roundId}`);
  const jobs = jobOptions(db);
  const jobRounds = sheet.roleId ? sheetIndex(db, { roleId: sheet.roleId }).filter((r) => r.roundId).reverse() : [];
  const jobSteps = sheet.roleId ? [...stepRefs(db, sheet.roleId).byId.values()] : [];
  const tiedTo =
    (sheet.roleId ? [sheet.jobTitle, sheet.company].filter(Boolean).join(" at ") : sheet.company ? `${sheet.company} (company only)` : "Nothing") +
    (sheet.step ? `, ${stepLabel(sheet.step)}` : "");
  const flags = markedLines(sheet.content);
  const asFile = Boolean(sheet.original) && opensAsFile(sheet.content);
  const shorten = asFile ? await shortenSize(ctx, sheet) : null;
  const logistics = [sheet.title, sheet.meetingDate ? formatDate(sheet.meetingDate, true) : null, sheet.roleId ? sheet.jobTitle : null].filter(Boolean).join(" · ");

  const view = <SheetView title={sheet.company ?? sheet.jobTitle ?? sheet.title} logistics={logistics} content={sheet.content} sources={sheet.sources} asOf={null} />;

  return (
    <div className="space-y-6">
      <style>{SHEET_CSS}</style>
      <PageHeader
        crumbs={
          sheet.roleId && sheet.jobTitle
            ? jobCrumbs({ id: sheet.roleId, title: sheet.jobTitle, company: sheet.company, companyId: sheet.companyPageId }).slice(1)
            : [{ label: "Cheat sheets", href: "/cheat-sheets" }, ...(sheet.company ? [{ label: sheet.company, href: sheet.companyPageId ? companyHref(sheet.companyPageId) : undefined }] : [])]
        }
        title={sheet.title}
        icon={<ClipboardList className="size-7 text-accent-text" aria-hidden />}
        actions={
          <div className="flex flex-wrap items-center gap-4">
            {sheet.roleId ? (
              <Link href={`/jobs/${sheet.roleId}#cheat-sheets`} title="Return to the job page" className="inline-flex items-center gap-1.5 text-sm font-bold text-accent-text">
                <ArrowLeft className="size-4" aria-hidden />
                {backToJobLabel(sheet.company)}
              </Link>
            ) : null}
            <Link href="/cheat-sheets" className="inline-flex items-center gap-1.5 text-sm font-bold text-accent-text">
              <ClipboardList className="size-4" aria-hidden />
              All cheat sheets
            </Link>
            {asFile ? null : <PrintButton />}
          </div>
        }
      >
        {sheet.meetingDate ? `Meeting on ${formatDate(sheet.meetingDate, true)}. ` : ""}Tied to: {tiedTo}.
      </PageHeader>

      {sp.error ? <Banner tone="error">{sp.error}</Banner> : null}
      {sp.ok ? <Banner tone="ok">{sp.ok}</Banner> : null}

      <div className="flex flex-wrap items-center gap-3 text-sm text-muted">
        <span>
          {MODE_LABELS[sheet.mode]}{sheet.content.imported?.shortened ? ", shortened by AI" : ""}, saved {formatDate(sheet.updatedAt.toISOString().slice(0, 10), true)}.
        </span>
        {flags ? <span className="font-bold text-product">{flags} marked {flags === 1 ? "line" : "lines"} to check.</span> : null}
        {asFile ? null : (
          <span>
            Marks: <span className="cs-tag cs-tag-unverified">{FLAG_LABELS.unverified}</span> ·{" "}
            <span className="cs-tag cs-tag-unsourced">{FLAG_LABELS.unsourced}</span> · small numbers are sources.
          </span>
        )}
      </div>

      <ImportNotice content={sheet.content} hasFile={Boolean(sheet.original)} shortenHref={shorten ? "#shorten" : undefined} />
      {shorten ? <ShortenSheet sheetId={sheet.id} size={shorten} lines={sheet.content.imported?.lines ?? 0} /> : null}
      {asFile ? null : view}
      {sheet.original ? <SheetOriginal key={sheet.updatedAt.getTime()} sheetId={sheet.id} name={sheet.original.name} mimeType={sheet.original.mimeType} open /> : null}
      {asFile && sheet.content.imported?.kept ? (
        <CollapsibleCard title="One-page version, incomplete" icon={<ClipboardList />} summary={layoutFit(sheet.content)}>
          {view}
        </CollapsibleCard>
      ) : null}

      <CollapsibleCard title="Name, date and what it's tied to" icon={<Link2 />} summary={tiedTo}>
        <form action={retieSheetAction.bind(null, sheet.id)} className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Name">
              <input name="title" defaultValue={sheet.title} maxLength={160} className={inputClass} />
            </Field>
            <Field label="Meeting date" hint="optional">
              <input type="date" name="meetingDate" defaultValue={sheet.meetingDate ?? ""} className={inputClass} />
            </Field>
            <JobPicker jobs={jobs} defaultValue={sheet.roleId ?? ""} label="Job" emptyLabel="No job: use the company" />
            <Field label="Company" hint="used when no job is picked">
              <input name="company" defaultValue={sheet.roleId ? "" : (sheet.company ?? "")} maxLength={160} className={inputClass} />
            </Field>
            {sheet.roleId ? (
              <Field label="Round" hint={jobSteps.length ? "of this job; pick again after moving it to another job" : "this job has no rounds yet"}>
                <select name="hiringStepId" defaultValue={sheet.step ? `${sheet.roleId}:${sheet.step.id}` : ""} disabled={!jobSteps.length} className={`${selectClass} w-full`}>
                  <option value="">No particular round</option>
                  {jobSteps.map((s) => (
                    <option key={s.id} value={`${sheet.roleId}:${s.id}`}>
                      {stepLabel(s)}
                    </option>
                  ))}
                </select>
              </Field>
            ) : null}
          </div>
          <SubmitButton title="Save your edits to this cheat sheet" icon={<Save />} variant="secondary" pending="Saving…">
            Save
          </SubmitButton>
        </form>
      </CollapsibleCard>

      {sheet.roleId ? (
        <CollapsibleCard title="Make it an interview's sheet" icon={<CalendarDays />} summary={jobRounds.length ? `${jobRounds.length} ${jobRounds.length === 1 ? "interview" : "interviews"} on this job` : "No interviews on this job yet"}>
          {jobRounds.length ? (
            <form action={moveToRoundAction.bind(null, sheet.id)} className="space-y-3">
              <p className="text-sm text-muted">
                It moves onto the interview and opens on that interview&apos;s page. If the interview already has a sheet, this one replaces it and you can undo once there.
              </p>
              <Field label="Interview">
                <select name="roundId" required className={`${selectClass} w-full`}>
                  {jobRounds.map((r) => (
                    <option key={r.roundId} value={r.roundId ?? ""}>
                      {r.name}, {formatDate(r.date, true)}
                      {r.sheet ? " (has a sheet: replaced, undo once)" : ""}
                    </option>
                  ))}
                </select>
              </Field>
              <SubmitButton title="Attach this sheet to the interview you picked instead" icon={<CalendarDays />} variant="secondary" pending="Moving…">
                Move onto this interview
              </SubmitButton>
            </form>
          ) : (
            <p className="text-sm text-muted">
              Add the interview on the{" "}
              <Link href={`/jobs/${sheet.roleId}#interviews`} className="font-bold text-accent-text hover:underline">
                job page
              </Link>{" "}
              first, then come back here.
            </p>
          )}
        </CollapsibleCard>
      ) : null}

      <CollapsibleCard title="Replace with a newer version" icon={<RefreshCw />} summary="Upload a file or paste it">
        <ReplaceSheetForm key={sheet.updatedAt.getTime()} sheetId={sheet.id} back={`/cheat-sheets/${sheet.id}`} />
      </CollapsibleCard>

      <CollapsibleCard title="Edit the sheet" icon={<Pencil />}>
        <SheetEditor action={editAttachedAction.bind(null, sheet.id)} content={sheet.content} />
      </CollapsibleCard>

      <div className="flex flex-wrap gap-3">
        {sheet.canUndo ? (
          <form action={undoAttachedAction.bind(null, sheet.id)}>
            <Button title="Put back the sheet as it was before your last save" type="submit" variant="secondary" icon={<Undo2 />}>
              Undo last change
            </Button>
          </form>
        ) : null}
        <form action={deleteAttachedAction.bind(null, sheet.id)}>
          <Button title="Delete this cheat sheet for good" type="submit" variant="danger" icon={<Trash2 />}>
            Delete this sheet
          </Button>
        </form>
      </div>
    </div>
  );
}
