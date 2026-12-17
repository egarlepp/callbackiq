import { Bookmark, BookmarkPlus, Trash2 } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { SubmitButton } from "@/components/submit-button";
import { inputClass } from "@/components/ui";
import { MAX_VIEW_NAME, type SavedView } from "@/lib/services/saved-views";
import { deleteViewAction, saveViewAction } from "./view-actions";

export interface RailLink {
  key: string;
  label: ReactNode;
  count: number;
  href: string;
  active: boolean;
  title: string;
  /** A category's color. */
  dot?: string;
}

export interface RailSection {
  title: string;
  links: RailLink[];
}

function RailItem({ link }: { link: RailLink }) {
  return (
    <li>
      <Link
        href={link.href}
        title={link.title}
        aria-current={link.active ? "true" : undefined}
        className={`flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-[13px] transition-colors ${
          link.active ? "bg-surface-2 font-bold text-accent-text" : "text-ink hover:bg-surface-2"
        }`}
      >
        <span className="flex min-w-0 items-center gap-2">
          {link.dot ? <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: link.dot }} /> : null}
          <span className="truncate">{link.label}</span>
        </span>
        <span className={`shrink-0 tabular-nums ${link.active ? "" : "text-muted"}`}>{link.count}</span>
      </Link>
    </li>
  );
}

/**
 * The Question bank's left rail: ready-made lists (what to work on next),
 * types, categories and companies with how many questions each holds, and
 * the views you saved. Each link keeps the other filters and the view.
 */
export function BankRail({
  sections,
  views,
  activeViewId,
  back,
  query,
}: {
  sections: RailSection[];
  views: SavedView[];
  activeViewId: string | null;
  /** The page as it is now, to come back to after deleting a view. */
  back: string;
  /** What Save this view would keep (savedViewQuery of the page). */
  query: string;
}) {
  return (
    <nav aria-label="Question lists" className="rounded-xl border border-line bg-surface p-2 text-sm">
      {sections.map((s) =>
        s.links.length ? (
          <div key={s.title} className="mb-2">
            <h2 className="mx-2.5 mt-2 mb-1 text-[11px] font-extrabold tracking-widest text-muted uppercase">{s.title}</h2>
            <ul>
              {s.links.map((l) => (
                <RailItem key={l.key} link={l} />
              ))}
            </ul>
          </div>
        ) : null,
      )}
      <div className="mb-1">
        <h2 className="mx-2.5 mt-2 mb-1 text-[11px] font-extrabold tracking-widest text-muted uppercase">Saved views</h2>
        {views.length ? (
          <ul>
            {views.map((v) => (
              <li key={v.id} className="group flex items-center gap-1">
                <Link
                  href={v.query ? `/questions?${v.query}` : "/questions"}
                  title={`Open the view “${v.name}”: its filters, sort, grouping and rows per page`}
                  aria-current={activeViewId === v.id ? "true" : undefined}
                  className={`flex min-w-0 flex-1 items-center gap-2 rounded-md px-2.5 py-1.5 text-[13px] ${
                    activeViewId === v.id ? "bg-surface-2 font-bold text-accent-text" : "text-ink hover:bg-surface-2"
                  }`}
                >
                  <Bookmark aria-hidden className="size-3.5 shrink-0" />
                  <span className="truncate">{v.name}</span>
                </Link>
                <form action={deleteViewAction.bind(null, v.id)}>
                  <input type="hidden" name="back" value={back} />
                  <button
                    type="submit"
                    title={`Delete the saved view “${v.name}” (the questions stay)`}
                    className="inline-flex size-8 items-center justify-center rounded-md opacity-60 hover:bg-surface-2 hover:opacity-100 focus:opacity-100 [&_svg]:size-3.5"
                  >
                    <Trash2 aria-hidden />
                    <span className="sr-only">Delete {v.name}</span>
                  </button>
                </form>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mx-2.5 mb-1 text-xs text-muted">Keep a mix of filters, sort and grouping you come back to, such as one per job.</p>
        )}
        <details className="mx-1 mt-1">
          <summary className="flex cursor-pointer list-none items-center gap-2 rounded-md px-1.5 py-1.5 text-[13px] font-semibold text-accent-text hover:bg-surface-2 [&::-webkit-details-marker]:hidden">
            <BookmarkPlus aria-hidden className="size-4" />
            Save this view
          </summary>
          <form action={saveViewAction} className="mt-1.5 space-y-2 px-1.5 pb-1.5">
            <input type="hidden" name="back" value={back} />
            <input type="hidden" name="query" value={query} />
            <label className="block text-xs text-muted">
              Name
              <input name="name" required maxLength={MAX_VIEW_NAME} placeholder="Prep for Acme" className={`${inputClass} mt-1 min-h-9 py-1.5 text-[13px]`} />
            </label>
            <p className="text-xs text-muted">Saving with a name you already use replaces that view.</p>
            <SubmitButton title="Save the filters, sort, grouping and rows per page shown now under this name" icon={<BookmarkPlus aria-hidden />} variant="secondary" pending="Saving…">
              Save
            </SubmitButton>
          </form>
        </details>
      </div>
    </nav>
  );
}
