import { AlertTriangle, ArrowDown, ArrowUp, Briefcase, CheckSquare, Layers, Link2, Pencil, Play, Plus, Settings2, Sparkles, Square, Tags, Trash2, Unlink, X } from "lucide-react";
import { asc, eq } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CategoryChip, CategoryPicker } from "@/components/category-picker";
import { CoverageBar } from "@/components/coverage-bar";
import { SubmitButton } from "@/components/submit-button";
import { Banner, buttonClass, Card, Chip, inputClass, PageHeader, selectClass, tableClass, tableWrapClass, tdClass, thClass } from "@/components/ui";
import { requireUnlocked } from "@/lib/app/server";
import { LINE_DEFS, levelByKey, NAME_MAX, SPEC_FIELDS } from "@/lib/cheatsheet/role-profile";
import { companies, roles } from "@/lib/db/schema";
import { STAGE_LABELS, STAGE_TONES } from "@/lib/jobs/labels";
import { JobPaused } from "@/components/status-pill";
import { localIsoDate } from "@/lib/jobs/calendar";
import { jobHref } from "@/lib/links";
import { jobHolds } from "@/lib/services/paused-rounds";
import { getRole, ROLE_CATEGORY_WEIGHTS, WEIGHT_LABELS, type RoleCategoryRow } from "@/lib/services/role-library";
import { listCategories } from "@/lib/services/work-categories";
import { randomQuestionAction } from "../../practice/actions";
import {
  deleteRoleAction,
  moveRoleCategoryAction,
  removeRoleCategoryAction,
  renameRoleAction,
  setRoleCategoryAction,
  suggestRoleCategoriesAction,
  unlinkJobAction,
  useRoleForJobAction,
} from "../actions";

export const dynamic = "force-dynamic";

const asked = (c: RoleCategoryRow) =>
  c.askedTimes ? `${c.askedTimes} ${c.askedTimes === 1 ? "time" : "times"}${c.askedCompanies ? ` · ${c.askedCompanies} ${c.askedCompanies === 1 ? "company" : "companies"}` : ""}` : "never asked yet";

function PracticeButton({ roleId, categoryId, name, primary }: { roleId: string; categoryId: string; name: string; primary?: boolean }) {
  return (
    <form action={randomQuestionAction}>
      <input type="hidden" name="cat" value={categoryId} />
      <input type="hidden" name="back" value={`/roles/${roleId}`} />
      <button type="submit" title={`Practice one ${name} question out loud: never practiced first, then due for review`} className={buttonClass(primary ? "primary" : "secondary", "min-h-9 px-3 text-[13px]")}>
        <Play aria-hidden />
        {primary ? `Practice ${name}` : <span className="sr-only min-[1700px]:not-sr-only">Practice</span>}
      </button>
    </form>
  );
}

