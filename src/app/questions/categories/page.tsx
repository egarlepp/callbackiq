import { Archive, ArchiveRestore, GitMerge, Plus, Save, Tags, Trash2 } from "lucide-react";
import Link from "next/link";
import { CategoryDot } from "@/components/category-picker";
import { RolesTabs } from "@/components/roles-tabs";
import { SubmitButton } from "@/components/submit-button";
import { Banner, buttonClass, Card, inputClass, PageHeader, selectClass } from "@/components/ui";
import { requireUnlocked } from "@/lib/app/server";
import { COMPANY_COLOR_KEYS, COMPANY_COLORS } from "@/lib/jobs/company-look";
import { categoryRoleGrid } from "@/lib/services/role-library";
import { listSavedProfiles } from "@/lib/services/role-profiles";
import { CATEGORY_DESCRIPTION_MAX, CATEGORY_NAME_MAX, listCategoriesWithCounts } from "@/lib/services/work-categories";
import { addCategoryAction, archiveCategoryAction, deleteCategoryAction, mergeCategoriesAction, updateCategoryAction } from "./actions";

export const dynamic = "force-dynamic";

type Params = { error?: string; added?: string; saved?: string; archived?: string; restored?: string; deleted?: string; merged?: string; show?: string };

function ColorSelect({ value }: { value?: string }) {
  return (
    <select name="color" defaultValue={value ?? ""} aria-label="Color" title="The dot shown beside the category" className={`${selectClass} min-h-9 py-1 text-[13px]`}>
      <option value="">Color: automatic</option>
      {COMPANY_COLOR_KEYS.map((k) => (
        <option key={k} value={k}>
          {COMPANY_COLORS[k].label}
        </option>
      ))}
    </select>
  );
}

/** Which of your roles a category belongs to: core ones in bold. */
function RoleWeights({ weights, names }: { weights?: Map<string, "core" | "sometimes">; names: Map<string, string> }) {
  const list = [...(weights ?? new Map()).entries()].filter(([id]) => names.has(id)).sort((a, b) => (a[1] === b[1] ? 0 : a[1] === "core" ? -1 : 1));
  if (!list.length) return <span className="basis-full pl-5 text-xs text-muted">Roles: none yet</span>;
  return (
    <span className="flex basis-full flex-wrap items-center gap-1 pl-5 text-xs" title="Your roles that test this category: core, or sometimes">
      <span className="text-muted">Roles:</span>
      {list.map(([id, w]) => (
        <Link key={id} href={`/roles/${id}#categories`} title={`${names.get(id)}: ${w === "core" ? "core" : "sometimes"}. Open the role.`} className={`rounded-full px-2 py-0.5 ${w === "core" ? "bg-accent font-bold text-on-accent" : "border border-line-2 text-muted"}`}>
          {names.get(id)}
        </Link>
      ))}
    </span>
  );
}

