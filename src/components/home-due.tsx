import {
  CalendarClock,
  CircleCheck,
  FileAudio,
  ListTodo,
  Mail,
  NotebookPen,
} from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { CompanyBadge } from "@/components/company-badge";
import { formatTime, relativeDay } from "@/lib/jobs/calendar";
import { thankYouHref } from "@/lib/links";
import { DUE_MORE_LIMIT, type DueItem } from "@/lib/services/home-due";
import type { CalendarEvent } from "@/lib/services/jobs";

/*
 * Home, right column: everything owed across every job, whichever job the
 * chips focus on. The most urgent item gets its buttons; the next few get a
 * line each. Server-rendered on navy; colors match the Home banner.
 */

const who = (e: CalendarEvent) => e.company ?? e.title;
const interviewHref = (e: CalendarEvent) =>
  `/jobs/${encodeURIComponent(e.roleId)}/interview/${encodeURIComponent(e.id)}`;
const debriefHref = (e: CalendarEvent) =>
  `${interviewHref(e)}?tab=after#debrief`;
const prepHref = (e: CalendarEvent) => `${interviewHref(e)}?tab=before#days`;
const recordingHref = (e: CalendarEvent) =>
  `/import?job=${encodeURIComponent(e.roleId)}&interview=${encodeURIComponent(e.id)}&mode=recording`;

const ACTION =
  "inline-flex min-h-11 items-center gap-2 rounded-md px-4 text-sm font-bold";
const PRIMARY = `${ACTION} bg-teal text-navy hover:brightness-110`;
const SECONDARY = `${ACTION} border border-navy-trace text-white hover:bg-navy-line`;

function steps(n: number, noun: string): string {
  return `${n} ${noun} ${n === 1 ? "step" : "steps"}`;
}

/** The headline, why it matters, and its buttons, for the item on top. */
function lead(
  item: DueItem,
  today: string,
): { title: string; body: string; actions: ReactNode } {
  const e = item.event;
  const when = relativeDay(today, e.date);
  if (item.kind === "debrief") {
    return {
      title: `Debrief ${who(e)}, ${e.name}`,
      body: `${when}. Write it while it's fresh. It feeds the thank-you notes and the next round's prep.`,
      actions: (
        <>
          <Link
            href={debriefHref(e)}
            className={PRIMARY}
            title={`Write the debrief for ${who(e)}, ${e.name}`}
          >
            <NotebookPen className="size-4" aria-hidden />
            Write the debrief
          </Link>
          <Link
            href={recordingHref(e)}
            className={SECONDARY}
            title={`Import the recording of ${who(e)}, ${e.name}`}
          >
            <FileAudio className="size-4" aria-hidden />
            Import the recording
          </Link>
        </>
      ),
    };
  }
  if (item.kind === "thanks") {
    return {
      title: `Thank-you notes for ${who(e)}, ${e.name}`,
      body: item.afterDebrief
        ? `${when}. The notes are written from your debrief, so start there.`
        : `${when}. Your debrief is done, so the notes can be drafted from it.`,
      actions: (
        <Link
          href={item.afterDebrief ? debriefHref(e) : thankYouHref(e.id)}
          className={PRIMARY}
          title={`Write the thank-you notes for ${who(e)}, ${e.name}`}
        >
          <Mail className="size-4" aria-hidden />
          {item.afterDebrief ? "Write the debrief first" : "Write the notes"}
        </Link>
      ),
    };
  }
  const late = [...item.overdue, ...item.dueNow];
  const counts = [
    item.overdue.length ? steps(item.overdue.length, "prep") + " overdue" : "",
    item.dueNow.length ? `${item.dueNow.length} to do now` : "",
  ]
    .filter(Boolean)
    .join(", ");
  const time = formatTime(e.time);
  return {
    title: `Prep for ${who(e)}, ${e.name}`,
    body: `${when}${time ? ` at ${time}` : ""}. ${counts}: ${late.slice(0, 2).join(" · ")}${late.length > 2 ? ` · +${late.length - 2} more` : ""}.`,
    actions: (
      <Link
        href={prepHref(e)}
        className={PRIMARY}
        title={`Open the prep for ${who(e)}, ${e.name}`}
      >
        <ListTodo className="size-4" aria-hidden />
        Open the prep
      </Link>
    ),
  };
}