export default async function RolePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const ctx = await requireUnlocked();
  const holds = jobHolds(ctx.database.db);
  const today = localIsoDate(new Date());
  const { db } = ctx.database;
  const role = getRole(db, id);
  if (!role) notFound();
  const p = role.profile;
  const level = levelByKey.get(p.level);
  const options = listCategories(db).map((c) => ({ id: c.id, name: c.name, hex: c.hex }));
  const onRole = new Set(role.categories.map((c) => c.category.id));
  const otherJobs = db
    .select({ id: roles.id, title: roles.title, company: companies.name, roleProfileId: roles.roleProfileId })
    .from(roles)
    .leftJoin(companies, eq(companies.id, roles.companyId))
    .orderBy(asc(companies.name), asc(roles.title))
    .all()
    .filter((j) => j.roleProfileId !== id);
  const byKey = new Map(p.lines.map((l) => [l.key, l]));
  const spec = SPEC_FIELDS.filter((f) => p.spec[f.key]);
  // The gap to practice first: the least covered one that has questions.
  const practiceGap = role.gaps.filter((g) => g.questions).sort((a, b) => (a.coverage ?? 0) - (b.coverage ?? 0))[0];
  const emptyGap = role.gaps.find((g) => !g.questions);

  return (
    <>
      <PageHeader
        title={role.name}
        crumbs={[{ label: "Jobs", href: "/jobs" }, { label: "Roles", href: "/roles" }, { label: role.name }]}
        meta={
          <>
            {role.label}.{" "}
            {role.jobs.length
              ? `Used by ${role.jobs.length} ${role.jobs.length === 1 ? "job" : "jobs"}: ${role.jobs.map((j) => j.company ?? j.title).join(", ")}.`
              : "No job uses it yet."}
          </>
        }
      />

      {sp.error ? <Banner tone="error">{sp.error}</Banner> : null}
      {sp.ok ? <Banner tone="ok">{sp.ok}</Banner> : null}

      <div className="grid gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(320px,1fr)]">
        <div className="min-w-0 space-y-5">
          <div id="categories" className="scroll-mt-4">
            <Card title="Categories this role is tested on" icon={<Tags />}>
              <p className="mb-3 text-sm text-muted">
                <b className="text-ink">Core</b> categories come first when you tag this role&apos;s questions and count toward gaps; <b className="text-ink">Sometimes</b> ones still show.
                Coverage is the share of a category&apos;s questions with a verified best answer.
              </p>
              {role.categories.length ? (
                <div className={tableWrapClass}>
                  <table className={tableClass}>
                    <thead>
                      <tr>
                        <th className={thClass}>
                          <span className="sr-only">Order</span>
                        </th>
                        <th className={thClass}>Category</th>
                        <th className={thClass}>Weight</th>
                        <th className={thClass}>Asked in your interviews</th>
                        <th className={thClass}>Questions answered</th>
                        <th className={thClass}>
                          <span className="sr-only">Actions</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {role.categories.map((c, i) => (
                        <tr key={c.category.id} className={c.category.archived ? "opacity-60" : ""}>
                          <td className={tdClass}>
                            <div className="flex flex-col">
                              <form action={moveRoleCategoryAction.bind(null, id, c.category.id, "up")}>
                                <button type="submit" disabled={i === 0} title={`Move ${c.category.name} up`} className="rounded p-0.5 text-muted hover:text-ink disabled:opacity-30">
                                  <ArrowUp className="size-3.5" aria-hidden />
                                </button>
                              </form>
                              <form action={moveRoleCategoryAction.bind(null, id, c.category.id, "down")}>
                                <button type="submit" disabled={i === role.categories.length - 1} title={`Move ${c.category.name} down`} className="rounded p-0.5 text-muted hover:text-ink disabled:opacity-30">
                                  <ArrowDown className="size-3.5" aria-hidden />
                                </button>
                              </form>
                            </div>
                          </td>
                          <td className={tdClass}>
                            <CategoryChip name={c.category.name} hex={c.category.hex} />
                            {c.category.archived ? <span className="ml-2 text-xs text-muted">archived</span> : null}
                          </td>
                          <td className={tdClass}>
                            <form action={setRoleCategoryAction.bind(null, id)} className="inline-flex overflow-hidden rounded-md border border-line-2">
                              <input type="hidden" name="categoryId" value={c.category.id} />
                              {ROLE_CATEGORY_WEIGHTS.map((w) => (
                                <button
                                  key={w}
                                  type="submit"
                                  name="weight"
                                  value={w}
                                  aria-pressed={c.weight === w}
                                  title={w === "core" ? `Make ${c.category.name} core: every interview for this role tests it` : `Make ${c.category.name} sometimes: some interviews test it`}
                                  className={`px-2.5 py-1 text-xs font-bold ${c.weight === w ? "bg-accent text-on-accent" : "bg-surface text-muted hover:text-ink"}`}
                                >
                                  {WEIGHT_LABELS[w]}
                                </button>
                              ))}
                            </form>
                          </td>
                          <td className={`${tdClass} text-sm`}>{asked(c)}</td>
                          <td className={tdClass}>
                            <Link href={`/questions?cat=${c.category.id}`} title={`Open the ${c.questions} questions in ${c.category.name} in the Question bank`} className="block">
                              <CoverageBar coverage={c.coverage} label={c.questions ? `${c.verified} of ${c.questions} verified` : "no questions yet"} />
                            </Link>
                          </td>
                          <td className={tdClass}>
                            <div className="flex items-center justify-end gap-1">
                              {c.questions ? <PracticeButton roleId={id} categoryId={c.category.id} name={c.category.name} /> : null}
                              <form action={removeRoleCategoryAction.bind(null, id, c.category.id)}>
                                <button type="submit" title={`Take ${c.category.name} off this role. Its questions keep the category.`} className={buttonClass("ghost", "min-h-9 px-2 !text-danger")}>
                                  <X aria-hidden />
                                  <span className="sr-only">Remove</span>
                                </button>
                              </form>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <Banner tone="info">No categories on this role yet. Add the ones it usually tests, or pick your own below.</Banner>
              )}
              <div className="mt-4 flex flex-wrap items-end gap-3 border-t border-line pt-4">
                <form action={setRoleCategoryAction.bind(null, id)} className="flex min-w-0 flex-1 flex-wrap items-end gap-2">
                  <div className="min-w-64 flex-1">
                    <CategoryPicker name="categories" label="Add a category to this role" options={options.filter((o) => !onRole.has(o.id))} />
                  </div>
                  <select name="weight" defaultValue="core" aria-label="Weight" title="Core: every interview tests it. Sometimes: some do." className={`${selectClass} min-h-11`}>
                    {ROLE_CATEGORY_WEIGHTS.map((w) => (
                      <option key={w} value={w}>
                        {WEIGHT_LABELS[w]}
                      </option>
                    ))}
                  </select>
                  <SubmitButton icon={<Plus />} variant="secondary" pending="Adding…" title="Add the picked categories to this role. A name you typed is added to your category list too.">
                    Add
                  </SubmitButton>
                </form>
                <form action={suggestRoleCategoriesAction.bind(null, id)}>
                  <SubmitButton icon={<Sparkles />} variant="ghost" pending="Adding…" title="Add the categories this role and level usually test that are not on it yet. Nothing already here changes.">
                    Add the usual ones for this role
                  </SubmitButton>
                </form>
              </div>
            </Card>
          </div>

          <Card title="Gaps for this role" icon={<AlertTriangle />}>
            {role.gaps.length ? (
              <>
                <p className="text-sm text-text">
                  {role.gaps
                    .map((g) =>
                      g.questions
                        ? `${g.category.name} is core${g.askedTimes ? `, asked ${asked(g)},` : ""} but only ${g.verified} of ${g.questions} ${g.questions === 1 ? "question has" : "questions have"} a verified answer.`
                        : `${g.category.name} is core and has no questions yet.`,
                    )
                    .join(" ")}
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {practiceGap ? <PracticeButton roleId={id} categoryId={practiceGap.category.id} name={practiceGap.category.name} primary /> : null}
                  {practiceGap ? (
                    <Link href={`/questions?cat=${practiceGap.category.id}&answers=1`} title={`Open the ${practiceGap.category.name} questions in the Question bank with their answers, to write or draft the missing ones`} className={buttonClass("secondary", "min-h-9 px-3 text-[13px]")}>
                      <Tags aria-hidden />
                      Answer the {practiceGap.questions - practiceGap.verified} open {practiceGap.category.name} {practiceGap.questions - practiceGap.verified === 1 ? "question" : "questions"}
                    </Link>
                  ) : null}
                  {emptyGap ? (
                    <Link href="/questions?add=1" title={`Add a question you expect in ${emptyGap.category.name}, with your answer`} className={buttonClass("secondary", "min-h-9 px-3 text-[13px]")}>
                      <Plus aria-hidden />
                      Add a {emptyGap.category.name} question
                    </Link>
                  ) : null}
                </div>
              </>
            ) : (
              <p className="text-sm text-muted">
                {role.categories.some((c) => c.weight === "core") ? "No gaps: every core category has questions, and at least half have a verified answer." : "Mark at least one category Core to see gaps."}
              </p>
            )}
          </Card>
        </div>

        <div className="min-w-0 space-y-5">
          <Card title="Role setup" icon={<Settings2 />}>
            <dl className="grid grid-cols-[7rem_1fr] gap-x-4 gap-y-2 text-sm">
              <dt className="text-muted">Role</dt>
              <dd className="font-bold text-ink">
                {p.role.name}
                {p.role.key ? "" : " (your own)"}
              </dd>
              <dt className="text-muted">Level</dt>
              <dd>
                <b className="text-ink">{level?.label ?? p.level}</b> · {p.handsOn}% hands-on
              </dd>
              <dt className="text-muted">Industry</dt>
              <dd>{p.industry?.name ?? "None"}</dd>
              <dt className="text-muted">Specification</dt>
              <dd>{spec.length ? spec.map((f) => p.spec[f.key]).join(" ") : <span className="text-muted">Not written</span>}</dd>
            </dl>
            <form action={renameRoleAction.bind(null, id)} className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-4">
              <input name="name" defaultValue={role.name} maxLength={NAME_MAX} aria-label="Role name" className={`${inputClass} min-h-9 max-w-64 flex-1 py-1 text-[13px]`} />
              <SubmitButton icon={<Pencil />} variant="secondary" pending="Saving…" title="Rename this role. Jobs that use it show the new name.">
                Rename
              </SubmitButton>
            </form>
            <Link href={`/roles/${encodeURIComponent(id)}/structure?step=1`} title="Change the role, level, hands-on share, industry and specification" className={`${buttonClass("secondary", "mt-3 min-h-9 px-3 text-[13px]")}`}>
              <Pencil aria-hidden />
              Edit setup
            </Link>
          </Card>

          <Card title="Cheat sheet structure" icon={<Layers />}>
            <p className="mb-3 text-sm text-muted">The sections every job of this role puts on its cheat sheets. A job can keep its own version without changing the role.</p>
            {!p.active ? <Banner tone="warn">Not saved yet: jobs that follow this role do not use it until you save it in the last step.</Banner> : null}
            <ul className="space-y-1 text-sm">
              {LINE_DEFS.map((d) => {
                const line = byKey.get(d.key);
                return (
                  <li key={d.key} className={`flex items-start gap-2 ${line?.on ? "text-ink" : "text-muted"}`}>
                    {line?.on ? <CheckSquare className="mt-0.5 size-4 shrink-0 text-people" aria-label="On" /> : <Square className="mt-0.5 size-4 shrink-0" aria-label="Off" />}
                    <span>
                      <b>{d.label}</b>
                      {line?.on && line.text ? `: ${line.text}` : ""}
                    </span>
                  </li>
                );
              })}
              {p.custom ? (
                <li className="flex items-start gap-2 text-ink">
                  <CheckSquare className="mt-0.5 size-4 shrink-0 text-people" aria-label="On" />
                  <span>
                    <b>{p.custom.title}</b> (your own section)
                  </span>
                </li>
              ) : null}
            </ul>
            <Link href={`/roles/${encodeURIComponent(id)}/structure?step=5`} title="Tick sections on or off and edit their lines, for every job that follows this role" className={`${buttonClass("secondary", "mt-3 min-h-9 px-3 text-[13px]")}`}>
              <Pencil aria-hidden />
              Edit structure
            </Link>
          </Card>

          <div id="jobs" className="scroll-mt-4">
            <Card title="Jobs using this role" icon={<Briefcase />}>
              {role.jobs.length ? (
                <ul className="divide-y divide-line text-sm">
                  {role.jobs.map((j) => (
                    <li key={j.id} className="flex flex-wrap items-center gap-2 py-2">
                      <Link href={jobHref(j.id)} title={`Open the ${j.title} job`} className="min-w-0 flex-1 font-semibold text-ink hover:text-accent-text">
                        {j.company ? `${j.company} · ` : ""}
                        {j.title}
                      </Link>
                      <Chip tone={STAGE_TONES[j.stage]}>{STAGE_LABELS[j.stage]}</Chip>
                      <JobPaused hold={holds.get(j.id)} today={today} />
                      {j.own ? (
                        <Link href={`/jobs/${encodeURIComponent(j.id)}/sheet-profile?step=6`} title="This job keeps its own version of the cheat sheet structure. Open it to go back to the role's." className="text-xs font-bold text-product">
                          own version
                        </Link>
                      ) : null}
                      <form action={unlinkJobAction.bind(null, id, j.id)}>
                        <button type="submit" title={`Stop using this role for the ${j.title} job. The job keeps a copy of the structure.`} className="rounded p-1 text-muted hover:text-danger">
                          <Unlink className="size-4" aria-hidden />
                          <span className="sr-only">Stop using this role</span>
                        </button>
                      </form>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted">No job uses this role yet.</p>
              )}
              {otherJobs.length ? (
                <form action={useRoleForJobAction.bind(null, id)} className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
                  <select name="jobId" required defaultValue="" aria-label="Job" className={`${selectClass} min-h-9 min-w-0 flex-1 py-1 text-[13px]`}>
                    <option value="" disabled>
                      Pick a job…
                    </option>
                    {otherJobs.map((j) => (
                      <option key={j.id} value={j.id}>
                        {j.company ? `${j.company} · ` : ""}
                        {j.title}
                        {j.roleProfileId ? " (uses another role)" : ""}
                      </option>
                    ))}
                  </select>
                  <SubmitButton icon={<Link2 />} variant="secondary" pending="Linking…" title="Use this role for the picked job: its sheets follow this role's structure, replacing any version of its own">
                    Use for this job
                  </SubmitButton>
                </form>
              ) : null}
            </Card>
          </div>

          <details className="rounded-xl border border-line bg-surface px-5 py-3">
            <summary className="cursor-pointer text-sm font-bold text-danger" title="Delete this role">
              Delete this role
            </summary>
            <p className="mt-2 text-sm text-muted">
              Jobs that use it keep a copy of its cheat sheet structure as their own. Questions keep their categories; only this role&apos;s list of them goes.
            </p>
            <form action={deleteRoleAction.bind(null, id)} className="mt-3">
              <SubmitButton variant="danger" icon={<Trash2 />} pending="Deleting…" title={`Delete the ${role.name} role for good`}>
                Delete {role.name}
              </SubmitButton>
            </form>
          </details>
        </div>
      </div>
    </>
  );
}
