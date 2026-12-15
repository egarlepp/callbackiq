import Link from "next/link";
import { LibraryStatusChip } from "@/components/cited-answer";
import { FileUp, Layers } from "lucide-react";
import { Banner, ButtonLink, CATEGORY_LABELS, CATEGORY_TONES, Chip, METHODOLOGY_LABELS, MethodologyToggle, PageHeader } from "@/components/ui";
import { requireUnlocked } from "@/lib/app/server";
import { DEFAULT_METHODOLOGY, type Methodology } from "@/lib/db/schema";
import { listAnswerDocuments, listLibrary } from "@/lib/services/library";

const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const ORIGIN_LABELS = { attempt: "from practice", imported: "imported", manual: "written by you", ai: "from an AI answer" } as const;

type Params = { method?: string; status?: string; imported?: string; skipped?: string; deleted?: string };

export default async function LibraryPage({ searchParams }: { searchParams: Promise<Params> }) {
  const sp = await searchParams;
  const methodology: Methodology = sp.method === "demo" ? "demo" : DEFAULT_METHODOLOGY;
  const status = sp.status === "verified" || sp.status === "draft" ? sp.status : undefined;
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  const items = listLibrary(db, { methodology, status });
  const docs = listAnswerDocuments(db).filter((d) => d.status !== "reviewed");
  const verified = items.filter((i) => i.status === "verified" && !i.stale).length;
  const now = new Date();
  const due = items.filter((i) => i.status === "verified" && (!i.drillDueAt || i.drillDueAt <= now)).length;
  const href = (over: Partial<Params>) => {
    const q = new URLSearchParams();
    const m = over.method ?? methodology;
    if (m !== DEFAULT_METHODOLOGY) q.set("method", m);
    const st = "status" in over ? over.status : status;
    if (st) q.set("status", st);
    const s = q.toString();
    return s ? `/library?${s}` : "/library";
  };

  return (
    <>
      <PageHeader title="My best answers" eyebrow="Practice">
        One best answer per question for each methodology. Every claim cites a fact you verified on your{" "}
        <Link href="/profile" className="font-semibold text-accent-text underline">profile</Link>, or is marked as a gap. An answer can be marked verified only when it
        has no gaps, and it is flagged for a re-check when a fact it cites changes.
      </PageHeader>
      {sp.imported ? (
        <Banner tone="ok">
          Added {sp.imported} draft answer{sp.imported === "1" ? "" : "s"} to your library
          {sp.skipped && sp.skipped !== "0" ? `; ${sp.skipped} skipped because a verified answer was already there` : ""}. Open each one to
          fill its gaps and verify it.
        </Banner>
      ) : null}
      {sp.deleted ? <Banner tone="ok">Answer deleted.</Banner> : null}

      <MethodologyToggle current={methodology} hrefFor={(m) => href({ method: m })} />

      <div className="mb-6 flex flex-wrap items-center gap-4 text-sm">
        <ButtonLink title="Flashcard drill of your best answers, due ones first" href={`/library/drill${methodology === DEFAULT_METHODOLOGY ? "" : `?method=${methodology}`}`} icon={<Layers />}>
          Drill flashcards{due ? ` (${due} due)` : ""}
        </ButtonLink>
        <ButtonLink title="Pull best answers out of a document you already have" href="/library/import" variant="secondary" icon={<FileUp />}>
          Seed from a document
        </ButtonLink>
        <span className="ml-auto flex gap-3 text-muted">
          <Link href={href({ status: undefined })} aria-current={!status ? "page" : undefined} className={!status ? "font-bold text-ink" : ""}>All</Link>
          <Link href={href({ status: "verified" })} aria-current={status === "verified" ? "page" : undefined} className={status === "verified" ? "font-bold text-ink" : ""}>Verified</Link>
          <Link href={href({ status: "draft" })} aria-current={status === "draft" ? "page" : undefined} className={status === "draft" ? "font-bold text-ink" : ""}>Drafts</Link>
        </span>
      </div>

      {docs.length ? (
        <Banner tone="info">
          Documents waiting for review:{" "}
          {docs.map((d, i) => (
            <span key={d.id}>
              {i ? ", " : ""}
              <Link href={`/library/import/${d.id}`} className="font-semibold text-accent-text underline">{d.title}</Link>
            </span>
          ))}
        </Banner>
      ) : null}

      {items.length === 0 ? (
        <p className="text-sm text-muted">
          No {METHODOLOGY_LABELS[methodology]} answers {status ? `marked ${status} ` : ""}yet. After a practice answer is scored, use{" "}
          <span className="font-bold text-ink">Save as my best answer</span> on its result page, or seed the library from your own document of
          prepared answers.
        </p>
      ) : (
        <>
          <p className="mb-3 text-sm text-muted">
            {items.length} answer{items.length === 1 ? "" : "s"}, {verified} verified and up to date.
          </p>
          <ul className="divide-y divide-line rounded-xl border border-line bg-surface px-5 text-sm">
            {items.map((i) => (
              <li key={i.id} className="flex flex-wrap items-start gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <Link href={`/library/${i.id}`} className="font-semibold text-ink hover:text-accent-text hover:underline">{i.question}</Link>
                  <span className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                    <Chip tone={CATEGORY_TONES[i.category]}>{CATEGORY_LABELS[i.category]}</Chip>
                    <span>{ORIGIN_LABELS[i.origin]}</span>
                    {i.gaps ? <span className="text-product">{i.gaps} gap{i.gaps === 1 ? "" : "s"}</span> : null}
                    {i.drillCount ? <span>drilled {i.drillCount}×{i.lastDrilledAt ? `, last ${dateFmt.format(i.lastDrilledAt)}` : ""}</span> : null}
                  </span>
                </div>
                <LibraryStatusChip status={i.status} stale={i.stale} />
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
