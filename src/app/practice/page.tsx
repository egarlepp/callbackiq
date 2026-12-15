import { SortableTable } from "@/components/sortable-table";
import Link from "next/link";
import { Mic, Upload } from "lucide-react";
import { startPracticeAction } from "./actions";
import { SubmitButton } from "@/components/submit-button";
import {
  Banner,
  ButtonLink,
  CATEGORY_LABELS,
  Chip,
  METHODOLOGY_HINTS,
  METHODOLOGY_LABELS,
  PageHeader,
  SectionLabel,
  selectClass,
  } from "@/components/ui";
import { appConfig, claudeStatus, friendlyError, requireUnlocked } from "@/lib/app/server";
import { DEFAULT_METHODOLOGY, METHODOLOGIES, QUESTION_CATEGORIES } from "@/lib/db/schema";
import { filterOptions, listQuestions } from "@/lib/services/bank";
import { listPracticeSessions } from "@/lib/services/practice";
import { getPickedSpeechModel } from "@/lib/services/settings";
import { transcriberStatus } from "@/lib/speech/adapter";

const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

export default async function PracticePage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  const config = appConfig();
  const hasKey = (await claudeStatus()).keySource !== null;
  const opts = filterOptions(db);
  const questionCount = listQuestions(db).length;
  const sessions = listPracticeSessions(db);
  const speech = await transcriberStatus(config.speech, getPickedSpeechModel(db));

  return (
    <>
      <PageHeader title="Practice out loud" eyebrow="Practice">
        The app reads a question, you answer aloud, and you get a transcript, a rubric score and a suggested answer that
        only uses facts you have verified.
      </PageHeader>
      {error ? <Banner tone="error">{friendlyError(error)}</Banner> : null}
      {!hasKey ? (
        <Banner tone="warn">
          Scoring needs a Claude API key.{" "}
          <Link href="/settings" className="font-bold underline">
            Add it in Settings
          </Link>
          .
        </Banner>
      ) : null}
      {speech.ready ? (
        <Banner tone="info">
          Transcripts come from {speech.name}, on this computer.{" "}
          {speech.pickedMissing ? "The model you picked is no longer found, so this one is used instead. " : null}
          <Link href="/settings/speech" className="underline">Change model</Link>
        </Banner>
      ) : (
        <Banner tone="info">
          {speech.reason === "MODEL_MISSING"
            ? "WHISPER_MODEL points at a file that does not exist, and no other speech model was found."
            : "No local speech model found."}{" "}
          Until one is set up, the transcript comes from Chrome&apos;s live captions, which Chrome sends to Google, and
          filler words are not counted. You can always edit or type the transcript before scoring.{" "}
          <Link href="/settings/speech" className="underline">Set up a speech model</Link>
        </Banner>
      )}

      {questionCount === 0 ? (
        <div className="mb-12 rounded-xl border border-dashed border-line-2 p-10 text-center">
          <p className="mb-4 text-sm text-muted">Your question bank is empty. Import a transcript first.</p>
          <ButtonLink title="Import a transcript to fill your question bank" href="/import" icon={<Upload />}>
            Import a transcript
          </ButtonLink>
        </div>
      ) : (
        <form action={startPracticeAction} className="mb-12 space-y-6 rounded-xl border border-line bg-surface p-6">
          <fieldset>
            <legend className="mb-3">
              <SectionLabel className="mb-0">Answer methodology</SectionLabel>
            </legend>
            <div className="grid gap-3 sm:grid-cols-2">
              {METHODOLOGIES.map((m) => (
                <label
                  key={m}
                  className="flex cursor-pointer items-start gap-3 rounded-lg border border-line-2 p-4 text-sm has-[:checked]:border-accent has-[:checked]:bg-surface-2"
                >
                  <input type="radio" name="methodology" value={m} defaultChecked={m === DEFAULT_METHODOLOGY} className="mt-1 accent-[var(--accent)]" />
                  <span>
                    <span className="font-bold text-ink">{METHODOLOGY_LABELS[m]}</span>
                    {m === DEFAULT_METHODOLOGY ? <span className="text-muted"> (default)</span> : null}
                    <span className="mt-1 block text-muted">{METHODOLOGY_HINTS[m]}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend className="mb-3">
              <SectionLabel className="mb-0">Which questions (optional)</SectionLabel>
            </legend>
            <div className="flex flex-wrap items-end gap-3">
              <select name="category" defaultValue="" aria-label="Category" className={selectClass}>
                <option value="">All categories</option>
                {QUESTION_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {CATEGORY_LABELS[c]}
                  </option>
                ))}
              </select>
              {opts.themes.length ? (
                <select name="theme" defaultValue="" aria-label="Theme" className={selectClass}>
                  <option value="">All themes</option>
                  {opts.themes.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              ) : null}
              {opts.askedIn.length ? (
                <select name="round" defaultValue="" aria-label="Asked in" className={selectClass}>
                  <option value="">Any round</option>
                  {opts.askedIn.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              ) : null}
              <select name="company" defaultValue="" aria-label="Company" className={selectClass}>
                <option value="">All companies</option>
                {opts.companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <select name="role" defaultValue="" aria-label="Role" className={selectClass}>
                <option value="">All roles</option>
                {opts.roles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.company ? `${r.title} (${r.company})` : r.title}
                  </option>
                ))}
              </select>
              <select name="interviewer" defaultValue="" aria-label="Interviewer" className={selectClass}>
                <option value="">All interviewers</option>
                {opts.interviewers.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.company ? `${i.name} (${i.company})` : i.name}
                  </option>
                ))}
              </select>
            </div>
          </fieldset>
          <div className="flex flex-wrap items-center gap-4 border-t border-line pt-5">
            <SubmitButton title="Start a session with the questions you picked" icon={<Mic />} pending="Starting…">
              Start practicing
            </SubmitButton>
            <p className="text-xs text-muted">
              Questions you haven&apos;t practiced, scored low on, or that are due for review come up more often.
            </p>
          </div>
        </form>
      )}

      {sessions.length ? (
        <section>
          <h2 className="mb-3 text-lg font-bold text-ink">Recent sessions</h2>
          <SortableTable
            id="sessions"
            caption="Recent sessions"
            columns={[
              { key: "started", label: "Started" },
              { key: "method", label: "Method", tdClassName: "text-muted" },
              { key: "scored", label: "Scored" },
              { key: "average", label: "Average" },
              { key: "status", label: "Status" },
            ]}
            rows={sessions.map((s) => ({
              key: s.id,
              sort: { started: s.startedAt.getTime(), method: METHODOLOGY_LABELS[s.methodology], scored: s.scored, average: s.averageScore, status: s.endedAt ? 1 : 0 },
              cells: {
                started: (
                  <Link href={`/practice/${s.id}`} className="font-semibold text-ink hover:text-accent-text hover:underline">
                    {dateFmt.format(s.startedAt)}
                  </Link>
                ),
                method: METHODOLOGY_LABELS[s.methodology],
                scored: s.scored,
                average: s.averageScore ?? "—",
                status: s.endedAt ? <Chip>Ended</Chip> : <Chip tone="process">Open</Chip>,
              },
            }))}
          />
        </section>
      ) : null}
    </>
  );
}
