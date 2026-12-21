import Link from "next/link";
import { BookOpen, Check, CircleDashed, Crosshair, Link2, Mic, Sparkles, TriangleAlert, Unlink } from "lucide-react";
import { startPracticeAction } from "@/app/practice/actions";
import { Button, ButtonLink, Card, Chip, MetricCard, PageHeader, SectionLabel, selectClass } from "@/components/ui";
import { requireUnlocked } from "@/lib/app/server";
import { storyMap, type MapStory, type StoryMap } from "@/lib/services/stories";
import { listTargetRoles } from "@/lib/services/targeting";

const WEIGHT_LABELS: Record<number, string> = { 3: "Core", 2: "Important", 1: "Nice to have" };
const HEALTH_ICON = { people: "text-people", product: "text-product", danger: "text-danger" } as const;

function coverage(n: number): { text: string; tone: "danger" | "product" | "people" } {
  if (n === 0) return { text: "No story", tone: "danger" };
  if (n === 1) return { text: "Only one story", tone: "product" };
  return { text: `${n} stories`, tone: "people" };
}

export default async function StoryMapPage({ searchParams }: { searchParams: Promise<{ role?: string; c?: string }> }) {
  const sp = await searchParams;
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  const targets = listTargetRoles(db).filter((r) => r.competencies > 0);
  const roleId = targets.find((r) => r.id === sp.role)?.id ?? targets[0]?.id;
  const map = roleId ? storyMap(db, roleId) : null;

  return (
    <>
      <PageHeader
        title="Story map"
        actions={
          <ButtonLink title="Write, edit and draft your stories" href="/stories/library" variant="secondary" icon={<BookOpen />}>
            Stories
          </ButtonLink>
        }
      >
        A job&apos;s competencies against your stories. A story proves a competency when you tagged it, or when an answer that tells it
        answers a question tied to that competency. Answers that tell no story are not on the map. Worked out on this computer; nothing
        is sent to Claude.
      </PageHeader>

      {targets.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line-2 p-10 text-center">
          <p className="mb-4 text-sm text-muted">The map needs a job description with competencies. Add one and analyze it first.</p>
          <ButtonLink title="Add a job description to map your stories against" href="/jobs?tab=fit&add=1" icon={<Crosshair />}>
            Target a job
          </ButtonLink>
        </div>
      ) : (
        <form className="mb-6 flex flex-wrap items-end gap-3">
          <label className="block text-sm">
            <span className="font-bold text-ink">Role</span>
            <select name="role" defaultValue={roleId} className={`mt-1.5 block ${selectClass}`}>
              {targets.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.company ? `${r.title} at ${r.company}` : r.title}
                </option>
              ))}
            </select>
          </label>
          <button title="Show the map for the job you picked" type="submit" className="min-h-11 rounded-md border border-line-2 px-4 text-sm font-bold text-ink hover:bg-surface-2">
            Show
          </button>
        </form>
      )}

      {map ? <MapView map={map} picked={sp.c} /> : null}
    </>
  );
}

