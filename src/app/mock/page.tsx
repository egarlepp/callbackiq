import { SortableTable } from "@/components/sortable-table";
import Link from "next/link";
import { Presentation, Theater, Upload } from "lucide-react";
import { startMockAction } from "./actions";
import { SubmitButton } from "@/components/submit-button";
import {
  Banner,
  ButtonLink,
  CellLink,
  Chip,
  METHODOLOGY_HINTS,
  METHODOLOGY_LABELS,
  PageHeader,
  SectionLabel,
  selectClass,
  } from "@/components/ui";
import { jobHref } from "@/lib/links";
import { appConfig, claudeStatus, friendlyError, requireUnlocked } from "@/lib/app/server";
import { DEFAULT_METHODOLOGY, METHODOLOGIES } from "@/lib/db/schema";
import { listQuestions } from "@/lib/services/bank";
import { listMocks, MOCK_MAX_LENGTH, MOCK_MIN_LENGTH } from "@/lib/services/mock";
import { INTERVIEWER_STYLES } from "@/lib/services/mock-style";
import { readingVoice } from "@/lib/services/settings";
import { StyleSelect } from "./style-select";
import { roundsToMock } from "@/lib/services/mock-round";
import { mockRoundAction } from "@/app/jobs/requirements-actions";
import { listTargetRoles } from "@/lib/services/targeting";

const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const LENGTHS = Array.from({ length: MOCK_MAX_LENGTH - MOCK_MIN_LENGTH + 1 }, (_, i) => MOCK_MIN_LENGTH + i);

