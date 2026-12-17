import { startPracticeAction } from "@/app/practice/actions";
import { Crosshair, Mic } from "lucide-react";
import { ButtonLink, Chip, PageHeader, SectionLabel, selectClass, tableClass, tableWrapClass, tdClass, thClass } from "@/components/ui";
import { requireUnlocked } from "@/lib/app/server";
import { storyMap, type Story } from "@/lib/services/stories";
import { listTargetRoles } from "@/lib/services/targeting";

const WEIGHT_LABELS: Record<number, string> = { 3: "Core", 2: "Important", 1: "Nice to have" };

function cell(story: Story, competency: string) {
  const answers = story.answers.filter((a) => a.competencies.includes(competency));
  if (answers.length === 0) return null;
  if (answers.some((a) => a.status === "verified" && !a.stale)) return { mark: "✓", label: "Verified best answer", tone: "text-people" };
  if (answers.some((a) => a.stale)) return { mark: "!", label: "Needs re-check: a cited fact changed", tone: "text-danger" };
  return { mark: "○", label: "Draft best answer", tone: "text-product" };
}

export default async function StoriesPage({ searchParams }: { searchParams: Promise<{ role?: string }> }) {
  const sp = await searchParams;
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  const targets = listTargetRoles(db).filter((r) => r.competencies > 0);
  const roleId = targets.find((r) => r.id === sp.role)?.id ?? targets[0]?.id;
  const map = roleId ? storyMap(db, roleId) : null;

  return (
    <>
      <PageHeader title="Story map" eyebrow="Insights">
        A job&apos;s competencies against the stories in your best-answer library. Best answers that cite the same achievement
        or metric count as one story told to different questions. Worked out on this computer; nothing is sent to Claude.
      </PageHeader>

      {targets.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line-2 p-10 text-center">
          <p className="mb-4 text-sm text-muted">The map needs a job description with competencies. Add one and analyze it first.</p>
          <ButtonLink title="Add a job description to map your stories against" href="/jobs?tab=fit&add=1" icon={<Crosshair />}>Target a job</ButtonLink>
        </div>
      ) : (
        <form className="mb-8 flex flex-wrap items-end gap-3">
          <label className="block text-sm">
            <span className="font-bold text-ink">Role</span>
            <select name="role" defaultValue={roleId} className={`mt-1.5 block ${selectClass}`}>
              {targets.map((r) => (
                <option key={r.id} value={r.id}>{r.company ? `${r.title} at ${r.company}` : r.title}</option>
              ))}
            </select>
          </label>
          <button title="Show the map for the job you picked" type="submit" className="min-h-11 rounded-md border border-line-2 px-4 text-sm font-bold text-ink hover:bg-surface-2">Show</button>
        </form>
      )}

      {map ? (
        <>
          <section className="mb-8 grid gap-4 md:grid-cols-3">
            <Summary label="Stories for this role" value={map.stories.length} hint={map.unmatched ? `${map.unmatched} more in your library test none of its competencies` : undefined} />
            <Summary label="Competencies with no story" value={map.gaps.length} tone={map.gaps.length ? "danger" : undefined} />
            <Summary label="Stories carrying two or more competencies alone" value={map.singlePoints.length} tone={map.singlePoints.length ? "warn" : undefined} />
          </section>

          {map.stories.length ? (
            <section className="mb-10">
              <div className={tableWrapClass}>
                <table className={tableClass}>
                  <thead>
                    <tr>
                      <th className={`${thClass} sticky left-0 z-10`}>Competency</th>
                      {map.stories.map((s, i) => (
                        <th key={s.id} className={`${thClass} min-w-40 align-bottom font-semibold whitespace-normal`} title={s.label}>
                          <span className="block text-xs text-on-brand-muted">Story {i + 1}</span>
                          <span className="line-clamp-3">{s.label}</span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {map.competencies.map((c) => (
                      <tr key={c.name}>
                        <td className={`${tdClass} sticky left-0 bg-surface`}>
                          <span className="font-bold text-ink">{c.name}</span>
                          <span className="block text-xs text-muted">{c.weight ? WEIGHT_LABELS[c.weight] : "Yours"}</span>
                        </td>
                        {map.stories.map((s) => {
                          const v = cell(s, c.name);
                          return (
                            <td key={s.id} className={`${tdClass} text-center text-lg font-extrabold ${v?.tone ?? ""}`}>
                              {v ? <span title={v.label} aria-label={v.label}>{v.mark}</span> : null}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-2 text-xs text-muted">
                <span className="font-bold text-people">✓</span> verified best answer · <span className="font-bold text-product">○</span> draft ·{" "}
                <span className="font-bold text-danger">!</span> a cited fact changed, re-check it
              </p>
            </section>
          ) : (
            <p className="mb-10 text-sm text-muted">
              None of your best answers test this role&apos;s competencies yet. Save a scored answer as your best answer, or seed the
              library from your own prepared answers.
            </p>
          )}

          <section className="grid gap-6 lg:grid-cols-2">
            <div>
              <SectionLabel>Gaps</SectionLabel>
              {map.gaps.length === 0 ? (
                <p className="text-sm">Every competency has at least one story.</p>
              ) : (
                <ul className="space-y-4">
                  {map.competencies
                    .filter((c) => map.gaps.includes(c.name))
                    .map((c) => (
                      <li key={c.name} className="rounded-xl border border-line bg-surface p-4">
                        <p className="mb-2 flex flex-wrap items-center gap-2 font-bold text-ink">
                          {c.name} {c.weight === 3 ? <Chip tone="danger">Core</Chip> : null}
                        </p>
                        {c.suggestedQuestions.length ? (
                          <ul className="space-y-2 text-sm">
                            {c.suggestedQuestions.map((q) => (
                              <li key={q.id} className="flex flex-wrap items-center gap-3">
                                <span className="min-w-0 flex-1">{q.text}</span>
                                <form action={startPracticeAction}>
                                  <input type="hidden" name="question" value={q.id} />
                                  <button title="Practice a question for this competency" type="submit" className="inline-flex min-h-8 items-center gap-1 text-xs font-bold text-accent-text underline">
                                    <Mic className="size-3.5" aria-hidden /> Practice
                                  </button>
                                </form>
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p className="text-sm text-muted">No question in your bank tests this yet. Analyze the job description again to predict some.</p>
                        )}
                      </li>
                    ))}
                </ul>
              )}
            </div>
            <div>
              <SectionLabel>Single points of failure</SectionLabel>
              {map.singlePoints.length === 0 ? (
                <p className="text-sm">No story is the only one for more than one competency.</p>
              ) : (
                <ul className="space-y-4">
                  {map.singlePoints.map((p) => {
                    const story = map.stories.find((s) => s.id === p.storyId);
                    return (
                      <li key={p.storyId} className="rounded-xl border border-line bg-surface p-4 text-sm">
                        <p className="font-bold text-ink">{story?.label}</p>
                        <p className="mt-1 text-muted">
                          Your only story for {p.competencies.join(" and ")}. In a loop with several interviewers you would tell it
                          twice; have a second story ready for at least one of them.
                        </p>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </section>
        </>
      ) : null}
    </>
  );
}

function Summary({ label, value, hint, tone }: { label: string; value: number; hint?: string; tone?: "danger" | "warn" }) {
  return (
    <div className="rounded-xl border border-line bg-surface p-5">
      <div className="text-xs font-bold uppercase tracking-wide text-muted">{label}</div>
      <div className={`mt-1 text-3xl font-extrabold ${tone === "danger" ? "text-danger" : tone === "warn" ? "text-product" : "text-ink"}`}>{value}</div>
      {hint ? <div className="mt-1 text-xs text-muted">{hint}</div> : null}
    </div>
  );
}