function MapView({ map, picked }: { map: StoryMap; picked: string | undefined }) {
  const byId = new Map(map.stories.map((s) => [s.id, s]));
  const storiesFor = (name: string) => (map.competencies.find((c) => c.name === name)?.storyIds ?? []).flatMap((id) => byId.get(id) ?? []);
  const thin = map.competencies.filter((c) => c.storyIds.length === 1).length;
  const core = map.competencies.filter((c) => c.weight === 3);
  const coreDone = core.filter((c) => storiesFor(c.name).some((s) => s.health.health === "complete")).length;
  const pickedIndex = Number.parseInt(picked ?? "", 10);
  const defaultIndex = Math.max(0, map.competencies.findIndex((c) => c.name === map.gaps[0]));
  const index = Number.isInteger(pickedIndex) && pickedIndex >= 0 && pickedIndex < map.competencies.length ? pickedIndex : defaultIndex;
  const current = map.competencies[index];
  const hrefFor = (i: number) => `/stories?role=${encodeURIComponent(map.role.id)}&c=${i}#competency`;

  return (
    <>
      <section className="mb-6 grid gap-3 md:grid-cols-4">
        <MetricCard
          label="Stories for this role"
          icon={<BookOpen />}
          value={map.stories.length}
          detail={map.unmatched ? `${map.unmatched} more of yours prove none of its competencies` : undefined}
        />
        <MetricCard label="Competencies with no story" icon={<CircleDashed />} value={map.gaps.length} tone={map.gaps.length ? "danger" : undefined} />
        <MetricCard label="Competencies with only one story" icon={<Unlink />} value={thin} tone={thin ? "warn" : undefined} />
        <MetricCard label="Core competencies with a complete story" icon={<Check />} value={core.length ? `${coreDone} of ${core.length}` : "None marked core"} />
      </section>

      {map.answersWithoutStory ? (
        <div className="mb-6 flex flex-wrap items-center gap-4 rounded-xl border border-line bg-surface-2 px-5 py-3 text-sm">
          <Link2 className="size-5 text-accent-text" aria-hidden />
          <span className="min-w-0 flex-1 text-ink">
            <span className="font-bold">
              {map.answersWithoutStory} best {map.answersWithoutStory === 1 ? "answer doesn't" : "answers don't"} tell a story.
            </span>{" "}
            <span className="text-muted">That&apos;s fine for short or opinion answers; they stay in My best answers and are not on this map.</span>
          </span>
          <ButtonLink title="Have Claude propose stories from your longer answers" href="/stories/library/draft" variant="secondary" icon={<Sparkles />}>
            Draft from my answers
          </ButtonLink>
        </div>
      ) : null}

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_30rem]">
        <Card title="Competencies and the stories that prove them" icon={<BookOpen />} padded={false}>
          <ul className="divide-y divide-line">
            {map.competencies.map((c, i) => {
              const list = storiesFor(c.name);
              const cov = coverage(list.length);
              return (
                <li key={c.name}>
                  <Link
                    href={hrefFor(i)}
                    scroll={false}
                    title={`Show the stories for ${c.name}`}
                    className={`grid gap-2 px-5 py-3.5 hover:bg-surface-2 lg:grid-cols-[15rem_1fr] ${i === index ? "bg-surface-2 shadow-[inset_3px_0_0_var(--accent)]" : ""}`}
                  >
                    <div>
                      <p className="font-bold text-ink">{c.name}</p>
                      <p className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                        <span className="text-muted">{c.weight ? WEIGHT_LABELS[c.weight] : "Yours"}</span>
                        <Chip tone={cov.tone}>{cov.text}</Chip>
                      </p>
                    </div>
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      {list.map((s) => (
                        <StoryChip key={s.id} story={s} />
                      ))}
                      {list.length === 0 ? <span className="text-sm text-muted">No story yet.</span> : null}
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        </Card>
        {current ? <CompetencyPanel map={map} name={current.name} stories={storiesFor(current.name)} /> : null}
      </div>
      <p className="mt-3 flex flex-wrap items-center gap-4 text-xs text-muted">
        <span className="inline-flex items-center gap-1"><BookOpen className="size-3.5 text-people" aria-hidden /> complete story</span>
        <span className="inline-flex items-center gap-1"><BookOpen className="size-3.5 text-product" aria-hidden /> missing a part or a number</span>
        <span className="inline-flex items-center gap-1"><BookOpen className="size-3.5 text-danger" aria-hidden /> only a title so far</span>
        <span className="inline-flex items-center gap-1"><span className="rounded-full bg-chip px-1.5 text-[10px] font-bold">2 Q</span> questions it is told to</span>
      </p>
    </>
  );
}

function StoryChip({ story }: { story: MapStory }) {
  return (
    <span title={`${story.health.label} · told to ${story.answers.length} ${story.answers.length === 1 ? "question" : "questions"}`} className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1 text-xs font-semibold text-ink">
      <BookOpen className={`size-3.5 shrink-0 ${HEALTH_ICON[story.health.tone]}`} aria-hidden />
      <span className="truncate">{story.title}</span>
      <span className="shrink-0 rounded-full bg-chip px-1.5 text-[10px] font-bold text-muted">{story.answers.length} Q</span>
    </span>
  );
}

function CompetencyPanel({ map, name, stories }: { map: StoryMap; name: string; stories: MapStory[] }) {
  const row = map.competencies.find((c) => c.name === name);
  const single = map.singlePoints.filter((p) => p.competencies.includes(name));
  return (
    <section id="competency" className="card scroll-mt-4 overflow-hidden rounded-xl border border-line bg-surface xl:sticky xl:top-[calc(var(--pinned-top,0px)+1rem)]">
      <div className="card-bar border-b border-line px-5 py-4">
        <h2 className="text-lg font-bold text-ink">{name}</h2>
        <p className="text-xs text-muted">
          {row?.weight ? WEIGHT_LABELS[row.weight] : "Yours"} · {stories.length} {stories.length === 1 ? "story" : "stories"}
        </p>
      </div>
      <div className="p-5">
        <SectionLabel>Stories that prove it</SectionLabel>
        {stories.length ? (
          <ul className="mb-5 space-y-3">
            {stories.map((s) => (
              <li key={s.id} className="rounded-lg border border-line p-3">
                <p className="flex items-center gap-2 font-semibold text-ink">
                  <BookOpen className={`size-4 ${HEALTH_ICON[s.health.tone]}`} aria-hidden />
                  {s.title}
                </p>
                {s.headline ? <p className="mt-1 text-sm">{s.headline}</p> : null}
                <p className="mt-1.5">
                  <Chip tone={s.health.tone}>{s.health.label}</Chip>
                </p>
                <p className="mt-2 text-xs font-bold text-muted">
                  Told to {s.answers.length} {s.answers.length === 1 ? "question" : "questions"}
                </p>
                {s.answers.length ? (
                  <ul className="mt-1 space-y-0.5 border-l-2 border-line pl-3 text-xs">
                    {s.answers.slice(0, 4).map((a) => (
                      <li key={a.entryId}>{a.question}</li>
                    ))}
                    {s.answers.length > 4 ? <li className="text-muted">and {s.answers.length - 4} more</li> : null}
                  </ul>
                ) : null}
                <div className="mt-2 flex flex-wrap items-center gap-4 text-xs font-bold text-accent-text">
                  <Link href={`/stories/library?id=${s.id}`} title="Open this story to edit it" className="underline">
                    Open story
                  </Link>
                  {s.answers[0] ? (
                    <form action={startPracticeAction}>
                      <input type="hidden" name="question" value={s.answers[0].questionId} />
                      <button title="Practice telling this story out loud" type="submit" className="inline-flex items-center gap-1 underline">
                        <Mic className="size-3.5" aria-hidden /> Practice telling it
                      </button>
                    </form>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mb-5 text-sm text-muted">
            No story proves this yet. Tag one of your stories with it, or{" "}
            <Link href="/stories/library?new=1" title="Write a new story" className="font-bold text-accent-text underline">
              write a new story
            </Link>
            .
          </p>
        )}
        {single.length ? (
          <p className="mb-5 flex gap-2 rounded-lg bg-product-soft p-3 text-xs text-product">
            <TriangleAlert className="size-4 shrink-0" aria-hidden />
            <span>
              {byTitle(map, single[0]?.storyId)} is your only story for {single[0]?.competencies.join(" and ")}. In a loop with several
              interviewers you would tell it twice; have a second story ready for one of them.
            </span>
          </p>
        ) : null}
        <SectionLabel>Questions for this competency</SectionLabel>
        {row?.suggestedQuestions.length ? (
          <ul className="space-y-2 text-sm">
            {row.suggestedQuestions.map((q) => (
              <li key={q.id} className="flex flex-wrap items-center gap-3">
                <span className="min-w-0 flex-1">{q.text}</span>
                <form action={startPracticeAction}>
                  <input type="hidden" name="question" value={q.id} />
                  <Button title="Practice this question out loud" type="submit" variant="ghost" className="min-h-8 px-2 text-xs" icon={<Mic />}>
                    Practice
                  </Button>
                </form>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">No question in your bank tests this yet. Analyze the job description again to predict some.</p>
        )}
      </div>
    </section>
  );
}

const byTitle = (map: StoryMap, id: string | undefined) => map.stories.find((s) => s.id === id)?.title ?? "This story";
