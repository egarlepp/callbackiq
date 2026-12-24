import { ArrowLeft, BadgeCheck, CircleHelp, FilePlus2, FileSearch, FileUser, ListChecks, Pencil, Send, ShieldCheck, Tags, TriangleAlert, Wrench } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { SubmitButton } from "@/components/submit-button";
import { Banner, ButtonLink, Card, Chip, CollapsibleCard, Field, MetricCard, PageHeader, selectClass } from "@/components/ui";
import { aiLastRun, claudeStatus, requireUnlocked } from "@/lib/app/server";
import { groupRequirements, type CvRequirementView } from "@/lib/jobs/cv-check";
import { backToJobLabel, cvCheckHref, jobCrumbs, jobFitHref, jobHref } from "@/lib/links";
import { runningRun } from "@/lib/services/ai-runs";
import { cvCheckRunKey, cvChecksForJob } from "@/lib/services/cv-check";
import { getJob } from "@/lib/services/jobs";
import { listCvOptions } from "@/lib/services/profile-imports";
import { markAppliedAction, runCvCheckAction, pickCvForJobAction } from "./actions";

export const dynamic = "force-dynamic";

const dateFmt = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" });
const timeFmt = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** Compares one of the user's CVs with this job's posting, before or after applying. */
export default async function CvCheckPage({
  params,
  searchParams,
}: {
  params: Promise<{ roleId: string }>;
  searchParams: Promise<{ cv?: string; ok?: string; error?: string }>;
}) {
  const { roleId } = await params;
  const sp = await searchParams;
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  const job = getJob(db, roleId);
  if (!job) notFound();

  const cvs = listCvOptions(db);
  const checks = cvChecksForJob(db, job.id);
  const cv = cvs.find((c) => c.id === sp.cv) ?? cvs.find((c) => c.id === job.cv?.docId) ?? cvs[0];
  const check = cv ? checks.get(cv.id) : undefined;
  const hasKey = (await claudeStatus()).ready;
  const running = Boolean(runningRun(db, cvCheckRunKey(job.id)));
  const ready = Boolean(cv && job.jobDescription);
  const picked = cv && job.cv?.docId === cv.id;

  return (
    <>
      <PageHeader
        title="Check your CV"
        crumbs={jobCrumbs(job)}
        icon={<FileSearch className="size-7 text-accent-text" aria-hidden />}
        actions={
          <>
            <ButtonLink title="Return to the job page" href={jobHref(job.id)} icon={<ArrowLeft />} variant="secondary">
              {backToJobLabel(job.company)}
            </ButtonLink>
            {job.stage === "saved" ? (
              <form action={markAppliedAction.bind(null, job.id)}>
                <SubmitButton title="Move this job from Saved to Applied, dated today" icon={<Send />} pending="Saving…">
                  I applied
                </SubmitButton>
              </form>
            ) : null}
          </>
        }
      >
        See what {job.company ? `${job.company}'s posting` : "the posting"} for {job.title} asks for, what your CV already shows, and what to change before you send it.
      </PageHeader>

      {sp.error ? <Banner tone="error">{sp.error}</Banner> : null}
      {sp.ok ? <Banner tone="ok">{sp.ok}</Banner> : null}

      {!job.jobDescription ? (
        <Banner tone="info">
          This job has no job description yet, so there is nothing to check against.{" "}
          <Link href={jobFitHref(job.id)} className="font-bold text-accent-text underline">
            Add the job description
          </Link>
          , then come back here.
        </Banner>
      ) : null}
      {!cvs.length ? (
        <Banner tone="info">
          You have no CV in the app yet.{" "}
          <Link href="/profile#cv" className="font-bold text-accent-text underline">
            Upload one on your Profile
          </Link>
          , then come back here.
        </Banner>
      ) : null}

      <Card title="Which CV" icon={<FileUser />} className="mb-5">
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="space-y-4">
            <form action={runCvCheckAction.bind(null, job.id)} className="flex flex-wrap items-end gap-3">
              <Field label="CV to check">
                <select key={cv?.id} name="cvDocId" defaultValue={cv?.id ?? ""} disabled={!cvs.length} className={selectClass}>
                  {cvs.length ? null : <option value="">No CV yet</option>}
                  {cvs.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title} ({dateFmt.format(c.createdAt)}){c.id === job.cv?.docId ? ", picked for this job" : ""}
                    </option>
                  ))}
                </select>
              </Field>
              <SubmitButton
                title={hasKey ? "Send this CV's text, the job description and your verified facts to your AI service and compare them" : "Connect an AI service in Settings to check your CV"}
                lastRun={aiLastRun(cvCheckRunKey(job.id))}
                icon={<FileSearch />}
                pending="Starting…"
                disabled={!hasKey || !ready || running}
              >
                {running ? "Checking…" : check ? "Check again" : "Send to the AI and check"}
              </SubmitButton>
            </form>
            {hasKey ? null : (
              <p className="text-sm text-muted">
                This needs an AI service.{" "}
                <Link href="/settings" className="font-bold text-accent-text underline">
                  Connect one in Settings
                </Link>
                .
              </p>
            )}
            {checks.size > 1 || (checks.size === 1 && !check) ? (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="text-muted">Checked for this job:</span>
                {cvs
                  .filter((c) => checks.has(c.id))
                  .map((c) => (
                    <Link
                      key={c.id}
                      href={cvCheckHref(job.id, c.id)}
                      title={`Show the check of ${c.title}`}
                      aria-current={c.id === cv?.id ? "page" : undefined}
                      className={`rounded-full border px-3 py-0.5 font-bold ${c.id === cv?.id ? "border-accent bg-accent/15 text-accent-text" : "border-line text-ink hover:bg-surface-2"}`}
                    >
                      {c.title}
                    </Link>
                  ))}
              </div>
            ) : null}
            {cv && picked ? (
              <p className="flex items-center gap-1.5 text-sm text-muted">
                <BadgeCheck className="size-4 text-people" aria-hidden />
                {cv.title} is the CV picked for this job.
              </p>
            ) : cv ? (
              <form action={pickCvForJobAction.bind(null, job.id, cv.id)}>
                <SubmitButton title={`Keep ${cv.title} with this job as the CV you send`} variant="secondary" icon={<FileUser />} pending="Saving…">
                  Use {cv.title} for this job
                </SubmitButton>
              </form>
            ) : null}
          </div>
          <div className="rounded-lg border border-product/40 bg-product-soft p-4 text-sm text-ink">
            <p className="flex items-center gap-2 font-bold">
              <ShieldCheck className="size-4 shrink-0" aria-hidden />
              This sends your CV to the AI
            </p>
            <p className="mt-1.5">
              Your CV stays on this computer until you press the button. Then the CV&apos;s text, this job&apos;s title, company and description, and your
              verified facts go to your AI service. Email addresses, phone numbers and web links are taken out of the CV first; your name, address, employers and
              everything else in it are not.
            </p>
            <p className="mt-1.5">Pay, your cover letter and What&apos;s in it for me are never sent.</p>
          </div>
        </div>
      </Card>

      {check ? (
        <CheckResult check={check} cvTitle={cv?.title ?? "This CV"} />
      ) : ready && !running ? (
        <p className="rounded-xl border border-dashed border-line-2 p-8 text-center text-sm text-muted">
          {cv?.title} has not been checked for this job yet.
        </p>
      ) : null}
    </>
  );
}

