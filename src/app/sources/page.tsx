import Link from "next/link";
import { SortableTable } from "@/components/sortable-table";
import { Banner, CellLink, Chip, PageHeader } from "@/components/ui";
import { ImportsTabs } from "@/components/imports-tabs";
import { companyHref, interviewHref, jobHref } from "@/lib/links";
import { requireUnlocked } from "@/lib/app/server";
import { listSources } from "@/lib/services/sources";
import { IMPORT_STATUS as STATUS } from "@/components/import-status";


function kindLabel(s: { kind: string; format: string }): string {
  if (s.format === "audio") return "Recording";
  return s.kind === "notes" ? "Notes" : "Transcript";
}

export default async function SourcesPage({ searchParams }: { searchParams: Promise<{ ok?: string }> }) {
  const { ok } = await searchParams;
  const ctx = await requireUnlocked();
  const sources = listSources(ctx.database.db);
  return (
    <>
      <PageHeader title="Imports" eyebrow="Transcripts, notes and recordings">
        Everything you have imported, each encrypted on this computer. Open one to see the steps left on it.
      </PageHeader>
      <ImportsTabs active="imported" count={sources.length} />
      {ok ? <Banner tone="ok">{ok}</Banner> : null}
      {sources.length === 0 ? (
        <p className="rounded-xl border border-line bg-surface p-6 text-sm">
          Nothing imported yet. <Link href="/import" className="font-bold text-accent-text underline">Import a transcript</Link>.
        </p>
      ) : (
        <SortableTable
          id="src"
          caption="Imported"
          columns={[
            { key: "title", label: "Title" },
            { key: "kind", label: "Kind" },
            { key: "company", label: "Company" },
            { key: "role", label: "Role" },
            { key: "date", label: "Date", tdClassName: "whitespace-nowrap" },
            { key: "status", label: "Status" },
          ]}
          rows={sources.map((s) => ({
            key: s.id,
            sort: { title: s.title, kind: kindLabel(s), company: s.company, role: s.role, date: s.interviewDate, status: STATUS[s.status]?.label ?? s.status },
            cells: {
              title: (
                <Link href={`/sources/${s.id}`} className="font-bold text-ink underline decoration-line-2 underline-offset-4 hover:decoration-accent">
                  {s.title}
                </Link>
              ),
              kind: kindLabel(s),
              company: s.company && s.companyId ? <CellLink href={companyHref(s.companyId)}>{s.company}</CellLink> : (s.company ?? "–"),
              role: s.role && s.roleId ? <CellLink href={jobHref(s.roleId)}>{s.role}</CellLink> : (s.role ?? "–"),
              date: s.interviewDate && s.roleId && s.roundId ? <CellLink href={interviewHref(s.roleId, s.roundId)}>{s.interviewDate}</CellLink> : (s.interviewDate ?? "–"),
              status: <Chip tone={STATUS[s.status]?.tone}>{STATUS[s.status]?.label ?? s.status}</Chip>,
            },
          }))}
        />
      )}
    </>
  );
}
