import { ScoringTabs } from "@/components/scoring-tabs";
import Link from "next/link";
import { BookOpen, Copy, Lightbulb, Ruler, Trash2 } from "lucide-react";
import { deleteUserRubricAction } from "../actions";
import { SubmitButton } from "@/components/submit-button";
import { Banner, ButtonLink, Card, CATEGORY_LABELS, Chip, METHODOLOGY_LABELS, PageHeader, tableWrapClass } from "@/components/ui";
import { friendlyError, requireUnlocked, rubrics } from "@/lib/app/server";
import { DEFAULT_METHODOLOGY, METHODOLOGIES, QUESTION_CATEGORIES } from "@/lib/db/schema";
import { gateDimensionsOf, getRubric, type Rubric } from "@/lib/rubrics";
import { CALIBRATION_GATE, MIN_ANSWERS_PER_RUBRIC } from "@/lib/services/grading";
import { isCalibrated } from "@/lib/services/practice";
import { isUserVersion, reviewHints, rubricUsage, userRubricInfo } from "@/lib/services/user-rubrics";

const pct = (n: number) => `${Math.round(n * 100)}%`;

export default async function RubricsPage({ searchParams }: { searchParams: Promise<{ r?: string; v?: string; error?: string; saved?: string; deleted?: string }> }) {
  const sp = await searchParams;
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  const installed = rubrics();
  const newestOf = (category: (typeof QUESTION_CATEGORIES)[number], methodology: (typeof METHODOLOGIES)[number]) => getRubric(installed, category, { methodology });
  const versionsOf = (id: string) => installed.filter((r) => r.id === id).sort((a, b) => b.version - a.version);
  const calibrated = (r: Rubric) => isCalibrated(db, { methodology: r.methodology, rubricId: r.id, rubricVersion: r.version, model: null });

  const fallback = newestOf("behavioral", DEFAULT_METHODOLOGY);
  const versions = versionsOf(sp.r ?? fallback.id);
  const selected = versions.find((r) => String(r.version) === sp.v) ?? versions[0] ?? fallback;
  const newest = versionsOf(selected.id)[0] ?? selected;
  const gate = new Set(gateDimensionsOf(selected));
  const usage = rubricUsage(db, selected.id, selected.version);
  const hints = new Map(reviewHints(db, selected.id, selected.version).map((h) => [h.key, h]));
  const info = userRubricInfo(db).find((u) => u.rubricId === selected.id && u.version === selected.version);
  const mine = isUserVersion(selected.version);
  const inUse = selected.version === newest.version;
  const href = (r: Rubric) => `/rubrics?r=${r.id}&v=${r.version}`;

  return (
    <>
      <PageHeader title="Scoring">
        How the AI scores each type of answer. The built-in rubrics are read only; <strong>Make my version</strong> copies
        one into your vault so you can change it. New scores use the newest version of each.
      </PageHeader>
      <ScoringTabs active="rubrics" />
      {sp.error ? <Banner tone="error">{friendlyError(sp.error)}</Banner> : null}
      {sp.saved ? <Banner tone="ok">Saved as your version. New scores for this type use it, and it starts uncalibrated.</Banner> : null}
      {sp.deleted ? <Banner tone="ok">Your version was deleted. New scores go back to the version before it.</Banner> : null}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
        <Card title={`${QUESTION_CATEGORIES.length * METHODOLOGIES.length} rubrics`} icon={<BookOpen />} padded={false}>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-muted">
                <th className="px-4 py-2 font-semibold">Type</th>
                {METHODOLOGIES.map((m) => (
                  <th key={m} className="px-4 py-2 font-semibold">
                    {m === DEFAULT_METHODOLOGY ? "Classic" : "Outcome first"}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {QUESTION_CATEGORIES.map((c) => (
                <tr key={c} className="border-t border-line">
                  <td className="px-4 py-2 font-semibold text-ink">{CATEGORY_LABELS[c]}</td>
                  {METHODOLOGIES.map((m) => {
                    const r = newestOf(c, m);
                    const active = r.id === selected.id;
                    return (
                      <td key={m} className="px-4 py-2">
                        <Link
                          href={href(r)}
                          title={`Open the ${METHODOLOGY_LABELS[m]} rubric for ${CATEGORY_LABELS[c]} answers`}
                          className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-semibold ${active ? "bg-accent text-on-accent" : isUserVersion(r.version) ? "text-accent-text underline" : calibrated(r) ? "text-ink hover:underline" : "text-product hover:underline"}`}
                        >
                          {isUserVersion(r.version) ? "mine " : ""}v{r.version}
                          {calibrated(r) ? " ✓" : ""}
                        </Link>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="border-t border-line px-4 py-2 text-xs text-muted">✓ calibrated · amber: uncalibrated · &quot;mine&quot;: your own version</p>
        </Card>

        <Card
          title={`${CATEGORY_LABELS[selected.category]} · ${METHODOLOGY_LABELS[selected.methodology]} · v${selected.version}`}
          icon={<Ruler />}
          actions={
            <ButtonLink title="Copy this rubric into your vault and change it" href={`/rubrics/edit?r=${selected.id}&from=${selected.version}`} variant="secondary" icon={<Copy />}>
              Make my version
            </ButtonLink>
          }
        >
          <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
            {mine ? <Chip tone="process">Your version, based on v{info?.basedOnVersion ?? "?"}</Chip> : <Chip>Built in</Chip>}
            {inUse ? <Chip tone="people">Used for new scores</Chip> : <Chip>Older version</Chip>}
            {calibrated(selected) ? <Chip tone="people">Calibrated</Chip> : <Chip tone="product">Uncalibrated</Chip>}
            {versions.length > 1 ? (
              <span className="ml-2 text-muted">
                Versions:{" "}
                {versions.map((r, i) => (
                  <span key={r.version}>
                    {i ? ", " : ""}
                    <Link href={href(r)} title={`Open version ${r.version}`} className={r.version === selected.version ? "font-bold text-ink" : "text-accent-text underline"}>
                      v{r.version}
                    </Link>
                  </span>
                ))}
              </span>
            ) : null}
          </div>
          {info?.note ? <p className="mb-3 text-sm text-text"><span className="font-bold text-ink">Why you changed it:</span> {info.note}</p> : null}
          <p className="mb-4 text-sm text-text">{selected.description}</p>

          <dl className="mb-4 grid gap-3 sm:grid-cols-4">
            {[
              ["Answer length", `${selected.target.durationSeconds.min}–${selected.target.durationSeconds.max} s`],
              ["Words per minute", `${selected.target.wordsPerMinute.min}–${selected.target.wordsPerMinute.max}`],
              ["Fillers per minute", `≤ ${selected.target.maxFillersPerMinute}`],
              ["Agreement check", `${pct(CALIBRATION_GATE)} · ${MIN_ANSWERS_PER_RUBRIC} blind grades`],
            ].map(([label, value]) => (
              <div key={label} className="rounded-lg border border-line px-3 py-2">
                <dt className="text-xs text-muted">{label}</dt>
                <dd className="font-bold text-ink">{value}</dd>
              </div>
            ))}
          </dl>

          <div className={tableWrapClass}>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-muted">
                  <th className="px-3 py-2 font-semibold">Dimension</th>
                  <th className="px-3 py-2 font-semibold">Weight</th>
                  <th className="px-3 py-2 font-semibold">1</th>
                  <th className="px-3 py-2 font-semibold">3</th>
                  <th className="px-3 py-2 font-semibold">5</th>
                  <th className="px-3 py-2 font-semibold">In the check</th>
                  <th className="px-3 py-2 font-semibold">You changed the AI score</th>
                </tr>
              </thead>
              <tbody>
                {selected.dimensions.map((d) => {
                  const h = hints.get(d.key);
                  return (
                    <tr key={d.key} className="border-t border-line align-top">
                      <td className="px-3 py-2 font-semibold text-ink">{d.name}</td>
                      <td className="px-3 py-2">{pct(d.weight)}</td>
                      <td className="px-3 py-2 text-text">{d.anchors["1"]}</td>
                      <td className="px-3 py-2 text-text">{d.anchors["3"]}</td>
                      <td className="px-3 py-2 text-text">{d.anchors["5"]}</td>
                      <td className="px-3 py-2">{gate.has(d.key) ? "Yes" : "No"}</td>
                      <td className="px-3 py-2 text-text">
                        {h && h.reviews ? (
                          <>
                            {h.changed} of {h.reviews}
                            {h.changed ? ` (avg ${h.meanChange > 0 ? "+" : ""}${h.meanChange.toFixed(1)})` : ""}
                            {h.notes.map((n, i) => (
                              <span key={i} className="mt-1 block text-xs text-muted">“{n}”</span>
                            ))}
                          </>
                        ) : (
                          <span className="text-muted">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {selected.methodology === DEFAULT_METHODOLOGY && gate.has("delivery") ? (
            <p className="mt-3 flex gap-2 text-sm text-muted">
              <Lightbulb className="mt-0.5 size-4 shrink-0 text-accent-text" aria-hidden />
              On spoken practice the AI gets your measured length, pace and fillers for Delivery; on imported or typed answers it
              can only judge from the text. Your own version can take Delivery out of the agreement check, as the Outcome first rubrics do.
            </p>
          ) : null}
          <p className="mt-3 text-sm text-text">
            <span className="font-bold text-ink">Red flags</span> (reported in Ugly):{" "}
            {selected.redFlags.length ? selected.redFlags.join(" · ") : "none"}. Overall = weighted average of the 1–5 scores, shown 0–100.
          </p>
          <p className="mt-2 text-xs text-muted">
            Under v{selected.version}: {usage.scores} scores, {usage.grades} grades, {usage.reviews} reviews.
          </p>
          {mine && usage.scores + usage.grades + usage.reviews === 0 ? (
            <form action={deleteUserRubricAction.bind(null, selected.id, selected.version)} className="mt-3">
              <SubmitButton variant="danger" title="Delete this version of yours; new scores go back to the version before it" icon={<Trash2 />} pending="Deleting…">
                Delete my version
              </SubmitButton>
            </form>
          ) : null}
        </Card>
      </div>
    </>
  );
}