function CheckResult({ check, cvTitle }: { check: NonNullable<ReturnType<ReturnType<typeof cvChecksForJob>["get"]>>; cvTitle: string }) {
  const { fix, gaps, check: unsure, covered } = groupRequirements(check.requirements);
  const total = check.requirements.length;
  return (
    <>
      {check.outdated ? <Banner tone="warn">The job description changed after this check. Check again to compare with the current one.</Banner> : null}
      <Card title="How it compares" icon={<ListChecks />} className="mb-5">
        <p className="text-ink">{check.summary}</p>
        <p className="mt-2 text-xs text-muted">
          {cvTitle}, checked {timeFmt.format(check.createdAt)} with {check.model}. The AI can miss things: read it next to the posting. It does not predict
          whether you will hear back.
        </p>
      </Card>
      <div className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <MetricCard label="Covered" value={`${covered.length} of ${total}`} detail="Your CV clearly shows it" icon={<BadgeCheck />} />
        <MetricCard label="Worth changing" value={fix.length} detail="You have it; the CV undersells it" icon={<Wrench />} />
        <MetricCard label="Gaps" value={gaps.length} detail="Not in your CV or your facts" icon={<TriangleAlert />} />
        <MetricCard label="Look at yourself" value={unsure.length} detail="Could not be confirmed" icon={<CircleHelp />} />
      </div>
      <div className="space-y-5">
        <Group title="Change before you send it" icon={<Pencil />} items={fix} empty="Nothing to change: what you have, your CV already says." />
        <Group
          title="Gaps to be ready for"
          icon={<TriangleAlert />}
          items={gaps}
          empty="No gaps found."
          note={
            <>
              Neither your CV nor your verified facts show these. If you have done one, add it to{" "}
              <Link href="/profile#facts" className="font-bold text-accent-text underline">
                your facts
              </Link>{" "}
              and check again. If not, leave it off the CV and prepare an honest answer.
            </>
          }
        />
        {unsure.length ? (
          <Group
            title="Look at these yourself"
            icon={<CircleHelp />}
            items={unsure}
            empty=""
            note="The AI said your CV covers these, but the words it pointed to are not in the CV. Check them yourself."
          />
        ) : null}
        {check.terms.length ? (
          <Card title="Words the posting uses and your CV does not" icon={<Tags />}>
            <div className="flex flex-wrap gap-2">
              {check.terms.map((t) => (
                <Chip key={t}>{t}</Chip>
              ))}
            </div>
            <p className="mt-3 text-sm text-muted">Where one of these is what you did under another name, use the posting&apos;s word. Leave out the rest.</p>
          </Card>
        ) : null}
        {covered.length ? (
          <CollapsibleCard title="Already covered" icon={<BadgeCheck />} summary={covered.map((r) => r.text).join(", ")} padded={false}>
            <RequirementList items={covered} />
          </CollapsibleCard>
        ) : null}
      </div>
    </>
  );
}