/** One line for an item below the top one: what it is, and when. */
function line(
  item: DueItem,
  today: string,
): { href: string; what: string; when: string; soft: boolean } {
  const e = item.event;
  if (item.kind === "debrief")
    return {
      href: debriefHref(e),
      what: "debrief",
      when: relativeDay(today, e.date).toLowerCase(),
      soft: false,
    };
  if (item.kind === "thanks") {
    return {
      href: item.afterDebrief ? debriefHref(e) : thankYouHref(e.id),
      what: "thank-you notes",
      when: item.afterDebrief
        ? "after the debrief"
        : relativeDay(today, e.date).toLowerCase(),
      soft: item.afterDebrief,
    };
  }
  const n = item.overdue.length || item.dueNow.length;
  return {
    href: prepHref(e),
    what: `${n} prep ${n === 1 ? "step" : "steps"}`,
    when: item.overdue.length ? "overdue" : "to do now",
    soft: false,
  };
}

export function HomeDue({
  items,
  today,
}: {
  items: readonly DueItem[];
  today: string;
}) {
  const [top, ...rest] = items;
  const shown = rest.slice(0, DUE_MORE_LIMIT);
  const head = top ? lead(top, today) : null;
  return (
    <section
      aria-labelledby="due-title"
      className="flex scroll-mt-4 flex-col gap-3 rounded-xl bg-navy-2 p-5 text-on-brand dark:border dark:border-navy-line"
      id="due"
    >
      <h2
        id="due-title"
        className="flex items-center gap-2 text-xs font-bold tracking-[0.14em] text-teal uppercase"
      >
        <CalendarClock className="size-4" aria-hidden />
        Due across all jobs
      </h2>
      {top && head ? (
        <>
          <div className="flex items-start gap-3">
            <CompanyBadge
              look={top.event.look}
              size="md"
              label={who(top.event)}
            />
            <div className="min-w-0">
              <h3 className="text-[17px] leading-snug font-bold text-white">
                {head.title}
              </h3>
              <p className="mt-1 text-sm leading-relaxed">{head.body}</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">{head.actions}</div>
          {shown.length ? (
            <ul className="flex flex-col gap-1 border-t border-navy-line pt-3 text-sm">
              {shown.map((item) => {
                const l = line(item, today);
                return (
                  <li key={`${item.kind}-${item.event.id}`}>
                    <Link
                      href={l.href}
                      className="flex items-center justify-between gap-3 rounded-md px-1.5 py-1.5 hover:bg-navy-line"
                    >
                      <span className="min-w-0 truncate">
                        <span className="font-bold text-white">
                          {who(item.event)}
                        </span>{" "}
                        · {l.what}
                      </span>
                      <span
                        className={`shrink-0 text-xs font-semibold ${l.soft ? "text-on-brand-muted" : "text-teal"}`}
                      >
                        {l.when}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : null}
          {rest.length > shown.length ? (
            <Link
              href="/jobs"
              className="text-xs font-bold text-teal hover:underline"
            >
              +{rest.length - shown.length} more across your jobs
            </Link>
          ) : null}
          <p className="text-xs text-on-brand-muted">
            These stay here whichever job you focus on.
          </p>
        </>
      ) : (
        <p className="flex items-center gap-2 text-sm">
          <CircleCheck className="size-4 shrink-0 text-teal" aria-hidden />
          Nothing due across your jobs: no debriefs, thank-you notes or late
          prep.
        </p>
      )}
    </section>
  );
}
