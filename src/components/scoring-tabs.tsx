import { ClipboardCheck, ListChecks, Ruler } from "lucide-react";
import Link from "next/link";

export type ScoringTab = "rubrics" | "review" | "check";

const TABS: { id: ScoringTab; href: string; label: string; title: string; icon: typeof Ruler }[] = [
  { id: "rubrics", href: "/rubrics", label: "1. Rubrics", title: "How each answer type is scored", icon: Ruler },
  { id: "review", href: "/grading/review", label: "2. Review scores", title: "Agree with or change Claude's scores", icon: ListChecks },
  { id: "check", href: "/grading", label: "3. Check the scorer", title: "Grade a few answers blind to check Claude", icon: ClipboardCheck },
];

/** The three scoring steps as tabs of one Scoring page, in the order you do them. Each tab keeps its own address, so links and the back button keep working. */
export function ScoringTabs({ active }: { active: ScoringTab }) {
  return (
    <nav aria-label="Scoring" className="mb-6 flex gap-1 border-b border-line">
      {TABS.map(({ id, href, label, title, icon: Icon }) => {
        const on = id === active;
        return (
          <Link key={id} href={href} title={title} aria-current={on ? "page" : undefined}
            className={`-mb-px inline-flex min-h-11 items-center gap-2 border-b-2 px-4 text-sm font-bold ${on ? "border-accent text-ink" : "border-transparent text-muted hover:text-ink"}`}>
            <Icon className="size-4" aria-hidden />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
