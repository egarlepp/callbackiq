import { ImportPanel } from "./import-panel";
import { PageHeader } from "@/components/ui";
import { appConfig, requireUnlocked } from "@/lib/app/server";
import { importInterviewChoices } from "@/lib/services/interview-link";
import { interviewerRoleOptions, jobOptions } from "@/lib/services/jobs";
import { getPickedSpeechModel } from "@/lib/services/settings";
import { transcriberStatus } from "@/lib/speech/adapter";

export default async function ImportPage({ searchParams }: { searchParams: Promise<{ job?: string }> }) {
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  const jobs = jobOptions(db);
  const { job } = await searchParams;
  const defaultJob = jobs.some((j) => j.roleId === job) ? job : "";
  const speech = await transcriberStatus(appConfig().speech, getPickedSpeechModel(db));
  const choices = importInterviewChoices(db);
  return (
    <>
      <PageHeader title="Import" eyebrow="Transcripts, notes and recordings">
        Pick the job and the interview each transcript, set of notes or recording is from, so it shows on that interview&apos;s page.
        Speaker labels and interviewer names help extraction tell interviewer questions from your answers.
      </PageHeader>
      <ImportPanel
        jobs={jobs}
        defaultJob={defaultJob}
        interviews={choices.interviews}
        people={choices.people}
        companyOfJob={choices.companyOfJob}
        roles={interviewerRoleOptions(db)}
        transcriber={speech.ready ? speech.name : null}
      />
    </>
  );
}
