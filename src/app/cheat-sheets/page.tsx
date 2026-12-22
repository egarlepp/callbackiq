import { SortableTable } from "@/components/sortable-table";
import { Archive, BriefcaseBusiness, Building2, CalendarClock, ClipboardList, Layers, Paperclip } from "lucide-react";
import { RoundKindIcon } from "@/components/round-kind-icon";
import { groupSheets, parseSheetView, SHEET_VIEW_LABELS, SHEET_VIEW_TITLES, SHEET_VIEWS, type SheetGroup, type SheetView } from "@/lib/cheatsheet/index-groups";
import { AttachSheetForm } from "@/components/attach-sheet-form";
import { companies } from "@/lib/db/schema";
import { jobOptions } from "@/lib/services/jobs";
import Link from "next/link";
import type { ReactNode } from "react";
import { CompanyBadge } from "@/components/company-badge";
import { Banner, ButtonLink, Card, CellLink, CollapsibleCard, PageHeader } from "@/components/ui";
import { companyHref, interviewHref, jobHref, personHref } from "@/lib/links";
import { requireUnlocked } from "@/lib/app/server";
import { MODE_SHORT } from "@/lib/cheatsheet/model";
import { formatDate, formatTime, localIsoDate, relativeDay } from "@/lib/jobs/calendar";
import { companyLook } from "@/lib/jobs/company-look";
import { lacksSheet, sheetIndex, stepLabel, stepRefs, type SheetIndexRow } from "@/lib/services/cheat-sheets";

export const dynamic = "force-dynamic";

