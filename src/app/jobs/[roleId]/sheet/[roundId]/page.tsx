import { ArrowLeft, CalendarDays, ClipboardCheck, ClipboardList, FileUp, Globe, Database, Pencil, Sparkles, Trash2, Undo2, UserSearch, Users } from "lucide-react";
import Link from "next/link";
import { backToJobLabel, jobCrumbs } from "@/lib/links";
import { notFound } from "next/navigation";
import { CopyButton } from "@/components/copy-button";
import { SubmitButton } from "@/components/submit-button";
import { Banner, Button, Card, CollapsibleCard, Field, inputClass, PageHeader, selectClass } from "@/components/ui";
import { similarityLabel } from "@/lib/services/similar";
import { aiForTasks, aiLastRun, requireUnlocked, type TaskAi } from "@/lib/app/server";
import { emptyExtras, normalizeExtras, type SheetExtras } from "@/lib/cheatsheet/extras";
import { FLAG_LABELS, layoutFit, markedLines, MODE_LABELS, opensAsFile } from "@/lib/cheatsheet/model";
import { PROBLEM_LABELS, problemPlace } from "@/lib/cheatsheet/checks";
import { promptPackText } from "@/lib/cheatsheet/prompt";
import { formatDate, formatTime } from "@/lib/jobs/calendar";
import {
  BUILD_WARNINGS,
  getSheet,
  getSheetById,
  RESEARCH_FRESH_DAYS,
  researchWarning,
  sheetLogistics,
  sheetProblems,
  roundInterviewerViews,
  roundSheetFor,
  roundRef,
  SheetError,
  sheetContext,
  storedResearch,
  briefResearch,
  sheetOffFor,
  type RoundInterviewerView,
  saveBackMatches,
  shortenSize,
} from "@/lib/services/cheat-sheets";
import {
  buildSheetAction,
  deleteSheetAction,
  editSheetAction,
  importSheetAction,
  interviewerProfileAction,
  removeInterviewerProfileAction,
  saveSheetPartsAction,
  undoSheetAction,
} from "./actions";
import { profileLabel } from "@/lib/cheatsheet/role-profile";
import { getJobProfile } from "@/lib/services/role-profiles";
import { PrintButton } from "@/components/sheet-print-button";
import { SHEET_CSS, SheetView } from "@/components/sheet-view";
import { SheetEditor } from "@/components/sheet-editor";
import { ShortenSheet } from "@/components/sheet-shorten";
import { SheetExtrasPicker } from "@/components/sheet-extras-picker";
import { ImportNotice, SheetOriginal } from "@/components/sheet-original";


