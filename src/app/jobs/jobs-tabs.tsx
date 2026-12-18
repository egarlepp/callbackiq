import { BriefcaseBusiness, Target } from "lucide-react";
import Link from "next/link";
import { JobsTogetherToggle } from "./jobs-together-toggle";

export type JobsTab = "pipeline" | "fit";

const TABS: { id: JobsTab; href: string; label: string; title: string; icon: typeof Target }[] = [
  { id: "pipeline", href: "/jobs", label: "Job Pipeline", title: "Where each job stands: stage, interviews and job description readiness", icon: BriefcaseBusiness },
  { id: "fit", href: "/jobs?tab=fit", label: "Job Fit", title: "What each job description asks for and how ready you are for it", icon: Target },
];

/** The two views of Jobs. Each is its own address, so links and the back button keep working. */
export function JobsTabs({
  active,
  jobs,
  analyzed,
  together,
  toggleHref,
}: {
  active: JobsTab;
  jobs: number;
  analyzed: number;
  together: boolean;
  /** This page with the other way of showing jobs. */
  toggleHref: string;
}) {
  return (
    <nav aria-label="Jobs" className="mb-6 flex items-end gap-1 border-b border-line">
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
            <span className={`rounded-full px-2 text-xs ${on ? "bg-accent text-on-accent" : "bg-surface-2 text-muted"}`}>
              {id === "pipeline" ? jobs : `${analyzed} analyzed`}
            </span>
          </Link>
        );
      })}
      <JobsTogetherToggle together={together} href={toggleHref} />
    </nav>
  );
}