function Group({ title, icon, items, empty, note }: { title: string; icon: ReactNode; items: readonly CvRequirementView[]; empty: string; note?: ReactNode }) {
  return (
    <Card title={<>{title} <span className="ml-1 rounded-full bg-current/15 px-2 text-xs">{items.length}</span></>} icon={icon} padded={false}>
      {items.length && note ? <p className="border-b border-line px-5 py-3 text-sm text-muted">{note}</p> : null}
      {items.length ? <RequirementList items={items} /> : <p className="p-5 text-sm text-muted">{empty}</p>}
    </Card>
  );
}

function RequirementList({ items }: { items: readonly CvRequirementView[] }) {
  return (
    <ul className="divide-y divide-line">
      {items.map((r) => (
        <li key={r.text} className="grid gap-x-6 gap-y-3 px-5 py-4 text-sm lg:grid-cols-2">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold text-ink">{r.text}</span>
              <Chip tone={r.priority === "must" ? "product" : undefined}>{r.priority === "must" ? "Must have" : "Nice to have"}</Chip>
            </div>
            <Quote label="Posting">{r.posting}</Quote>
          </div>
          <div className="space-y-2">
            {r.cv ? <Quote label="Your CV">{r.cv}</Quote> : r.fact ? <p className="text-muted">Your CV does not say this, but your facts do.</p> : null}
            {r.fact ? (
              <p>
                <span className="font-bold text-muted">Your verified fact: </span>
                {r.fact.text}
              </p>
            ) : null}
            {r.suggestion ? (
              <p className="flex items-start gap-2 rounded-lg bg-accent/10 p-3 text-ink">
                <FilePlus2 className="mt-0.5 size-4 shrink-0 text-accent-text" aria-hidden />
                <span>{r.suggestion}</span>
              </p>
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  );
}

function Quote({ label, children }: { label: string; children: string }) {
  return (
    <p className="mt-1 text-text">
      <span className="font-bold text-muted">{label}: </span>&ldquo;{children}&rdquo;
    </p>
  );
}