function Interviewer({ roleId, roundId, p, hasKey }: { roleId: string; roundId: string; p: RoundInterviewerView; hasKey: boolean }) {
  return (
    <li className="rounded-lg border border-line p-3">
      <div className="font-bold text-ink">
        {p.name}
        {p.role ? <span className="font-normal text-muted"> · {p.role}</span> : null}
      </div>
      {p.profile ? (
        <div className="mt-1 space-y-1 text-sm">
          <p className="font-semibold">{p.profile.headline}</p>
          {p.profile.roles.length ? (
            <ul className="list-disc pl-5 text-muted">
              {p.profile.roles.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
          ) : null}
          {p.profile.summary ? <p className="text-muted">{p.profile.summary}</p> : null}
          <form action={removeInterviewerProfileAction.bind(null, roleId, roundId, p.id)} className="pt-1">
            <Button title="Remove the interviewer's profile from this sheet" type="submit" variant="danger" icon={<Trash2 />}>
              Remove profile
            </Button>
          </form>
          <p className="text-xs text-muted">Read {p.profileAt ? formatDate(p.profileAt.toISOString().slice(0, 10), true) : ""}. Kept with this person for their company&apos;s other jobs too.</p>
        </div>
      ) : (
        <form action={interviewerProfileAction.bind(null, roleId, roundId, p.id)} className="mt-2 flex flex-wrap items-end gap-3">
          <Field label="Their LinkedIn profile PDF" hint="Save to PDF">
            <input name="file" type="file" accept=".pdf,application/pdf" required className="text-sm" />
          </Field>
          <SubmitButton
            lastRun={aiLastRun(`interviewer-profile:person:${p.id}`)}
            title="Read the interviewer's LinkedIn PDF into a short profile (uses your AI service)"
            icon={<UserSearch />}
            variant="secondary"
            disabled={!hasKey}
            pending="Reading… about 10 seconds"
          >
            Read profile
          </SubmitButton>
        </form>
      )}
    </li>
  );
}

function BuildOptions({ roleId, roundId, ai, hasCompany, prompt, stored, rebuild, extras, onFile }: {
  roleId: string;
  roundId: string;
  /** Who researches, writes and sorts a sheet, and whether each can run. */
  ai: Record<"sheet-research" | "sheet-compose" | "sheet-sort", TaskAi>;
  hasCompany: boolean;
  prompt: string;
  stored: { at: Date; count: number } | null;
  /** The company's research brief as a sheet can use it; null when there is none. */
  onFile: { at: Date; sections: string[]; lines: number; old: boolean } | null;
  rebuild: boolean;
  /** The sections already added to this round's sheet, ticked by default. */
  extras: SheetExtras;
}) {
  const research = ai["sheet-research"];
  const writer = ai["sheet-compose"];
  const canGenerate = research.ready && writer.ready;
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <div className="space-y-3 rounded-lg border-2 border-accent/50 p-4">
        <div className="flex items-center gap-2 font-bold text-ink">
          <Sparkles className="size-4 text-accent-text" aria-hidden />
          Generate (recommended)
        </div>
        <p className="text-sm text-muted">
          {research.name} searches the web for the company, the interviewers (by name and public role) and their team, then{" "}
          {writer.name === research.name ? "" : `${writer.name} `}writes the sheet from your verified facts.
          Anything about you without a fact becomes a &quot;fill in&quot; tag; company figures without a source are left out; a web finding about an
          interviewer that their LinkedIn PDF does not back is marked unconfirmed. On Claude, about $1.20 to $1.70, less when research from the last {RESEARCH_FRESH_DAYS} days
          is reused (a new interviewer adds a short search). Sections you add cost a little more, mostly for their search.
        </p>
        <form action={buildSheetAction.bind(null, roleId, roundId)} className="space-y-2">
          <input type="hidden" name="mode" value="generate" />
          <SheetExtrasPicker chosen={extras} search />
          {onFile ? (
            <fieldset className="space-y-1.5 rounded-lg border border-line bg-surface-2 p-3 text-sm">
              <legend className="px-1 text-xs font-bold uppercase tracking-wide text-muted">Company research</legend>
              <label className="flex items-start gap-2" title="Take the company sections from the research brief on file and search the web only for what it lacks">
                <input type="radio" name="research" value="brief" defaultChecked className="mt-1 size-4 accent-[var(--accent)]" />
                <span>
                  <b className="text-ink">Research on file first, search only for gaps</b>
                  <span className="block text-xs text-muted">
                    {onFile.lines} lines from the brief of {formatDate(onFile.at.toISOString().slice(0, 10), true)}: {onFile.sections.join(", ")}. Searches run only for
                    the interviewers and their org, added sections the brief does not cover
                    {onFile.old ? `, and news since the brief (it is over ${RESEARCH_FRESH_DAYS} days old)` : ""}. Fewer searches, lower cost.
                  </span>
                </span>
              </label>
              <label className="flex items-start gap-2" title="Ignore the brief on file and search the web for the whole company again">
                <input type="radio" name="research" value="fresh" className="mt-1 size-4 accent-[var(--accent)]" />
                <span>
                  <b className="text-ink">Fresh web search for everything</b>
                  <span className="block text-xs text-muted">The full search, as before. Research from the last {RESEARCH_FRESH_DAYS} days is still reused.</span>
                </span>
              </label>
              <p className="text-xs text-muted">Which brief sections a sheet may use is set per job, on the job&apos;s This company tab.</p>
            </fieldset>
          ) : null}
          {rebuild ? (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="refresh" value="1" className="size-4 accent-[var(--accent)]" />
              Search the web again, even if research is recent
            </label>
          ) : null}
          <SubmitButton
            lastRun={aiLastRun(`sheet-build:${roundId}`)}
            title={`${research.name} researches ${writer.name === research.name ? "and writes the cheat sheet" : `and ${writer.name} writes the cheat sheet`} (uses your AI service)`}
            icon={<Sparkles />}
            disabled={!canGenerate || !hasCompany}
            pending="Researching and writing… 2 to 5 minutes"
          >
            {rebuild ? "Generate again" : "Generate sheet"}
          </SubmitButton>
          {!canGenerate ? <p className="text-xs text-muted">Connect an AI service in Settings to use this, or pick other models there for Cheat sheet research and writing.</p> : null}
          {canGenerate && !hasCompany ? <p className="text-xs text-muted">Add the company to this job first.</p> : null}
        </form>
      </div>

      <div className="space-y-3 rounded-lg border border-line p-4">
        <div className="flex items-center gap-2 font-bold text-ink">
          <Globe className="size-4 text-accent-text" aria-hidden />
          Prompt pack for claude.ai
        </div>
        <p className="text-sm text-muted">
          Copy this prompt into claude.ai (no API cost on your plan), then bring the reply back below. It holds this job, the interview, the interviewers&apos;
          profiles and your verified facts; never your pay or cover letter. It asks for the sections already added to this sheet; add or change them
          with Generate or Build from the app.
        </p>
        <textarea id="prompt-pack" readOnly rows={6} value={prompt} className={`${inputClass} font-mono text-xs`} />
        <CopyButton targetId="prompt-pack" label="Copy prompt" />
        <form action={importSheetAction.bind(null, roleId, roundId)} className="space-y-2 border-t border-line pt-3">
          <Field label="Paste the reply" hint="the JSON block, or the whole reply">
            <textarea name="text" rows={4} className={`${inputClass} font-mono text-xs`} />
          </Field>
          <Field label="Or upload a sheet" hint=".html, .pdf, .md, .txt or .json">
            <input name="file" type="file" accept=".html,.htm,.pdf,.md,.markdown,.txt,.json" className="text-sm" />
          </Field>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" name="sort" value="1" defaultChecked={ai["sheet-sort"].ready} disabled={!ai["sheet-sort"].ready} className="mt-1 size-4 accent-[var(--accent)]" />
            <span>If the file has no clear sections (a PDF, say), let {ai["sheet-sort"].name} sort it into them, word for word. A few cents.</span>
          </label>
          <SubmitButton
            lastRun={aiLastRun(`sheet-import:${roundId}`)}
            title="Import a sheet you made elsewhere, such as in claude.ai"
            icon={<FileUp />}
            variant="secondary"
            pending="Importing…"
          >
            Import sheet
          </SubmitButton>
          <p className="text-xs text-muted">Also takes cheat sheets you made before. HTML is read for its text only and never shown as a web page.</p>
        </form>
      </div>

      <div className="space-y-3 rounded-lg border border-line p-4">
        <div className="flex items-center gap-2 font-bold text-ink">
          <Database className="size-4 text-accent-text" aria-hidden />
          From what&apos;s in the app
        </div>
        <p className="text-sm text-muted">
          No web search: {writer.name} writes the sheet from your facts and the company research already saved
          {stored ? ` (${stored.count} lines from ${formatDate(stored.at.toISOString().slice(0, 10), true)})` : ""}. On Claude, about $0.25 to $0.35.
        </p>
        {!stored ? <p className="text-sm font-bold text-product">No company research saved yet. A sheet built this way will have no company sections and will say so; Generate runs the research.</p> : null}
        <form action={buildSheetAction.bind(null, roleId, roundId)} className="space-y-2">
          <input type="hidden" name="mode" value="app_data" />
          <SheetExtrasPicker chosen={extras} search={false} />
          <SubmitButton
            lastRun={aiLastRun(`sheet-build:${roundId}`)}
            title="Build the sheet from what the app already knows, no web search"
            icon={<Database />}
            variant="secondary"
            disabled={!writer.ready}
            pending="Writing… about a minute"
          >
            Build from the app
          </SubmitButton>
        </form>
      </div>
    </div>
  );
}


