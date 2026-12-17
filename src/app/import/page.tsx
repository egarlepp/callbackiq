import { ImportPanel, type ImportMode } from "./import-panel";
import { PageHeader } from "@/components/ui";
import { ImportsTabs } from "@/components/imports-tabs";
import { listSources } from "@/lib/services/sources";
import { appConfig, claudeStatus, requireUnlocked } from "@/lib/app/server";
import { importInterviewChoices } from "@/lib/services/interview-link";
import { interviewerRoleOptions, jobOptions } from "@/lib/services/jobs";
import { getSpeechModelFor } from "@/lib/services/settings";
import { transcriberStatus } from "@/lib/speech/adapter";

// Kept here: a constant imported from the client panel would arrive as a client reference.
const MODES: readonly ImportMode[] = ["transcript", "notes", "recording"];

export default async function ImportPage({ searchParams }: { searchParams: Promise<{ job?: string; interview?: string; mode?: string }> }) {
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  const jobs = jobOptions(db);
  const { job, interview, mode } = await searchParams;
  const defaultJob = jobs.some((j) => j.roleId === job) ? (job ?? "") : "";
  const speech = await transcriberStatus(appConfig().speech, getSpeechModelFor(db, "recording-import"));
  const choices = importInterviewChoices(db);
  // Links such as Home's "Import the recording" open on one interview, in one mode.
  const defaultInterview = defaultJob && (choices.interviews[defaultJob] ?? []).some((o) => o.id === interview) ? (interview ?? "") : "";
  const defaultMode = MODES.find((m) => m === mode) ?? "transcript";
  return (
    <>
      <PageHeader title="Imports" eyebrow="Transcripts, notes and recordings">
        Bring in what came out of a call. Pick the job and the interview it is from, so it shows on that interview&apos;s page;
        the import then lists the steps that turn it into questions, timings and lessons.
      </PageHeader>
      <ImportsTabs active="new" count={listSources(db).length} />
      <ImportPanel
        jobs={jobs}
        defaultJob={defaultJob}
        defaultInterview={defaultInterview}
        defaultMode={defaultMode}
        interviews={choices.interviews}
        people={choices.people}
        companyOfJob={choices.companyOfJob}
        roles={interviewerRoleOptions(db)}
        transcriber={speech.ready ? speech.name : null}
        claudeReady={(await claudeStatus()).ready}
      />
    </>
  );
}
