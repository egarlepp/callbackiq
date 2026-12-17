import { FolderOpen, Upload } from "lucide-react";
import Link from "next/link";

export type ImportsTab = "new" | "imported";

const TABS: { id: ImportsTab; href: string; label: string; title: string; icon: typeof Upload }[] = [
  { id: "new", href: "/import", label: "Import new", title: "Import a transcript, notes or a recording", icon: Upload },
  { id: "imported", href: "/sources", label: "Imported", title: "Everything you have imported, and the steps left on each", icon: FolderOpen },
];

/** The two views of Imports: bring something new in, or open what is already in. Each is its own address, so links and the back button keep working. */
export function ImportsTabs({ active, count }: { active: ImportsTab; count: number }) {
  return (
    <nav aria-label="Imports" className="mb-6 flex gap-1 border-b border-line">
      {TABS.map(({ id, href, label, title, icon: Icon }) => {
        const on = id === active;
        return (
          <Link
            key={id}
            href={href}
            title={title}
            aria-current={on ? "page" : undefined}
            className={`-mb-px inline-flex min-h-11 items-center gap-2 border-b-2 px-4 text-sm font-bold ${on ? "border-accent text-ink" : "border-transparent text-muted hover:text-ink"}`}
          >
            <Icon className="size-4" aria-hidden />
            {label}
            {id === "imported" ? (
              <span className={`rounded-full px-2 text-xs ${on ? "bg-accent text-on-accent" : "bg-surface-2 text-muted"}`}>{count}</span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}
