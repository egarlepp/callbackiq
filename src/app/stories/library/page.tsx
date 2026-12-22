import Link from "next/link";
import { BookOpen, Check, FileText, Link2, Mic, Pencil, Plus, Save, Sparkles, Trash2, Trophy, Unlink } from "lucide-react";
import { startPracticeAction } from "@/app/practice/actions";
import { SubmitButton } from "@/components/submit-button";
import { Banner, Button, ButtonLink, Card, Chip, MetricCard, PageHeader, SectionLabel, inputClass, selectClass } from "@/components/ui";
import { requireUnlocked } from "@/lib/app/server";
import { listStoryLibrary, type StoryItem } from "@/lib/services/stories";
import { deleteStoryAction, linkAnswerAction, saveStoryAction, storyFromFactAction } from "../actions";

const STAR = [
  { key: "situation", letter: "S", label: "Situation", hint: "Where you were and what was going on" },
  { key: "task", letter: "T", label: "Task", hint: "What you had to do" },
  { key: "action", letter: "A", label: "Action", hint: "What you did, in the first person" },
  { key: "result", letter: "R", label: "Result", hint: "What changed, with a number if you can" },
] as const;

type Search = { id?: string; new?: string; error?: string; saved?: string; deleted?: string };

export default async function StoryLibraryPage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = await searchParams;
  const ctx = await requireUnlocked();
  const lib = listStoryLibrary(ctx.database.db);
  const creating = sp.new === "1" || lib.stories.length === 0;
  const current = creating ? null : (lib.stories.find((s) => s.id === sp.id) ?? lib.stories[0] ?? null);
  const complete = lib.stories.filter((s) => s.health.health === "complete").length;
  const linked = lib.answers.filter((a) => a.storyId).length;
  const outside = lib.achievements.filter((a) => !a.inStory);

  return (
    <>
      <PageHeader title="Stories">
        A story is one real event from your work: the situation, what you had to do, what you did and the result, ideally with a
        number. An answer is your reply to one question; one story can be told to many questions. Only stories show on the Story
        map.
      </PageHeader>
      {sp.error ? <Banner tone="error">{sp.error}</Banner> : null}
      {sp.saved ? <Banner tone="ok">Story saved.</Banner> : null}
      {sp.deleted ? <Banner tone="ok">Story deleted. Its answers are still in My best answers.</Banner> : null}

      <section className="mb-6 grid gap-3 md:grid-cols-4">
        <MetricCard label="Stories" icon={<BookOpen />} value={lib.stories.length} />
        <MetricCard label="Complete" icon={<Check />} value={complete} detail="STAR filled in, and a number in the result" />
        <MetricCard label="Best answers that tell a story" icon={<Link2 />} value={`${linked} of ${lib.answers.length}`} />
        <MetricCard label="Achievements not in any story yet" icon={<Trophy />} value={outside.length} tone={outside.length ? "warn" : undefined} />
      </section>

      <div className="mb-5 flex flex-wrap items-end gap-2">
        <ButtonLink title="Write a new story from scratch" href="/stories/library?new=1" icon={<Plus />}>
          New story
        </ButtonLink>
        {outside.length ? (
          <form action={storyFromFactAction} className="flex flex-wrap items-end gap-2">
            <label className="block text-sm">
              <span className="sr-only">Achievement</span>
              <select name="fact" className={`${selectClass} max-w-md`} aria-label="Achievement to start a story from">
                {outside.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.text.length > 90 ? `${a.text.slice(0, 89)}…` : a.text}
                    {a.verified ? "" : " (unverified)"}
                  </option>
                ))}
              </select>
            </label>
            <Button title="Start a story that proves the achievement you picked" type="submit" variant="secondary" icon={<Trophy />}>
              Draft from an achievement
            </Button>
          </form>
        ) : null}
        <ButtonLink title="Have the AI propose stories from your longer best answers" href="/stories/library/draft" variant="secondary" icon={<Sparkles />}>
          Draft from my answers
        </ButtonLink>
      </div>

      <div className="grid items-start gap-4 xl:grid-cols-[26rem_minmax(0,1fr)]">
        <Card title="Your stories" icon={<BookOpen />} padded={false}>
          {lib.stories.length === 0 ? (
            <p className="px-5 py-4 text-sm text-muted">No stories yet. Write one, start one from an achievement, or let the AI draft some from your answers.</p>
          ) : (
            <ul className="divide-y divide-line">
              {lib.stories.map((s) => (
                <li key={s.id}>
                  <Link
                    href={`/stories/library?id=${s.id}`}
                    title={`Open ${s.title}`}
                    className={`block px-4 py-3 hover:bg-surface-2 ${current?.id === s.id ? "bg-surface-2 shadow-[inset_3px_0_0_var(--accent)]" : ""}`}
                  >
                    <p className="font-bold text-ink">{s.title}</p>
                    {s.headline ? <p className="mt-0.5 line-clamp-1 text-xs text-muted">{s.headline}</p> : null}
                    <p className="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
                      <Chip tone={s.health.tone}>{s.health.label}</Chip>
                      <span className="text-muted">
                        {s.competencies.length} {s.competencies.length === 1 ? "competency" : "competencies"} · told to {s.answers.length}{" "}
                        {s.answers.length === 1 ? "question" : "questions"}
                      </span>
                    </p>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <StoryEditor story={current} lib={lib} />
      </div>
    </>
  );
}

function StoryEditor({ story, lib }: { story: StoryItem | null; lib: Awaited<ReturnType<typeof listStoryLibrary>> }) {
  const formId = story ? `story-${story.id}` : "story-new";
  const chosenComps = new Set((story?.competencies ?? []).map((c) => c.toLowerCase()));
  const knownComps = lib.competencyNames;
  const typedComps = (story?.competencies ?? []).filter((c) => !knownComps.some((k) => k.toLowerCase() === c.toLowerCase()));
  const chosenFacts = new Set((story?.facts ?? []).map((f) => f.id));
  const factChoices = [...lib.achievements].sort((a, b) => Number(chosenFacts.has(b.id)) - Number(chosenFacts.has(a.id)));
  const linkable = lib.answers.filter((a) => a.storyId !== story?.id);
  const firstQuestion = story?.answers[0]?.questionId;

  return (
    <Card
      title={story ? story.title : "New story"}
      icon={<Pencil />}
      actions={
        <span className="flex flex-wrap gap-2">
          {firstQuestion ? (
            <form action={startPracticeAction}>
              <input type="hidden" name="question" value={firstQuestion} />
              <Button title="Practice telling this story out loud, to the first question it answers" type="submit" variant="secondary" icon={<Mic />}>
                Practice telling it
              </Button>
            </form>
          ) : null}
          <SubmitButton form={formId} title="Save this story" icon={<Save />} pending="Saving…">
            Save
          </SubmitButton>
        </span>
      }
    >
      <form id={formId} action={saveStoryAction} className="grid gap-4">
        {story ? <input type="hidden" name="id" value={story.id} /> : null}
        <label className="block text-sm">
          <span className="font-bold text-ink">Title</span> <span className="text-xs text-muted">a short name for the event</span>
          <input name="title" required minLength={3} maxLength={160} defaultValue={story?.title ?? ""} className={`${inputClass} mt-1.5`} />
        </label>
        <label className="block text-sm">
          <span className="font-bold text-ink">Headline</span> <span className="text-xs text-muted">the one sentence you open with, outcome first</span>
          <input name="headline" maxLength={400} defaultValue={story?.headline ?? ""} className={`${inputClass} mt-1.5`} />
        </label>
        <div className="grid gap-4 lg:grid-cols-2">
          {STAR.map((p) => (
            <label key={p.key} className="block text-sm">
              <span className="flex items-center gap-2 font-bold text-ink">
                <span className="grid size-6 place-items-center rounded-full bg-accent text-xs text-on-accent" aria-hidden>
                  {p.letter}
                </span>
                {p.label} <span className="text-xs font-normal text-muted">{p.hint}</span>
              </span>
              <textarea name={p.key} rows={3} maxLength={4000} defaultValue={story?.[p.key] ?? ""} className={`${inputClass} mt-1.5`} />
            </label>
          ))}
        </div>
        {story && story.health.health !== "complete" ? <p className="text-xs text-muted">Still to do: {story.health.label.toLowerCase()}.</p> : null}

        <div className="grid gap-4 lg:grid-cols-2">
          <div>
            <SectionLabel>Achievements it proves</SectionLabel>
            {factChoices.length === 0 ? (
              <p className="text-sm text-muted">
                No achievements on your <Link href="/profile" title="Open your Profile" className="underline">Profile</Link> yet.
              </p>
            ) : (
              <div className="max-h-56 space-y-1.5 overflow-y-auto rounded-md border border-line p-3 text-sm">
                {factChoices.map((f) => (
                  <label key={f.id} className="flex items-start gap-2">
                    <input type="checkbox" name="fact" value={f.id} defaultChecked={chosenFacts.has(f.id)} className="mt-1" />
                    <span>
                      {f.text}
                      {f.verified ? null : <span className="ml-1 text-xs text-muted">(unverified)</span>}
                    </span>
                  </label>
                ))}
              </div>
            )}
          </div>
          <div>
            <SectionLabel>Competencies</SectionLabel>
            {knownComps.length ? (
              <div className="max-h-56 space-y-1.5 overflow-y-auto rounded-md border border-line p-3 text-sm">
                {knownComps.map((c) => (
                  <label key={c} className="flex items-start gap-2">
                    <input type="checkbox" name="competency" value={c} defaultChecked={chosenComps.has(c.toLowerCase())} className="mt-1" />
                    <span>{c}</span>
                  </label>
                ))}
              </div>
            ) : null}
            <label className="mt-2 block text-sm">
              <span className="text-xs text-muted">Others, separated by commas</span>
              <input name="otherCompetencies" defaultValue={typedComps.join(", ")} className={`${inputClass} mt-1`} />
            </label>
          </div>
        </div>
      </form>

      {story ? (
        <div className="mt-6 border-t border-line pt-5">
          <SectionLabel>Answers that tell this story ({story.answers.length})</SectionLabel>
          {story.answers.length ? (
            <ul className="mb-4 space-y-2 text-sm">
              {story.answers.map((a) => (
                <li key={a.entryId} className="flex flex-wrap items-start gap-2">
                  <FileText className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden />
                  <Link href={`/library/${a.entryId}`} title="Open this best answer" className="min-w-0 flex-1 underline decoration-line-2 decoration-dotted underline-offset-4">
                    {a.question}
                  </Link>
                  <form action={linkAnswerAction}>
                    <input type="hidden" name="entry" value={a.entryId} />
                    <input type="hidden" name="story" value={story.id} />
                    <input type="hidden" name="unlink" value="1" />
                    <button title="This answer no longer tells this story (the answer itself stays)" type="submit" className="inline-flex items-center gap-1 text-xs font-bold text-muted underline">
                      <Unlink className="size-3.5" aria-hidden /> Unlink
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mb-3 text-sm text-muted">No best answer tells this story yet. Link the answers you give that use it.</p>
          )}
          {linkable.length ? (
            <form action={linkAnswerAction} className="flex flex-wrap items-end gap-2">
              <input type="hidden" name="story" value={story.id} />
              <select name="entry" aria-label="Best answer to link" className={`${selectClass} max-w-xl flex-1`}>
                {linkable.map((a) => (
                  <option key={a.entryId} value={a.entryId}>
                    {a.question.length > 100 ? `${a.question.slice(0, 99)}…` : a.question} ({a.words} words{a.storyId ? ", tells another story" : ""})
                  </option>
                ))}
              </select>
              <Button title="This best answer tells this story" type="submit" variant="secondary" icon={<Link2 />}>
                Link answer
              </Button>
            </form>
          ) : null}

          <form action={deleteStoryAction} className="mt-6 flex justify-end">
            <input type="hidden" name="id" value={story.id} />
            <Button title="Delete this story; its answers stay in My best answers" type="submit" variant="danger" icon={<Trash2 />}>
              Delete story
            </Button>
          </form>
        </div>
      ) : null}
    </Card>
  );
}