/** A bank question at least this alike is picked by default; the user can pick another or add the question as new. */
const FILE_UNDER_BY_DEFAULT = 0.8;
export default async function CheatSheetPage({
  params,
  searchParams,
}: {
  params: Promise<{ roleId: string; roundId: string }>;
  searchParams: Promise<{ error?: string; ok?: string }>;
}) {
  const { roleId, roundId } = await params;
  const sp = await searchParams;
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  let round;
  try {
    round = roundRef(db, roleId, roundId);
  } catch (err) {
    if (err instanceof SheetError) notFound();
    throw err;
  }
  const ai = await aiForTasks(["sheet-research", "sheet-compose", "sheet-sort", "interviewer-profile"]);
  const people = roundInterviewerViews(db, roundId);
  const sheet = getSheet(db, roundId);
  const onRound = sheet ? null : roundSheetFor(db, roundId);
  const original = sheet ? getSheetById(db, sheet.id)?.original ?? null : null;
  const context = sheetContext(db, round);
  const jobProfile = getJobProfile(db, roleId);
  // A sheet keeps its own sections; a first build starts from the ones the job's role profile turns on.
  const extras = sheet ? normalizeExtras({ keys: sheet.content.extras, custom: sheet.content.custom }) : (context.profile?.extras ?? normalizeExtras(null));
  const prompt = promptPackText({ ...context, extras });
  const nothingFound = sheet && (sheet.mode === "generate" || sheet.mode === "app_data") ? emptyExtras(sheet.content) : [];
  const sheetOff = sheetOffFor(db, roleId);
  const stored = storedResearch(db, round.companyId, "", sheetOff);
  const brief = briefResearch(db, round.companyId, sheetOff);
  const onFile = brief
    ? { at: brief.at, sections: brief.sections, lines: brief.research.items.length, old: Date.now() - brief.at.getTime() > RESEARCH_FRESH_DAYS * 86_400_000 }
    : null;
  const when = [formatDate(round.date, true), formatTime(round.time)].filter(Boolean).join(", ");
  const logistics = [
    `${round.name}, ${when}`,
    people.length ? `with ${people.map((p) => (p.role ? `${p.name} (${p.role})` : p.name)).join(", ")}` : null,
    round.notes,
  ]
    .filter(Boolean)
    .join(" · ");
  const noResearch = sheet ? researchWarning(sheet) : null;
  const asFile = Boolean(sheet && original) && opensAsFile(sheet?.content ?? {});
  const shorten = sheet && asFile ? await shortenSize(ctx, sheet) : null;
  const problems = sheet && !asFile ? sheetProblems(db, sheet.content) : [];
  const extra = sheetLogistics(db, round);
  const expected = sheet?.content.sections.expected ?? [];
  const lookAlikes = saveBackMatches(db, expected.map((it) => it.label));
  const flags = sheet ? markedLines(sheet.content) : 0;
  const view = sheet ? (
    <SheetView
      title={round.company ?? round.roleTitle}
      logistics={logistics}
      extra={extra}
      content={sheet.content}
      sources={sheet.sources}
      asOf={sheet.researchAt ? `Research as of ${formatDate(sheet.researchAt.toISOString().slice(0, 10), true)}` : null}
    />
  ) : null;

  return (
    <div className="space-y-6">
      <style>{SHEET_CSS}</style>
      <PageHeader
        crumbs={[...jobCrumbs({ id: roleId, title: round.roleTitle, company: round.company, companyId: round.companyId }), { label: round.name, href: `/jobs/${roleId}/interview/${roundId}` }]}
        title={`Cheat sheet: ${round.name}`}
        icon={<ClipboardList className="size-7 text-accent-text" aria-hidden />}
        actions={
          <div className="flex flex-wrap items-center gap-4">
            <Link href={`/jobs/${roleId}?open=round-${roundId}#round-${roundId}`} title={`Open the ${round.roleTitle} job page`} className="inline-flex items-center gap-1.5 text-sm font-bold text-accent-text">
              <ArrowLeft className="size-4" aria-hidden />
              {backToJobLabel(round.company)}
            </Link>
            <Link href={`/jobs/${roleId}/interview/${roundId}`} className="inline-flex items-center gap-1.5 text-sm font-bold text-accent-text">
              <CalendarDays className="size-4" aria-hidden />
              Interview page
            </Link>
            <Link href="/cheat-sheets" className="inline-flex items-center gap-1.5 text-sm font-bold text-accent-text">
              <ClipboardList className="size-4" aria-hidden />
              All cheat sheets
            </Link>
            {sheet && !asFile ? <PrintButton /> : null}
          </div>
        }
      >
        {when}
      </PageHeader>

      {sp.error ? <Banner tone="error">{sp.error}</Banner> : null}
      {sp.ok ? <Banner tone="ok">{sp.ok}</Banner> : null}
      <p className="text-sm text-muted">
        {jobProfile?.active ? `Written for: ${profileLabel(jobProfile)}. ` : jobProfile ? "This job's role profile is not saved yet, so sheets use the standard layout. " : "Sheets use the standard layout. "}
        <Link href={`/jobs/${roleId}/sheet-profile`} title="Set the role, industry and level this job's cheat sheets are written for" className="font-bold text-accent-text">
          {jobProfile ? "Change the structure" : "Set the structure by role"}
        </Link>
      </p>

      <Card title="Who you're meeting" icon={<Users />}>
        {people.length ? (
          <>
            <p className="mb-3 text-sm text-muted">
              On their LinkedIn profile, choose More, then Save to PDF, and upload the file here. Email, phone and links are removed before the AI reads it; only a
              short work-history summary is kept, never the PDF.
            </p>
            <ul className="grid gap-3 md:grid-cols-2">
              {people.map((p) => (
                <Interviewer key={p.id} roleId={roleId} roundId={roundId} p={p} hasKey={ai["interviewer-profile"].ready} />
              ))}
            </ul>
          </>
        ) : (
          <p className="text-sm text-muted">
            No interviewers on this interview yet. Add them under{" "}
            <Link className="font-bold text-accent-text underline" href={`/jobs/${roleId}?open=round-${roundId}#round-${roundId}`}>
              Edit or reschedule
            </Link>
            , then add their LinkedIn profiles here.
          </p>
        )}
      </Card>

      {sheet ? (
        <>
          <div className="flex flex-wrap items-center gap-3 text-sm text-muted">
            <span>
              {MODE_LABELS[sheet.mode]}{sheet.content.imported?.shortened ? ", shortened by AI" : ""}, saved {formatDate(sheet.updatedAt.toISOString().slice(0, 10), true)}.
            </span>
            {flags ? <span className="font-bold text-product">{flags} marked {flags === 1 ? "line" : "lines"} to check.</span> : null}
            <span>
              Marks: <span className="cs-tag cs-tag-fill_in">{FLAG_LABELS.fill_in}</span> a detail only you can supply ·{" "}
              <span className="cs-tag cs-tag-unverified">{FLAG_LABELS.unverified}</span> ·{" "}
              <span className="cs-tag cs-tag-unsourced">{FLAG_LABELS.unsourced}</span> · small numbers are sources.
            </span>
          </div>
          {nothingFound.length && !noResearch ? (
            <Banner tone="warn">
              <p className="font-bold">Nothing found for: {nothingFound.join(", ")}.</p>
              <p className="mt-1">
                You added {nothingFound.length === 1 ? "this section" : "these sections"}, but research had nothing with a source for {nothingFound.length === 1 ? "it" : "them"}, so{" "}
                {nothingFound.length === 1 ? "it is" : "they are"} left off rather than guessed. Under &quot;Rebuild or import again&quot;, Generate with &quot;Search the web again&quot; ticked
                tries once more, or write the lines yourself under "Edit the sheet".
              </p>
            </Banner>
          ) : null}
          {noResearch ? (
            <Banner tone="warn">
              <p className="font-bold">{BUILD_WARNINGS[noResearch]}</p>
              <p className="mt-1">The company sections of this sheet are empty, so the rest is spread over the three columns.</p>
              <div className="mt-2 flex flex-wrap items-center gap-4">
                <form action={buildSheetAction.bind(null, roleId, roundId)}>
                  <input type="hidden" name="mode" value="generate" />
                  <input type="hidden" name="refresh" value="1" />
                  <SubmitButton
                    lastRun={aiLastRun(`sheet-build:${roundId}`)}
                    title="Search the web for the company and write the sheet again (uses your AI service)"
                    icon={<Sparkles />}
                    disabled={!ai["sheet-research"].ready || !ai["sheet-compose"].ready || !round.companyId}
                    pending="Researching and writing… 1 to 3 minutes"
                  >
                    {noResearch === "no_stored_research" ? "Run research and rebuild" : "Run Generate again"}
                  </SubmitButton>
                </form>
                {round.companyId ? (
                  <Link href={`/companies/${round.companyId}#research`} title="Open the company page to add a research brief" className="inline-flex items-center gap-1.5 font-bold text-accent-text underline">
                    <Globe className="size-4" aria-hidden />
                    Add a research brief
                  </Link>
                ) : (
                  <span>Add the company to this job first.</span>
                )}
              </div>
            </Banner>
          ) : null}
          {problems.length ? (
            <Banner tone="warn">
              <p className="font-bold">
                {problems.length} {problems.length === 1 ? "line" : "lines"} to check before you rely on this sheet. Nothing was rewritten: fix them under Edit the sheet, or verify the fact.
              </p>
              <ul className="mt-1 list-disc pl-5">
                {problems.map((p, i) => (
                  <li key={i}>
                    <span className="font-bold">{problemPlace(p)}.</span> {PROBLEM_LABELS[p.kind]}: {p.message}
                  </li>
                ))}
              </ul>
            </Banner>
          ) : null}
          <ImportNotice content={sheet.content} hasFile={Boolean(original)} shortenHref={shorten ? "#shorten" : undefined} />
          {shorten ? <ShortenSheet sheetId={sheet.id} size={shorten} lines={sheet.content.imported?.lines ?? 0} /> : null}
          {asFile && original ? (
            <>
              <SheetOriginal sheetId={sheet.id} name={original.name} mimeType={original.mimeType} open />
              {sheet.content.imported?.kept ? (
                <CollapsibleCard title="One-page version, incomplete" icon={<ClipboardList />} summary={layoutFit(sheet.content)}>
                  {view}
                </CollapsibleCard>
              ) : null}
            </>
          ) : (
            <>
              {view}
              <p className="text-xs text-muted">If it prints on more than one page, shorten it under Edit the sheet.</p>
            </>
          )}

          <CollapsibleCard title="Edit the sheet" icon={<Pencil />}>
            <SheetEditor action={editSheetAction.bind(null, roleId, roundId)} content={sheet.content} />
          </CollapsibleCard>

          {original && !asFile ? <SheetOriginal sheetId={sheet.id} name={original.name} mimeType={original.mimeType} /> : null}

          <CollapsibleCard title="Save parts into the app" icon={<ClipboardCheck />}>
            <form action={saveSheetPartsAction.bind(null, roleId, roundId)} className="space-y-3 text-sm">
              {expected.length ? (
                <table className="w-full border-collapse">
                  <thead>
                    <tr className="text-left text-xs text-muted">
                      <th className="py-1 pr-3">Expected question</th>
                      <th className="py-1 pr-3">In your bank</th>
                      <th className="py-1 pr-3">Add to bank</th>
                      <th className="py-1">Answer to Library as a draft</th>
                    </tr>
                  </thead>
                  <tbody>
                    {expected.map((it, i) => (
                      <tr key={i} className="border-t border-line align-top">
                        <td className="py-1.5 pr-3">{it.label || it.text}</td>
                        <td className="py-1.5 pr-3">
                          {lookAlikes[i]?.length ? (
                            <select
                              name={`into_${i}`}
                              defaultValue={(lookAlikes[i]?.[0]?.score ?? 0) >= FILE_UNDER_BY_DEFAULT ? lookAlikes[i]?.[0]?.id : ""}
                              className={`${selectClass} w-full max-w-md border-product`}
                              aria-label={`Where to file "${it.label}"`}
                            >
                              {lookAlikes[i]?.map((q) => (
                                <option key={q.id} value={q.id}>
                                  File under “{q.text.slice(0, 70)}” ({similarityLabel(q.score)})
                                </option>
                              ))}
                              <option value="">Add as a new question</option>
                            </select>
                          ) : (
                            <span className="text-muted">New</span>
                          )}
                        </td>
                        <td className="py-1.5 pr-3">
                          <input type="checkbox" name="question" value={i} defaultChecked disabled={!it.label} className="size-4 accent-[var(--accent)]" />
                        </td>
                        <td className="py-1.5">
                          <input type="checkbox" name="answer" value={i} disabled={!it.label || !it.text} className="size-4 accent-[var(--accent)]" />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="text-muted">No expected questions on this sheet.</p>
              )}
              <label className="flex items-center gap-2">
                <input type="checkbox" name="ask" value="1" className="size-4 accent-[var(--accent)]" />
                Copy the questions to ask into this interview&apos;s notes
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" name="company" value="1" className="size-4 accent-[var(--accent)]" />
                Copy the sourced company lines into the company&apos;s research notes
              </label>
              <p className="text-xs text-muted">Answer drafts keep only verified facts; anything else shows as a gap to fill in the Library.</p>
              <SubmitButton title="Save the parts you ticked into the sheet" icon={<ClipboardCheck />} variant="secondary" pending="Saving…">
                Save ticked parts
              </SubmitButton>
            </form>
          </CollapsibleCard>

          <CollapsibleCard title="Rebuild or import again" icon={<Sparkles />}>
            <p className="mb-3 text-sm text-muted">The current sheet is kept as the previous version, so you can undo once.</p>
            <BuildOptions roleId={roleId} roundId={roundId} ai={ai} hasCompany={Boolean(round.companyId)} prompt={prompt} stored={stored ? { at: stored.at, count: stored.research.items.length } : null} rebuild extras={extras} onFile={onFile} />
          </CollapsibleCard>

          <div className="flex flex-wrap gap-3">
            {sheet.canUndo ? (
              <form action={undoSheetAction.bind(null, roleId, roundId)}>
                <Button title="Put back the sheet as it was before your last save" type="submit" variant="secondary" icon={<Undo2 />}>
                  Undo last change
                </Button>
              </form>
            ) : null}
            <form action={deleteSheetAction.bind(null, roleId, roundId)}>
              <Button title="Delete this cheat sheet for good" type="submit" variant="danger" icon={<Trash2 />}>
                Delete this sheet
              </Button>
            </form>
          </div>
        </>
      ) : (
        <Card title="Build the cheat sheet" icon={<ClipboardList />}>
          {onRound ? (
            <p className="mb-4 rounded-lg bg-surface-2 px-4 py-3 text-sm text-text">
              This round already has a sheet attached:{" "}
              <Link href={onRound.href} className="font-bold text-accent-text hover:underline">
                {onRound.title}
              </Link>
              . Build one here only if you want a second one; the attached sheet stays as it is.
            </p>
          ) : null}
          <p className="mb-4 text-sm text-muted">Pick a way to make it. Each one saves here, in the same one-page layout you can edit and print.</p>
          <BuildOptions roleId={roleId} roundId={roundId} ai={ai} hasCompany={Boolean(round.companyId)} prompt={prompt} stored={stored ? { at: stored.at, count: stored.research.items.length } : null} rebuild={false} extras={extras} onFile={onFile} />
        </Card>
      )}
    </div>
  );
}
