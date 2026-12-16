import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { LiveCockpit } from "@/components/interview/live-cockpit";
import { Breadcrumbs } from "@/components/ui";
import { requireUnlocked } from "@/lib/app/server";
import { backToInterviewLabel, interviewHref, jobCrumbs } from "@/lib/links";
import { markLiveUsedAction, saveLiveNotesAction } from "../actions";
import { interviewPath, liveProps, loadInterview, peopleLine, whenLine } from "../shared";

/** The Live view on its own, sized to keep open on a second screen during the call. */
export default async function InterviewLivePage({ params }: { params: Promise<{ roleId: string; roundId: string }> }) {
  const { roleId, roundId } = await params;
  const ctx = await requireUnlocked();
  const p = loadInterview(ctx.database.db, roleId, roundId);
  const live = liveProps(p);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Breadcrumbs items={[...jobCrumbs(p.job), { label: `Interview ${p.number}`, href: interviewHref(p.job.id, p.round.id) }]} />
          <h1 className="text-2xl font-extrabold text-ink">
            Live: {p.round.name}
            <span className="text-accent">.</span>
          </h1>
          <div className="text-sm text-muted">
            {whenLine(p)}
            {p.people.length ? ` · with ${peopleLine(p)}` : ""}
          </div>
        </div>
        <Link href={interviewPath(p.job.id, p.round.id)} title="Return to the full interview page" className="inline-flex min-h-11 items-center gap-1.5 text-sm font-bold text-accent-text">
          <ArrowLeft className="size-4" aria-hidden />
          {backToInterviewLabel(p.number)}
        </Link>
      </div>
      <LiveCockpit
        segments={p.runOfShow}
        intro={live.intro}
        proof={live.proof}
        risks={live.risks}
        stories={live.stories}
        ask={p.askQuestions}
        notes={p.liveNotes}
        saveNotes={saveLiveNotesAction.bind(null, p.job.id, p.round.id)}
        onFirstStart={markLiveUsedAction.bind(null, p.job.id, p.round.id)}
      />
    </div>
  );
}
