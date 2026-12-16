import { Plus } from "lucide-react";
import Link from "next/link";
import { SortableTable } from "@/components/sortable-table";
import { Banner, ButtonLink, CellLink, Chip, PageHeader } from "@/components/ui";
import { companyHref, interviewHref, jobHref } from "@/lib/links";
import { requireUnlocked } from "@/lib/app/server";
import { listSources } from "@/lib/services/sources";

const STATUS: Record<string, { label: string; tone?: "people" | "process" | "product" | "danger" }> = {
  pending: { label: "Not extracted", tone: "process" },
  parsed: { label: "Awaiting review", tone: "product" },
  reviewed: { label: "In the bank", tone: "people" },
  failed: { label: "Extraction failed", tone: "danger" },
};

export default async function SourcesPage({ searchParams }: { searchParams: Promise<{ ok?: string }> }) {
  const { ok } = await searchParams;
  const ctx = await requireUnlocked();
  const sources = listSources(ctx.database.db);
  return (
    <>
      <PageHeader
        title="Sources"
        actions={
          <ButtonLink title="Import another transcript or document" href="/import" icon={<Plus />}>
            Import another
          </ButtonLink>
        }
      >
        Interview transcripts and notes you have imported. Each is encrypted on this computer.
      </PageHeader>
      {ok ? <Banner tone="ok">{ok}</Banner> : null}
      {sources.length === 0 ? (
        <p className="rounded-xl border border-line bg-surface p-6 text-sm">
          Nothing imported yet. <Link href="/import" className="font-bold text-accent-text underline">Import a transcript</Link>.
        </p>
      ) : (
        <SortableTable
          id="src"
          caption="Sources"
          columns={[
            { key: "title", label: "Title" },
            { key: "company", label: "Company" },
            { key: "role", label: "Role" },
            { key: "date", label: "Date", tdClassName: "whitespace-nowrap" },
            { key: "status", label: "Status" },
          ]}
          rows={sources.map((s) => ({
            key: s.id,
            sort: { title: s.title, company: s.company, role: s.role, date: s.interviewDate, status: STATUS[s.status]?.label ?? s.status },
            cells: {
              title: (
                <Link href={`/sources/${s.id}`} className="font-bold text-ink underline decoration-line-2 underline-offset-4 hover:decoration-accent">
                  {s.title}
                </Link>
              ),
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
