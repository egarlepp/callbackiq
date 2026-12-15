import Link from "next/link";
import { AnswersDocumentForm } from "./import-form";
import { PageHeader } from "@/components/ui";
import { requireUnlocked } from "@/lib/app/server";
import { listAnswerDocuments } from "@/lib/services/library";

const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const STATUS = { pending: "not read yet", parsed: "waiting for your review", reviewed: "added to the library", failed: "failed" } as const;

export default async function AnswersImportPage() {
  const ctx = await requireUnlocked();
  const docs = listAnswerDocuments(ctx.database.db);
  return (
    <>
      <PageHeader title="Seed the library from your answers" eyebrow="Library">
        Add a document of answers you have already prepared, such as an interview playbook. Claude splits each answer into sentences in
        your own words and links every claim to a fact you have verified. Claims without a verified fact arrive as gaps, and every
        answer arrives as a draft for you to check.
      </PageHeader>
      {docs.length ? (
        <section className="mb-10">
          <h2 className="mb-3 text-lg font-bold text-ink">Your documents</h2>
          <ul className="divide-y divide-line rounded-xl border border-line bg-surface px-5 text-sm">
            {docs.map((d) => (
              <li key={d.id} className="flex flex-wrap gap-3 py-2">
                <Link href={`/library/import/${d.id}`} className="font-semibold text-accent-text underline">{d.title}</Link>
                <span className="text-muted">{STATUS[d.status as keyof typeof STATUS] ?? d.status}</span>
                <span className="ml-auto text-muted">{dateFmt.format(d.createdAt)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <AnswersDocumentForm />
    </>
  );
}