export default async function MockPage({ searchParams }: { searchParams: Promise<{ error?: string; role?: string }> }) {
  const sp = await searchParams;
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  const hasKey = (await claudeStatus()).ready;
  const roles = listTargetRoles(db).filter((r) => r.questions > 0);
  const questionCount = listQuestions(db).length;
  const mocks = listMocks(db);
  const rounds = roundsToMock(db);
  const naturalVoice = (await readingVoice(db, appConfig().dataDir)) === "natural";

  return (
    <>
      <PageHeader title="Mock interview">
        A full interview in one sitting: an opener, the core questions, a curveball and a closing question, read aloud one
        after another. You choose how hard the interviewer pushes: follow-ups, pushback, even cutting in. Nothing is scored until the end, then you get every
        answer scored and a debrief on the whole conversation.
      </PageHeader>
      {sp.error ? <Banner tone="error">{friendlyError(sp.error)}</Banner> : null}
      {!hasKey ? (
        <Banner tone="warn">
          You can run the interview without an AI service, but there are no follow-ups and the debrief needs one.{" "}
          <Link href="/settings" className="font-bold underline">Connect one in Settings</Link>.
        </Banner>
      ) : null}

      {questionCount < 3 ? (
        <div className="mb-12 rounded-xl border border-dashed border-line-2 p-10 text-center">
          <p className="mb-4 text-sm text-muted">A mock interview needs at least three questions in your bank.</p>
          <ButtonLink title="Import a transcript to fill your question bank" href="/import" icon={<Upload />}>Import a transcript</ButtonLink>
        </div>
      ) : (
        <form action={startMockAction} className="mb-12 space-y-6 rounded-xl border border-line bg-surface p-6">
          <fieldset>
            <legend className="mb-3"><SectionLabel className="mb-0">Answer methodology</SectionLabel></legend>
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
          <div className="flex flex-wrap items-end gap-6">
            <label className="block text-sm">
              <span className="font-bold text-ink">Interview for</span>
              <select name="role" defaultValue={sp.role ?? ""} className={`mt-1.5 block ${selectClass}`}>
                <option value="">Any role (your whole bank)</option>
                {roles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.company ? `${r.title} at ${r.company}` : r.title}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-sm">
              <span className="font-bold text-ink">Questions</span>
              <select name="length" defaultValue="6" className={`mt-1.5 block ${selectClass}`}>
                {LENGTHS.map((n) => (
                  <option key={n} value={n}>{n} questions (about {n * 3} minutes)</option>
                ))}
              </select>
            </label>
          </div>
          <fieldset>
            <legend className="mb-3"><SectionLabel className="mb-0">Interviewer</SectionLabel></legend>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {INTERVIEWER_STYLES.map((s) => (
                <label
                  key={s.value}
                  className="flex cursor-pointer items-start gap-3 rounded-lg border border-line-2 p-4 text-sm has-[:checked]:border-accent has-[:checked]:bg-surface-2 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60"
                >
                  <input
                    type="radio"
                    name="style"
                    value={s.value}
                    defaultChecked={s.value === (hasKey ? "standard" : "none")}
                    disabled={!hasKey && s.value !== "none"}
                    className="mt-1 accent-[var(--accent)]"
                  />
                  <span>
                    <span className="font-bold text-ink">{s.label}</span>
                    <span className="mt-1 block text-muted">{s.hint}</span>
                  </span>
                </label>
              ))}
            </div>
            <p className="mt-3 text-xs text-muted">
              {naturalVoice ? "Questions are read by the natural voice you chose in " : "Questions are read by your browser's voice. A free natural one is in "}
              <Link href="/settings/speech#interviewer-voice" className="underline">Settings › Speech, Interviewer voice</Link>.
            </p>
          </fieldset>
          {roles.length === 0 ? (
            <p className="text-xs text-muted">
              To interview for one job, add its job description on <Link href="/jobs?tab=fit" className="underline">Jobs › Job Fit</Link> and analyze it.
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-4 border-t border-line pt-5">
            <SubmitButton title="The AI plans the interview from your settings (uses your AI service)" icon={<Presentation />} pending="Planning the interview…">Start the interview</SubmitButton>
            <p className="max-w-xl text-xs text-muted">
              Follow-ups send the question and your transcribed answer to the AI, one short call per answer. A tough
              interviewer also sends what you have said so far, once per answer, to decide whether to cut in. The debrief scores every answer (as in Practice) and makes one more call for the summary.
            </p>
          </div>
        </form>
      )}

      {rounds.length ? (
        <section className="mb-12">
          <h2 className="mb-1 flex items-center gap-2 text-lg font-bold text-ink">
            <Theater className="size-5 text-accent-text" aria-hidden />
            Rehearse one round
          </h2>
          <p className="mb-3 max-w-3xl text-sm text-muted">
            A full mock of a round still ahead: its parts in order with a clock each, its questions to expect with
            follow-ups, then your questions for them. The debrief judges it on what that round judges.
          </p>
          <SortableTable
            id="mock-rounds"
            caption="Rounds you can rehearse"
            columns={[
              { key: "round", label: "Round", tdClassName: "font-bold text-ink" },
              { key: "job", label: "Job" },
              { key: "date", label: "Date" },
              { key: "shape", label: "Parts and questions", tdClassName: "text-muted" },
              { key: "go", label: "", sortable: false },
            ]}
            rows={rounds.map((r) => ({
              key: r.stepId,
              sort: { round: r.name, job: r.job, date: r.date ?? "9999", shape: r.questions + r.parts },
              cells: {
                round: r.name,
                job: <CellLink href={jobHref(r.roleId)}>{r.job}</CellLink>,
                date: r.date ?? <span className="text-muted">Not booked</span>,
                shape: [r.parts ? `${r.parts} ${r.parts === 1 ? "part" : "parts"}` : null, r.questions ? `${r.questions} ${r.questions === 1 ? "question" : "questions"}` : null].filter(Boolean).join(", "),
                go: (
                  <form action={mockRoundAction.bind(null, r.roleId, r.stepId)} className="flex items-center justify-end gap-2">
                    <StyleSelect label={`Interviewer for ${r.name}`} hasKey={hasKey} />
                    <SubmitButton variant="secondary" icon={<Presentation />} pending="Setting up…" title={`Run a full mock of ${r.name} for ${r.job}`}>
                      Run the round
                    </SubmitButton>
                  </form>
                ),
              },
            }))}
          />
        </section>
      ) : null}

      {mocks.length ? (
        <section>
          <h2 className="mb-3 text-lg font-bold text-ink">Your mock interviews</h2>
          <SortableTable
            id="mocks"
            caption="Your mock interviews"
            columns={[
              { key: "started", label: "Started" },
              { key: "for", label: "For" },
              { key: "method", label: "Method", tdClassName: "text-muted" },
              { key: "answered", label: "Answered" },
              { key: "overall", label: "Overall" },
              { key: "status", label: "Status" },
            ]}
            rows={mocks.map((m) => ({
              key: m.id,
              sort: { started: m.startedAt.getTime(), for: m.role, method: METHODOLOGY_LABELS[m.methodology], answered: m.answered, overall: m.overall, status: m.endedAt ? 1 : 0 },
              cells: {
                started: (
                  <Link href={`/mock/${m.id}`} className="font-semibold text-ink hover:text-accent-text hover:underline">
                    {dateFmt.format(m.startedAt)}
                  </Link>
                ),
                for: (
                  <>
                    {m.role && m.roleId ? <CellLink href={jobHref(m.roleId)}>{m.role}</CellLink> : (m.role ?? <span className="text-muted">Any role</span>)}
                    {m.round ? <span className="block text-xs text-muted">Round: {m.round}</span> : null}
                  </>
                ),
                method: METHODOLOGY_LABELS[m.methodology],
                answered: m.answered,
                overall: m.overall ?? "–",
                status: m.endedAt ? <Chip>Debriefed</Chip> : <Chip tone="process">In progress</Chip>,
              },
            }))}
          />
        </section>
      ) : null}
    </>
  );
}
