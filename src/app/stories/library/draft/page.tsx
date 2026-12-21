import { BookOpen, Check, FileText, Link2, Pencil, Plus, Save, Sparkles, Trash2, X } from "lucide-react";
import { SubmitButton } from "@/components/submit-button";
import { Banner, Button, Card, Chip, MetricCard, PageHeader, SectionLabel } from "@/components/ui";
import { MIN_STORY_WORDS, MAX_DRAFT_ANSWERS } from "@/lib/ai/draft-stories";
import { requireUnlocked } from "@/lib/app/server";
import { draftableAnswers, listStoryDrafts } from "@/lib/services/stories";
import { applyDraftFitAction, discardDraftAction, draftStoriesAction, saveDraftAction } from "../../actions";

type Search = { error?: string; started?: string; running?: string; saved?: string; linked?: string };

export default async function DraftStoriesPage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = await searchParams;
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  const pool = draftableAnswers(db);
  const drafts = listStoryDrafts(db);
  const proposals = drafts.filter((d) => !d.fitsStory);
  const fits = drafts.filter((d) => d.fitsStory);

  return (
    <>
      <PageHeader title="Draft stories from my answers" crumbs={[{ label: "Stories", href: "/stories/library" }]}>
        Claude reads your best answers that tell no story yet and are at least {MIN_STORY_WORDS} words long, and proposes stories from
        the real events in them. Nothing is saved until you press Save, and your answers don&apos;t change.
      </PageHeader>
      {sp.error ? <Banner tone="error">{sp.error}</Banner> : null}
      {sp.started ? <Banner tone="info">Claude is reading your answers. This page fills in when it is done; the pill in the header shows progress.</Banner> : null}
      {sp.running ? <Banner tone="info">A draft run is already going. Its stories show here when it finishes.</Banner> : null}
      {sp.saved ? <Banner tone="ok">Story saved. Its answers now point at it.</Banner> : null}
      {sp.linked ? <Banner tone="ok">The answer now points at your story.</Banner> : null}

      <section className="mb-6 grid gap-3 md:grid-cols-4">
        <MetricCard label="Answers Claude would read" icon={<FileText />} value={pool.sendable.length} detail={pool.sendable.length > MAX_DRAFT_ANSWERS ? `the newest ${MAX_DRAFT_ANSWERS} per run` : "no story yet, long enough to hold one"} />
        <MetricCard label="Too short to hold a story" icon={<X />} value={pool.tooShort} detail={`under ${MIN_STORY_WORDS} words; never sent, they stay in My best answers`} />
        <MetricCard label="New stories proposed" icon={<BookOpen />} value={proposals.length} />
        <MetricCard label="Answers that fit a story you have" icon={<Link2 />} value={fits.length} />
      </section>

      <Card
        title="Proposed stories"
        icon={<Sparkles />}
        actions={
          <form action={draftStoriesAction} className="flex flex-wrap items-center gap-3">
            <span className="text-xs text-muted">Sends those answers, your story titles and your achievements to Claude</span>
            <SubmitButton title="Have Claude read your longer answers and propose stories; replaces the proposals below" icon={<Sparkles />} pending="Starting…" disabled={!pool.sendable.length}>
              {drafts.length ? "Draft again" : "Draft stories"}
            </SubmitButton>
          </form>
        }
      >
        {drafts.length === 0 ? (
          <p className="text-sm text-muted">
            {pool.sendable.length
              ? "No proposals yet. Press Draft stories to have Claude read your answers."
              : `Every best answer either tells a story already or is under ${MIN_STORY_WORDS} words. Write a story yourself on the Stories page.`}
          </p>
        ) : (
          <ul className="space-y-4">
            {fits.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-dashed border-line-2 p-4 text-sm">
                <Link2 className="size-5 text-accent-text" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="font-bold text-ink">“{d.answers.map((a) => a.question).join("”, “")}”</span>{" "}
                  <span className="text-muted">tells a story you already have:</span> <span className="font-bold text-ink">{d.fitsStory?.title}</span>
                </span>
                <form action={applyDraftFitAction}>
                  <input type="hidden" name="draft" value={d.id} />
                  <Button title="Point this answer at that story" type="submit" icon={<Link2 />}>
                    Point it at that story
                  </Button>
                </form>
                <form action={discardDraftAction}>
                  <input type="hidden" name="draft" value={d.id} />
                  <Button title="Leave this answer as it is" type="submit" variant="ghost" icon={<X />}>
                    Skip
                  </Button>
                </form>
              </li>
            ))}
            {proposals.map((d) => (
              <li key={d.id} className="rounded-xl border border-line p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-lg font-bold text-ink">{d.title}</p>
                    {d.headline ? <p className="text-sm text-muted">{d.headline}</p> : null}
                  </div>
                  <span className="flex flex-wrap gap-2">
                    <form action={saveDraftAction}>
                      <input type="hidden" name="draft" value={d.id} />
                      <Button title="Save this as one of your stories" type="submit" icon={<Save />}>
                        Save story
                      </Button>
                    </form>
                    <form action={saveDraftAction}>
                      <input type="hidden" name="draft" value={d.id} />
                      <input type="hidden" name="edit" value="1" />
                      <Button title="Save it, then open it on the Stories page to change it" type="submit" variant="secondary" icon={<Pencil />}>
                        Save and edit
                      </Button>
                    </form>
                    <form action={discardDraftAction}>
                      <input type="hidden" name="draft" value={d.id} />
                      <Button title="Throw this proposal away" type="submit" variant="danger" icon={<Trash2 />}>
                        Discard
                      </Button>
                    </form>
                  </span>
                </div>
                <div className="mt-3 grid gap-4 text-sm lg:grid-cols-3">
                  <div>
                    <SectionLabel>Pulled from</SectionLabel>
                    <ul className="space-y-1">
                      {d.answers.map((a) => (
                        <li key={a.entryId} className="flex gap-2">
                          <FileText className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden />
                          {a.question}
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <SectionLabel>Story</SectionLabel>
                    <dl className="space-y-1.5">
                      {(
                        [
                          ["S", d.situation],
                          ["T", d.task],
                          ["A", d.action],
                          ["R", d.result],
                        ] as const
                      ).map(([k, v]) => (
                        <div key={k} className="flex gap-2">
                          <dt className="w-4 shrink-0 font-bold text-accent-text">{k}</dt>
                          <dd className={v ? "" : "text-muted italic"}>{v || "not in the answers"}</dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                  <div>
                    <SectionLabel>Proves</SectionLabel>
                    <p className="mb-2 flex flex-wrap gap-1.5">
                      {d.facts.map((f) => (
                        <span key={f.id} className="inline-flex items-center gap-1 rounded-full bg-people-soft px-3 py-1 text-xs font-bold text-people">
                          <Check className="size-3.5" aria-hidden />
                          {f.text}
                        </span>
                      ))}
                      {d.newAchievement ? (
                        <span title="Saved to your Profile unverified, for you to check" className="inline-flex items-center gap-1 rounded-full bg-product-soft px-3 py-1 text-xs font-bold text-product">
                          <Plus className="size-3.5" aria-hidden />
                          New achievement, unverified: {d.newAchievement}
                        </span>
                      ) : null}
                      {!d.facts.length && !d.newAchievement ? <span className="text-xs text-muted">No achievement named</span> : null}
                    </p>
                    <p className="flex flex-wrap gap-1.5">
                      {d.competencies.map((c) => (
                        <Chip key={c}>{c}</Chip>
                      ))}
                    </p>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-4 text-xs text-muted">
          A drafted story uses only what your answers say. An achievement that isn&apos;t on your Profile is added there unverified when you
          save, for you to check. Drafting again replaces these proposals.
        </p>
      </Card>
    </>
  );
}
