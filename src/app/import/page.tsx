import { ImportForm } from "./import-form";
import { RecordingForm } from "./recording-form";
import { PageHeader } from "@/components/ui";
import { appConfig, requireUnlocked } from "@/lib/app/server";
import { jobOptions } from "@/lib/services/jobs";
import { getPickedSpeechModel } from "@/lib/services/settings";
import { transcriberStatus } from "@/lib/speech/adapter";

export default async function ImportPage({ searchParams }: { searchParams: Promise<{ job?: string }> }) {
  const ctx = await requireUnlocked();
  const jobs = jobOptions(ctx.database.db);
  const { job } = await searchParams;
  const defaultJob = jobs.some((j) => j.roleId === job) ? job : "";
  const speech = await transcriberStatus(appConfig().speech, getPickedSpeechModel(ctx.database.db));
  return (
    <>
      <PageHeader title="Import" eyebrow="Transcripts and notes">
        Pick the job each transcript or set of notes is for, so it shows on that job&apos;s page. Speaker labels help extraction tell
        interviewer questions from your answers.
      </PageHeader>
      <ImportForm jobs={jobs} defaultJob={defaultJob} />
      <section className="mt-12">
        <h2 className="mb-1 text-lg font-bold text-ink">Import a recorded interview</h2>
        <p className="mb-4 max-w-3xl text-sm text-muted">
          A whole interview or mock you recorded elsewhere. It becomes a transcript here, and question extraction splits it into
          the questions you were asked and your answers.
        </p>
        <RecordingForm transcriber={speech.ready ? speech.name : null} jobs={jobs} defaultJob={defaultJob} />
      </section>
    </>
  );
}