export default async function CategoriesPage({ searchParams }: { searchParams: Promise<Params> }) {
  const sp = await searchParams;
  const ctx = await requireUnlocked();
  const all = listCategoriesWithCounts(ctx.database.db);
  const grid = categoryRoleGrid(ctx.database.db);
  const roleNames = new Map(listSavedProfiles(ctx.database.db).map((r) => [r.id, r.name]));
  const showAll = sp.show === "all";
  const active = all.filter((c) => !c.archived);
  const archivedCount = all.length - active.length;
  const list = showAll ? all : active;
  const named = (id?: string) => all.find((c) => c.id === id)?.name;
  const small = `${inputClass} min-h-9 py-1 text-[13px]`;

  return (
    <>
      <PageHeader title="Categories" eyebrow="Questions">
        What part of the job each question tests, such as Hiring, Coaching or Demo capability. A question can be in several. Separate from its
        type (behavioral, situational…), which says how it is asked and scored. Claude picks from this list when it pulls questions out of a
        transcript, and only suggests a new one, which you add from the review screen.
      </PageHeader>
      <RolesTabs active="categories" />

      {sp.error ? <Banner tone="error">{sp.error}</Banner> : null}
      {sp.added ? <Banner tone="ok">Added {named(sp.added) ? `“${named(sp.added)}”` : "the category"}.</Banner> : null}
      {sp.saved && !sp.merged ? <Banner tone="ok">Saved {named(sp.saved) ? `“${named(sp.saved)}”` : "the category"}. Every question in it shows the change.</Banner> : null}
      {sp.merged ? <Banner tone="ok">Merged into “{named(sp.saved)}”. Its questions moved there, and the old name still finds it.</Banner> : null}
      {sp.archived ? <Banner tone="ok">Archived. Questions keep it, but it is no longer offered when tagging.</Banner> : null}
      {sp.restored ? <Banner tone="ok">Brought back into the pickers.</Banner> : null}
      {sp.deleted ? <Banner tone="ok">Deleted and taken off every question.</Banner> : null}

      <div className="mb-6 grid gap-4 lg:grid-cols-2">
        <Card title="Add a category" icon={<Plus />}>
          <form action={addCategoryAction} className="flex flex-wrap items-center gap-2">
            <input name="name" required maxLength={CATEGORY_NAME_MAX} placeholder="Name, such as Forecasting" aria-label="Name" className={`${small} max-w-60`} />
            <ColorSelect />
            <input name="description" maxLength={CATEGORY_DESCRIPTION_MAX} placeholder="What it covers (optional; Claude reads it)" aria-label="What it covers" className={`${small} min-w-60 flex-1`} />
            <SubmitButton title="Add this category to your list" icon={<Plus />} pending="Adding…" variant="secondary">
              Add
            </SubmitButton>
          </form>
        </Card>
        <Card title="Merge two categories" icon={<GitMerge />}>
          <form action={mergeCategoriesAction} className="flex flex-wrap items-center gap-2 text-sm">
            <span>Merge</span>
            <select name="mergeId" required defaultValue="" aria-label="Category to merge" className={`${selectClass} min-h-9 py-1 text-[13px]`}>
              <option value="" disabled>
                Pick one…
              </option>
              {all.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.questions})
                </option>
              ))}
            </select>
            <span>into</span>
            <select name="keepId" required defaultValue="" aria-label="Category to keep" className={`${selectClass} min-h-9 py-1 text-[13px]`}>
              <option value="" disabled>
                Pick one…
              </option>
              {all.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.questions})
                </option>
              ))}
            </select>
            <SubmitButton title="Move the first category's questions into the second and remove the first; its name is kept as another name for the second" icon={<GitMerge />} pending="Merging…" variant="secondary">
              Merge
            </SubmitButton>
          </form>
          <p className="mt-2 text-xs text-muted">For near-duplicates such as “Mentoring” and “Developing people”.</p>
        </Card>
      </div>

      <Card
        title={`Your categories (${active.length})`}
        icon={<Tags />}
        actions={
          archivedCount ? (
            <Link href={showAll ? "/questions/categories" : "/questions/categories?show=all"} title={showAll ? "Hide archived categories" : "Show archived categories too"} className={buttonClass("ghost", "min-h-9 px-3 text-[13px]")}>
              {showAll ? "Hide archived" : `Show ${archivedCount} archived`}
            </Link>
          ) : null
        }
        padded={false}
      >
        {list.length ? (
          <ul className="divide-y divide-line">
            {list.map((c) => (
              <li key={c.id} id={`cat-${c.id}`} className={`flex flex-wrap items-center gap-3 px-5 py-3 ${c.archived ? "opacity-60" : ""} ${sp.saved === c.id || sp.added === c.id ? "bg-accent/5" : ""}`}>
                <form action={updateCategoryAction.bind(null, c.id)} className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                  <CategoryDot hex={c.hex} />
                  <input name="name" required defaultValue={c.name} maxLength={CATEGORY_NAME_MAX} aria-label="Name" className={`${small} max-w-56 font-semibold`} />
                  <ColorSelect value={c.color} />
                  <input name="description" defaultValue={c.description ?? ""} maxLength={CATEGORY_DESCRIPTION_MAX} placeholder="What it covers" aria-label="What it covers" className={`${small} min-w-60 flex-1`} />
                  <button type="submit" title="Save the name, color and description" className={buttonClass("secondary", "min-h-9 px-3 text-[13px]")}>
                    <Save aria-hidden />
                    Save
                  </button>
                </form>
                <Link href={`/questions?cat=${c.id}`} title={`Open the ${c.questions} questions in ${c.name}`} className="min-w-24 text-sm font-semibold text-accent-text underline">
                  {c.questions} {c.questions === 1 ? "question" : "questions"}
                </Link>
                {c.aliases.length ? <span className="text-xs text-muted" title="Names merged into this one">also: {c.aliases.join(", ")}</span> : null}
                {c.archived ? <span className="text-xs font-bold text-muted">Archived</span> : null}
                <form action={archiveCategoryAction.bind(null, c.id, !c.archived)}>
                  <button
                    type="submit"
                    title={c.archived ? "Offer this category again when tagging" : "Stop offering this category when tagging; its questions keep it"}
                    className={buttonClass("ghost", "min-h-9 px-3 text-[13px]")}
                  >
                    {c.archived ? <ArchiveRestore aria-hidden /> : <Archive aria-hidden />}
                    {c.archived ? "Restore" : "Archive"}
                  </button>
                </form>
                <details className="relative">
                  <summary className={buttonClass("ghost", "min-h-9 cursor-pointer list-none px-3 text-[13px]")} title="Delete this category">
                    <Trash2 aria-hidden />
                    <span className="sr-only">Delete</span>
                  </summary>
                  <form action={deleteCategoryAction.bind(null, c.id)} className="absolute right-0 z-20 mt-1 w-72 rounded-lg border border-line-2 bg-surface p-3 text-sm shadow-lg">
                    <p className="mb-2">
                      Delete “{c.name}”? It comes off {c.questions === 1 ? "1 question" : `${c.questions} questions`}; the questions stay.
                    </p>
                    <button type="submit" title={`Delete ${c.name} for good`} className={buttonClass("danger", "min-h-9 px-3 text-[13px]")}>
                      <Trash2 aria-hidden />
                      Delete
                    </button>
                  </form>
                </details>
                <RoleWeights weights={grid.get(c.id)} names={roleNames} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="p-5 text-sm">No categories yet. Add one above, or from a question in the bank.</p>
        )}
      </Card>
    </>
  );
}
