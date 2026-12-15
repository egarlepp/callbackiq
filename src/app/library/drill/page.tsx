import Link from "next/link";
import { UpgradeNote } from "@/components/upgrade-note";
import { rateDrillAction } from "../actions";
import { CitedAnswer } from "@/components/cited-answer";
import { Check, Repeat, Sparkles, Timer } from "lucide-react";
import { Banner, buttonClass, CATEGORY_LABELS, CATEGORY_TONES, Chip, METHODOLOGY_LABELS, MethodologyToggle, PageHeader } from "@/components/ui";
import { requireUnlocked } from "@/lib/app/server";
import { DEFAULT_METHODOLOGY, type Methodology } from "@/lib/db/schema";
import { getLibraryEntry, nextDrillCard } from "@/lib/services/library";
import { getRoleTargeting } from "@/lib/services/targeting";

const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const RATINGS = [
  ["again", "Missed it", "Back in 10 minutes"],
  ["hard", "Hard", "Shorter gap"],
  ["good", "Good", "Normal gap"],
  ["easy", "Easy", "Longer gap"],
] as const;
const ICONS = { again: <Repeat />, hard: <Timer />, good: <Check />, easy: <Sparkles /> } as const;
const UUID = /^[0-9a-f-]{36}$/i;

type Params = { method?: string; role?: string; drafts?: string; error?: string };

export default async function DrillPage({ searchParams }: { searchParams: Promise<Params> }) {
  const sp = await searchParams;
  const methodology: Methodology = sp.method === "demo" ? "demo" : DEFAULT_METHODOLOGY;
  const roleId = sp.role && UUID.test(sp.role) ? sp.role : undefined;
  const includeDrafts = sp.drafts === "1";
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  const role = roleId ? getRoleTargeting(db, roleId)?.role : undefined;
  const card = nextDrillCard(db, { methodology, roleId: role?.id, includeDrafts });
  const query = (over: { method?: string; drafts?: boolean } = {}) => {
    const q = new URLSearchParams();
    const m = over.method ?? methodology;
    if (m !== DEFAULT_METHODOLOGY) q.set("method", m);
    if (role) q.set("role", role.id);
    if (over.drafts ?? includeDrafts) q.set("drafts", "1");
    return q.toString();
  };
  const view = card.kind === "card" ? getLibraryEntry(db, card.entryId) : null;

  return (
    <>
      <PageHeader title="Flashcard drill" eyebrow="Library">
        Read the question, say your best answer out loud, then reveal it and rate how close you were. Answers you miss come back soon;
        ones you know are spaced further apart.
        {role ? ` Only answers to questions targeted for ${role.title}${role.company ? ` at ${role.company}` : ""}.` : ""}
      </PageHeader>
      {sp.error ? <Banner tone="error">{sp.error}</Banner> : null}
      <MethodologyToggle current={methodology} hrefFor={(m) => `/library/drill?${query({ method: m })}`} />

      {card.kind === "done" ? (
        <section className="space-y-3 text-sm">
          {card.total === 0 ? (
            <p>
              No {includeDrafts ? "" : "verified "}{METHODOLOGY_LABELS[methodology]} answers to drill
              {role ? " for this role" : ""}.{" "}
              {includeDrafts ? null : (
                <>
                  Verify answers in your <Link href="/library" className="font-semibold text-accent-text underline">library</Link>, or{" "}
                  <Link href={`/library/drill?${query({ drafts: true })}`} className="font-semibold text-accent-text underline">include drafts</Link>.
                </>
              )}
            </p>
          ) : (
            <p>
              All caught up on {card.total} answer{card.total === 1 ? "" : "s"}.
              {card.nextDueAt ? ` The next one is due ${dateFmt.format(card.nextDueAt)}.` : ""}
            </p>
          )}
          <Link href="/library" className="font-semibold text-accent-text underline">Back to the library</Link>
        </section>
      ) : view ? (
        <section>
          <p className="mb-2 text-xs text-muted">{card.due} due</p>
          <div className="mb-6 rounded-xl border border-line bg-surface p-8">
            <p className="mb-3 flex flex-wrap gap-2">
              <Chip tone={CATEGORY_TONES[view.question.category]}>{CATEGORY_LABELS[view.question.category]}</Chip>
              {view.entry.status === "draft" ? <Chip>Draft</Chip> : null}
            </p>
            <p className="text-2xl font-extrabold leading-snug text-ink">{view.question.text}</p>
          </div>
          <details className="mb-6">
            <summary className="cursor-pointer text-sm font-bold text-accent-text">Reveal my best answer</summary>
            <div className="mt-4">
              <CitedAnswer sentences={view.entry.answer} facts={view.citedFacts} showParts={methodology === "demo"} />
              {view.question.upgrade ? <UpgradeNote upgrade={view.question.upgrade} className="mt-4" /> : null}
            </div>
          </details>
          <form action={rateDrillAction.bind(null, view.entry.id, query())} className="flex flex-wrap gap-3">
            {RATINGS.map(([value, label, hint]) => (
              <button
                key={value}
                type="submit"
                name="rating"
                value={value}
                title={hint}
                className={buttonClass(value === "again" ? "danger" : value === "good" ? "primary" : "secondary")}
              >
                {ICONS[value]}
                {label}
              </button>
            ))}
          </form>
          <p className="mt-4 text-xs text-muted">
            <Link href={`/library/${view.entry.id}`} className="font-semibold text-accent-text underline">Open this answer</Link>
          </p>
        </section>
      ) : null}
    </>
  );
}