export default async function CheatSheetsPage({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string; view?: string }> }) {
  const sp = await searchParams;
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  const today = localIsoDate(new Date());
  const rows = sheetIndex(db);
  const jobs = jobOptions(db);
  const rounds: Record<string, { id: string; label: string; name: string; date: string | null }[]> = {};
  const stepDates = new Map(rows.flatMap((r) => (r.roundId && r.step ? [[r.step.id, r.date] as const] : [])));
  for (const step of stepRefs(db).byId.values()) {
    (rounds[step.roleId] ??= []).push({ id: `step:${step.id}`, label: `${stepLabel(step)} (the round)`, name: step.name, date: stepDates.get(step.id) ?? null });
  }
  for (const r of [...rows].reverse()) {
    if (!r.roundId || !r.roleId) continue;
    (rounds[r.roleId] ??= []).push({ id: r.roundId, label: `Interview: ${r.name}, ${formatDate(r.date, true)}${r.sheet ? " (has a sheet: replaced, undo once)" : ""}`, name: r.name, date: r.date });
  }
  const companyNames = db.select({ name: companies.name }).from(companies).orderBy(companies.name).all().map((c) => c.name);
  const view = parseSheetView(sp.view);
  const active = rows.filter((r) => !r.jobClosed);
  const closed = rows.filter((r) => r.jobClosed);
  const needed = active.filter((r) => r.date >= today && lacksSheet(r)).reverse();
  const groups = groupSheets(active, view, today);
  const closedGroups = groupSheets(closed, "role", today);
  const closedCount = closedGroups.reduce((n, g) => n + g.rows.length, 0);
  return (
    <>
      <PageHeader title="Cheat sheets">
        One page per interview to read just before the call. Each sheet is stored with its interview and shows on its job; this page
        lists them all. To make one, pick the interview and choose how to build it, or attach one you already have.
      </PageHeader>

      {sp.error ? <Banner tone="error">{sp.error}</Banner> : null}
      {sp.ok ? <Banner tone="ok">{sp.ok}</Banner> : null}

      <CollapsibleCard title="Attach a sheet you already have" icon={<Paperclip />} summary="From an earlier meeting, or one you built" className="mb-8" open={Boolean(sp.error)}>
        <AttachSheetForm tie={{ kind: "any", jobs, rounds, companies: companyNames }} back="/cheat-sheets" />
      </CollapsibleCard>

      {rows.length === 0 ? (
        <Card title="No interviews yet" icon={<ClipboardList />}>
          <p className="text-sm text-muted">To build a sheet, add a job and its interview first. To keep one you already have, attach it above.</p>
          <div className="mt-4">
            <ButtonLink title="Open your jobs to build a sheet for an interview" href="/jobs" icon={<BriefcaseBusiness />}>
              Go to jobs
            </ButtonLink>
          </div>
        </Card>
      ) : (
        <div className="space-y-8">
          {needed.length ? (
            <Card title="Coming up without a sheet" icon={<ClipboardList />} padded={false}>
              <ul className="divide-y divide-line">
                {needed.map((r) => (
                  <li key={r.roundId ?? r.sheetId} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-5 py-3 text-sm">
                    <div className="flex min-w-0 items-center gap-3">
                      <CompanyBadge look={companyLook(r.company, r.companyIcon, r.companyColor)} />
                      <div>
                        <div className="font-bold text-ink">
                          {r.company ?? "No company"}: {r.name}
                        </div>
                        <div className="text-xs text-muted">
                          {formatDate(r.date, true)}
                          {r.time ? `, ${formatTime(r.time)}` : ""} · {relativeDay(today, r.date)} · {r.title}
                        </div>
                      </div>
                    </div>
                    <Link href={r.href} className="inline-flex items-center gap-1.5 font-bold text-accent-text hover:underline">
                      <ClipboardList className="size-3.5" aria-hidden />
                      Build one
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}

          <section aria-label="Your cheat sheets">
            <ViewToggle view={view} />
            <div className="space-y-8">
              {view !== "upcoming" && groups.length === 0 ? <p className="text-sm text-muted">No sheets for active jobs yet.</p> : null}
              {groups.map((g) => (
                <SheetGroupSection key={g.key} group={g} view={view} today={today} tableId={`${view.slice(0, 2)}${groups.indexOf(g)}`} />
              ))}
            </div>
          </section>

          {closedCount ? (
            <CollapsibleCard
              title="Closed jobs"
              icon={<Archive />}
              summary={`${closedCount} ${closedCount === 1 ? "sheet" : "sheets"} from jobs that are closed or whose offer was answered`}
            >
              <div className="space-y-8">
                {closedGroups.map((g, i) => (
                  <SheetGroupSection key={g.key} group={g} view="role" today={today} tableId={`cl${i}`} />
                ))}
              </div>
            </CollapsibleCard>
          ) : null}
        </div>
      )}
    </>
  );
}

const VIEW_ICONS: Record<SheetView, typeof Building2> = {
  upcoming: CalendarClock,
  company: Building2,
  role: BriefcaseBusiness,
  round: Layers,
};

/** The toggle that picks how the list is grouped; the pick is kept in the URL. */
function ViewToggle({ view }: { view: SheetView }) {
  return (
    <div className="mb-5 flex flex-wrap items-center gap-3">
      <span className="text-sm font-bold text-ink">Show by</span>
      <nav aria-label="Group cheat sheets by" className="inline-flex rounded-lg border border-line bg-surface p-1">
        {SHEET_VIEWS.map((v) => {
          const Icon = VIEW_ICONS[v];
          const on = v === view;
          return (
            <Link
              key={v}
              href={v === "upcoming" ? "/cheat-sheets" : `/cheat-sheets?view=${v}`}
              title={SHEET_VIEW_TITLES[v]}
              aria-current={on ? "page" : undefined}
              scroll={false}
              className={`inline-flex items-center gap-2 rounded-md px-3.5 py-1.5 text-sm font-bold transition-colors ${
                on ? "bg-thead text-white" : "text-muted hover:bg-surface-2 hover:text-ink"
              }`}
            >
              <Icon className="size-4" aria-hidden />
              {SHEET_VIEW_LABELS[v]}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}

/** One group's heading and its table. */
function SheetGroupSection({ group, view, today, tableId }: { group: SheetGroup; view: SheetView; today: string; tableId: string }) {
  const empty = group.key === "upcoming" ? "No sheets for upcoming interviews yet." : group.key === "past" ? "No sheets for past interviews." : "No sheets.";
  const count = group.rows.length;
  let heading: ReactNode = group.label;
  if (view === "company" && group.companyId) heading = <Link href={companyHref(group.companyId)} title={`Open ${group.label}`} className="hover:text-accent-text hover:underline">{group.label}</Link>;
  if (view === "role" && group.roleId) heading = <Link href={jobHref(group.roleId)} title={`Open the ${group.label} job`} className="hover:text-accent-text hover:underline">{group.label}</Link>;
  const icon =
    view === "company" || view === "role" ? (
      <CompanyBadge look={companyLook(group.company, group.companyIcon, group.companyColor)} />
    ) : view === "round" ? (
      <RoundKindIcon icon={group.roundIcon} className="size-5 shrink-0 text-accent-text" />
    ) : null;
  return (
    <section>
      <div className="mb-3 flex items-center gap-3">
        {icon}
        <div>
          <h2 className="flex items-center gap-2 text-lg font-bold text-ink">
            {heading}
            {view !== "upcoming" || count ? <span className="rounded-full bg-surface-2 px-2 py-0.5 text-xs font-bold text-muted">{count}</span> : null}
          </h2>
          {group.sub ? <p className="text-xs text-muted">{group.sub}</p> : null}
        </div>
      </div>
      <SheetTable id={tableId} caption={`${group.label} cheat sheets`} rows={group.rows} today={today} empty={empty} hideJob={view === "role"} />
    </section>
  );
}

function SheetTable({ id, caption, rows, today, empty, hideJob }: { id: string; caption: string; rows: readonly SheetIndexRow[]; today: string; empty: string; hideJob: boolean }) {
  return (
    <>
      {rows.length ? (
        <SortableTable
          id={id}
          caption={caption}
          columns={[
            { key: "sheet", label: "Sheet" },
            ...(hideJob ? [] : [{ key: "job", label: "Job" }]),
            { key: "round", label: "Round" },
            { key: "when", label: "When", tdClassName: "whitespace-nowrap" },
            { key: "meeting", label: "Meeting" },
            { key: "made", label: "Made" },
            { key: "check", label: "To check" },
          ]}
          rows={rows.map((r) => ({
            key: r.sheetId ?? r.roundId ?? r.href,
            sort: {
              sheet: r.sheetName ?? r.name,
              job: `${r.company ?? ""} ${r.title ?? ""}`.trim() || null,
              round: r.step ? r.step.number : null,
              when: `${r.date} ${r.time ?? ""}`,
              meeting: r.interviewers[0] ?? null,
              made: r.sheet ? r.sheet.updatedAt.getTime() : null,
              check: r.sheet?.marked || null,
            },
            cells: {
              sheet: (
                <Link href={r.href} className="inline-flex items-center gap-1.5 font-bold text-ink hover:text-accent-text hover:underline">
                  <ClipboardList className="size-3.5" aria-hidden />
                  {r.sheetName ?? r.name}
                </Link>
              ),
              job: (
                <>
                  {r.companyId && r.company ? (
                    <CellLink href={companyHref(r.companyId)} className="font-bold">
                      {r.company}
                    </CellLink>
                  ) : (
                    <span className="font-bold text-ink">No company</span>
                  )}
                  <span className="block">
                    {r.roleId && r.title ? <CellLink href={jobHref(r.roleId)} className="font-normal">{r.title}</CellLink> : <span className="text-muted">{r.title ?? "Company only"}</span>}
                  </span>
                </>
              ),
              round: <RoundCell row={r} />,
              when: (
                <>
                  {r.roundId && r.roleId ? <CellLink href={interviewHref(r.roleId, r.roundId)}>{formatDate(r.date, true)}</CellLink> : formatDate(r.date, true)}
                  <span className="block text-xs text-muted">{r.date >= today ? relativeDay(today, r.date) : r.time ? formatTime(r.time) : ""}</span>
                </>
              ),
              meeting: r.people.length ? (
                <span>
                  {r.people.map((p, i) => (
                    <span key={p.id}>
                      {i ? ", " : null}
                      {p.companyId ? <CellLink href={personHref(p.companyId, p.id)} className="font-normal">{p.name}</CellLink> : p.name}
                    </span>
                  ))}
                </span>
              ) : <span className="text-muted">{r.roundId ? "Not set" : "Not an interview here"}</span>,
              made: r.sheet ? (
                <>
                  {MODE_SHORT[r.sheet.mode]}
                  {r.sheet.shortened ? ", shortened by AI" : null}
                  <span className="block text-xs text-muted">{formatDate(r.sheet.updatedAt.toISOString().slice(0, 10), true)}</span>
                </>
              ) : (
                ""
              ),
              check: r.sheet?.marked ? <span className="font-bold text-product">{r.sheet.marked}</span> : <span className="text-muted">None</span>,
            },
          }))}
        />
      ) : (
        <p className="text-sm text-muted">{empty}</p>
      )}
    </>
  );
}

/** Which round of the job a sheet belongs to, and whether through its interview. */
function RoundCell({ row }: { row: SheetIndexRow }) {
  if (!row.step) return <span className="text-muted">{row.roundId ? "Not in the rounds" : "None"}</span>;
  const label = stepLabel(row.step);
  return (
    <>
      {row.roleId ? (
        <CellLink href={`/jobs/${row.roleId}?step=${row.step.id}#step-${row.step.id}`} className="font-normal">
          {label}
        </CellLink>
      ) : (
        label
      )}
      <span className="block text-xs text-muted">{row.roundId ? "Its interview" : "Attached to the round"}</span>
    </>
  );
}
