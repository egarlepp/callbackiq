import { ArrowRightLeft, Contact, AudioLines, CheckCheck, ChevronRight, Clock, FileText, ListTree, MessageCircleQuestion, MessagesSquare, Settings2, SpellCheck, GitCompareArrows, Link2Off, Save, Sparkles, Tags, Undo2, UserCheck, UserPen, Users } from "lucide-react";
import { companyHref, interviewHref as interviewPageHref, jobHref } from "@/lib/links";
import Link from "next/link";
import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { extractAction, saveReviewAction, suggestReviewCategoriesAction } from "../../actions";
import { SubmitButton } from "@/components/submit-button";
import { Banner, CATEGORY_LABELS, Chip, inputClass, PageHeader, selectClass } from "@/components/ui";
import { aiLastRun, appConfig, claudeStatus, friendlyError, requireUnlocked } from "@/lib/app/server";
import { QUESTION_CATEGORIES } from "@/lib/db/schema";
import { DUPLICATE_THRESHOLD } from "@/lib/services/dedup";
import { prepareReview } from "@/lib/services/review";
import { CategoryPicker } from "@/components/category-picker";
import { roleCategoriesForJob } from "@/lib/services/role-library";
import { listCategories } from "@/lib/services/work-categories";
import { similarityLabel } from "@/lib/services/similar";
import { getSource } from "@/lib/services/sources";
import { ExtractOptionsFields } from "@/components/extract-options-fields";
import { optionLabel, pickedOptions } from "@/lib/ingest/extract-options";
import { canLabelFromAudio, hasNamedLines, speakerNameChoices } from "@/lib/services/speakers";
import { voiceModelStatus } from "@/lib/speech/voices";
import { partsToCheck } from "@/lib/ingest/speaker-audio";
import { clearSpeakersAction, fixWordsAction, labelSpeakersAction, manualSpeakersAction, namedLinesAction, voicesFromRecordingAction, speakersFromRecordingAction, splitSectionsAction, timesFromRecordingAction } from "./speaker-actions";
import { activeFixes } from "@/lib/services/word-fixes";
import { callLength, plannedRunOfShow, transcriptShow } from "@/lib/services/transcript-sections";
import { RunOfShowCompare } from "@/components/run-of-show-compare";
import { transcriptRecording } from "@/lib/services/transcript-times";
import { transcriptTimes } from "@/lib/ingest/transcript-times";
import { SpeakerEditor } from "./speaker-editor";
import { ImportSteps } from "@/components/import-steps";
import { importSteps } from "@/lib/ingest/import-steps";
import { CombineSelect } from "./combine-select";
import { TranscriptExport } from "./transcript-export";
import { partsFingerprint } from "@/lib/ingest/speaker-edits";
import { moveSourceAction, unlinkSourceAction } from "./manage-actions";
import { DeleteImportForm } from "@/components/delete-import-form";
import { JobInterviewPicker } from "@/components/job-interview-picker";
import { deletePreview } from "@/lib/services/source-delete";
import { importInterviewChoices } from "@/lib/services/interview-link";
import { jobOptions } from "@/lib/services/jobs";
import { detailsFromSource, findingsView, sourcePeople } from "@/lib/services/person-details";
import { PeopleCard } from "./people-card";

/** A section heading with its icon on the left, like every card title. */
function SectionTitle({ id, icon, children }: { id: string; icon: ReactNode; children: ReactNode }) {
  return (
    <h2 id={id} className="flex items-center gap-2 text-lg font-extrabold text-ink">
      <span className="text-accent-text [&_svg]:size-5" aria-hidden>
        {icon}
      </span>
      {children}
    </h2>
  );
}

/** The best match is pre-picked for merging, as before; the user can pick another or keep the question new. */
const MERGE_BY_DEFAULT = DUPLICATE_THRESHOLD;
/** What the line above the editor says about how the speakers were labeled. */
const LABELED_BY: Record<string, string | null> = {
  claude: "The AI labeled the speakers from the text. ",
  audio: "The recording labeled the speakers: your microphone is louder than the other side, so each word's loudness says who said it. ",
  "audio+claude": "The recording said who spoke (your microphone is louder than the other side) and the AI named them. ",
  manual: null,
  text: "The names come from the transcript's own lines; its names and times were taken out of the words. ",
};

/** Without a Claude key, what the recording assumes and where to look. */
const NO_KEY_AUDIO =
  "With no AI service, the louder voice is taken to be you, which holds when you recorded the call on your own computer. Use the To check filter and play those parts, or import a transcript that's already cleaned up, with each turn named. ";

function labelTitle(hasKey: boolean, fromAudio: boolean): string {
  if (fromAudio && hasKey)
    return "Labels who said what: the recording's loudness decides who spoke, and the AI names them (sends the transcript and the panel's names, uses your AI service)";
  if (fromAudio) return "Labels who said what from the recording's loudness, on this computer (nothing is sent anywhere)";
  return "The AI labels who said what (sends the transcript and the panel's names, uses your AI service)";
}

function labelAgainTitle(hasKey: boolean, fromAudio: boolean, edited: boolean): string {
  const from = edited ? "your edited text" : "the text as imported";
  if (fromAudio && hasKey)
    return `Labels the speakers again, replacing these names: the recording decides who spoke and the AI names them from ${from} (uses your AI service)`;
  if (fromAudio) return "Labels the speakers again from the recording's loudness, replacing these names (on this computer)";
  return `The AI labels the speakers again from ${from}, replacing these names (uses your AI service)`;
}

export default async function SourcePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; saved?: string; moved?: string; unlinked?: string; section?: string; part?: string; learned?: string; fixed?: string; suggested?: string; kept?: string }>;
}) {
  const { id } = await params;
  const { error, saved, moved, unlinked, section, part, learned, fixed, suggested, kept } = await searchParams;
  const ctx = await requireUnlocked();
  const row = getSource(ctx.database.db, id);
  if (!row) notFound();
  const { doc } = row;
  const review = doc.status === "parsed" ? prepareReview(ctx.database.db, id) : null;
  const categoryOptions = review ? listCategories(ctx.database.db).map(({ id: cid, name, hex }) => ({ id: cid, name, hex })) : [];
  // The job's role lists its categories first in each picker.
  const roleCategories = review ? roleCategoriesForJob(ctx.database.db, doc.roleId) : null;
  const hasKey = (await claudeStatus()).ready;
  const hasInterview = Boolean(doc.roundId);
  const picks = pickedOptions(doc.extractPlan);
  const interviewHref = doc.roleId && doc.roundId ? `/jobs/${doc.roleId}#round-${doc.roundId}` : null;
  const results = doc.extractPlan?.results ?? [];
  const isTranscript = doc.kind === "transcript" && Boolean(doc.parsedText?.trim());
  const speakerNames = isTranscript ? speakerNameChoices(ctx.database.db, id) : [];
  const planned = isTranscript && doc.roundId ? plannedRunOfShow(ctx.database.db, doc.roundId).planned : null;
  const call = isTranscript ? callLength(ctx.database.db, doc.roundId) : null;
  const show = isTranscript ? transcriptShow(doc, planned, call) : null;
  const hasRecording = isTranscript && transcriptRecording(ctx.database.db, id) !== null;
  /** The recording's loudness can tell the speakers apart, without Claude. */
  const fromAudio = isTranscript && canLabelFromAudio(ctx.database.db, id);
  /** The imported text already names who said each turn. */
  const namedLines = isTranscript && !doc.speakers && hasNamedLines(ctx.database.db, id);
  /** A recording imported before loudness was measured, with times to measure it by. */
  const canMeasure = hasRecording && Boolean(doc.wordTimes?.length) && !doc.speakerAudio;
  const audioTooClose = Boolean(doc.speakerAudio && !doc.speakerAudio.fit.separable);
  const toCheck = doc.speakers ? partsToCheck(doc.speakers) : 0;
  const keptHere = detailsFromSource(ctx.database.db, id);
  const hasFixes = isTranscript && activeFixes(ctx.database.db, doc.companyId).length > 0;
  const importFixes = doc.fixesApplied ?? [];
  const measureButton = canMeasure ? (
    <form action={speakersFromRecordingAction.bind(null, id)}>
      <SubmitButton lastRun={aiLastRun(`label-speakers:${id}`)}
        variant="secondary"
        title={`Measure how loud each word is in the stored recording, on this computer, to tell your voice from the other side, then label the speakers${hasKey ? " (the AI names them, using your AI service)" : ""}`}
        icon={<AudioLines />}
        pending="Starting…"
      >
        Tell speakers apart from the recording
      </SubmitButton>
    </form>
  ) : null;
  /** Voice separation can run: a recording with word times, and the models downloaded. */
  const voiceModels = hasRecording && doc.wordTimes?.length ? await voiceModelStatus(appConfig().dataDir) : null;
  const voicesDone = Boolean(doc.speakerAudio?.voices);
  const voicesButton =
    voiceModels?.installed && voiceModels.engine ? (
      <form action={voicesFromRecordingAction.bind(null, id)}>
        <SubmitButton lastRun={aiLastRun(`label-speakers:${id}`)}
          variant="secondary"
          title={`${voicesDone ? "Separate the voices again" : "Tell the two voices apart by how they sound"}, on this computer (about ten minutes for an hour of audio; nothing is sent anywhere), then label the speakers again with voice and loudness together${hasKey ? " (the AI names them, using your AI service)" : ""}`}
          icon={<AudioLines />}
          pending="Starting…"
        >
          {voicesDone ? "Separate voices again" : "Tell voices apart"}
        </SubmitButton>
      </form>
    ) : null;
  const voiceNote = voicesDone
    ? doc.speakerAudio?.voiceFit?.usable
      ? "Voice separation was used too: each word's voice counts beside its loudness, and parts where the two disagree are marked to check. "
      : "Voice separation ran, but its two voices weren't clear enough to use. "
    : null;
  const preview = deletePreview(ctx.database.db, id);
  const jobs = jobOptions(ctx.database.db);
  const interviewChoices = importInterviewChoices(ctx.database.db).interviews;
  const moveRounds = Object.fromEntries(
    Object.entries(interviewChoices).map(([roleId, list]) => [roleId, list.map((o) => ({ id: o.id, label: o.label }))]),
  );
  const roundName = doc.roundId && doc.roleId ? (interviewChoices[doc.roleId] ?? []).find((o) => o.id === doc.roundId)?.label : null;

  return (
    <>
      <PageHeader
        title={doc.title}
        crumbs={[
          { label: "Imports", href: "/import" },
          { label: "Imported", href: "/sources" },
        ]}
        meta={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-semibold">{doc.format === "audio" ? "Recording" : doc.kind === "notes" ? "Notes" : "Transcript"}</span>
            {[doc.interviewDate, doc.interviewerHints.join(", ")].filter(Boolean).map((part) => (
              <span key={part}>· {part}</span>
            ))}
            <span aria-hidden>·</span>
            {doc.roleId && row.role ? (
              <span className="inline-flex flex-wrap items-center gap-1.5">
                Filed under
                {row.company && doc.companyId ? (
                  <Link href={companyHref(doc.companyId)} title={`Open ${row.company}`} className="font-semibold text-accent-text hover:underline">
                    {row.company}
                  </Link>
                ) : row.company ? (
                  <span className="font-semibold text-ink">{row.company}</span>
                ) : null}
                {row.company ? <ChevronRight className="size-3.5" aria-hidden /> : null}
                <Link href={jobHref(doc.roleId)} title={`Open the job: ${row.role}`} className="font-semibold text-accent-text hover:underline">
                  {row.role}
                </Link>
                {doc.roundId ? (
                  <>
                    <ChevronRight className="size-3.5" aria-hidden />
                    <Link href={`${interviewPageHref(doc.roleId, doc.roundId)}?tab=after`} title="Open the interview page this import belongs to" className="font-semibold text-accent-text hover:underline">
                      {roundName ?? "The interview"}
                    </Link>
                  </>
                ) : (
                  <span>(the job as a whole)</span>
                )}
              </span>
            ) : (
              <Link href="#manage" title="Link this import to a job and interview" className="font-semibold text-accent-text hover:underline">
                Not filed under a job yet
              </Link>
            )}
          </span>
        }
      />
      <ImportSteps
        steps={importSteps(
          {
            isTranscript,
            hasInterview,
            hasRecording,
            speakersLabeled: Boolean(doc.speakers),
            exactTimes: Boolean(doc.speakers && transcriptTimes(doc.speakers.parts).exact),
            sectionsSplit: Boolean(show?.sections && !show.outdated),
            status: doc.status,
            lessonsChecked: Boolean(doc.lessonCheck),
            peopleKept: keptHere.length > 0,
          },
          { interview: doc.roleId && doc.roundId ? interviewPageHref(doc.roleId, doc.roundId) : null },
        )}
      />
      {error ? <Banner tone="error">{friendlyError(error)}</Banner> : null}
      {learned && Number(learned) > 0 ? (
        <Banner tone="ok">
          Saved. {Number(learned) === 1 ? "1 new word fix is" : `${Number(learned)} new word fixes are`} on your list (Settings, Word fixes). A fix for this
          company goes into its next recordings; a fix for every company waits until you make it in a second transcript, or you approve it there.
        </Banner>
      ) : null}
      {fixed !== undefined ? (
        <Banner tone="ok">
          {Number(fixed) > 0 ? `Fixed ${Number(fixed)} ${Number(fixed) === 1 ? "word" : "words"} from your word-fix list. Undo speaker labels puts the words back.` : "None of your word fixes matched this transcript."}
        </Banner>
      ) : null}
      {moved ? <Banner tone="ok">Moved. Questions from this import moved with it; the old interview&apos;s debrief and notes stay where they were.</Banner> : null}
      {unlinked ? <Banner tone="ok">Unlinked. It stays here in Imports, and its questions stay in your bank.</Banner> : null}
      {saved ? (
        <Banner tone="ok">
          Saved to the <Link href="/questions" className="font-bold underline">question bank</Link>. The AI can score your answers on{" "}
          <Link href="/grading/review" className="font-bold underline">Review scores</Link>.
          {doc.roundId && doc.roleId ? (
            <>
              {" "}
              <Link href={`/jobs/${doc.roleId}#round-${doc.roundId}`} className="font-bold underline">
                Back to the interview
              </Link>{" "}
              {picks.some((o) => o === "prepQuestions" || o === "bestAnswers")
                ? "to see what you ticked there as it's written."
                : "to draft best answers and prep questions."}
            </>
          ) : null}
        </Banner>
      ) : null}

      {isTranscript ? (
        <section id="speakers" className="mt-10 scroll-mt-24" aria-labelledby="speakers-title">
          <SectionTitle id="speakers-title" icon={<MessagesSquare />}>
            Who said what
          </SectionTitle>
          {doc.speakers ? (
            <>
              <p className="mt-1 mb-4 text-sm text-muted">
                {LABELED_BY[doc.speakers.labeledBy]}
                {doc.speakers.labeledBy === "audio" || doc.speakers.labeledBy === "audio+claude" ? voiceNote : null}
                {doc.speakers.labeledBy === "audio" ? NO_KEY_AUDIO : null}
                {voiceModels && !voiceModels.installed ? (
                  <>
                    To catch quiet replies by voice, download the voice models in{" "}
                    <Link href="/settings/speech#voices" className="underline">Settings, Speech</Link>.{" "}
                  </>
                ) : null}
                {toCheck ? `${toCheck} ${toCheck === 1 ? "part is" : "parts are"} marked to check: the recording couldn't tell who said ${toCheck === 1 ? "it" : "them"}, its voice and loudness disagreed, or it and the AI disagreed. ` : null}
                {audioTooClose ? "The recording's two sides are too close in loudness to tell apart, so the audio wasn't used. " : null}
                {importFixes.length ? `Your word fixes corrected ${importFixes.reduce((n, f) => n + f.count, 0)} words (${importFixes.slice(0, 3).map((f) => `${f.heard} → ${f.replacement}`).join(", ")}${importFixes.length > 3 ? ", …" : ""}). ` : null}
                Click a name to change it, for that part only or for everything that person said. Click the words to fix what the transcription got wrong, or find and replace a word throughout. Click a name pill to show only that person&apos;s parts.
                {doc.speakers.labeledBy === "text"
                  ? " Undo speaker labels puts back the text as imported, names and all."
                  : doc.speakers.textEdited
                    ? " You have edited the words; Undo speaker labels puts back the text as imported."
                    : " The words are exactly as imported."}
              </p>
              <SpeakerEditor
                key={`${partsFingerprint(doc.speakers.parts)}${doc.speakers.speakers.map((s) => s.name).join(",")}${transcriptTimes(doc.speakers.parts).exact ? ":timed" : ""}`}
                docId={id}
                speakers={doc.speakers.speakers}
                parts={doc.speakers.parts}
                names={speakerNames}
                title={doc.title}
                importedText={doc.originalText ?? doc.parsedText ?? ""}
                sections={show?.sections && !show.outdated ? show.sections : undefined}
                slotEndMs={call ? call.minutes * 60_000 : null}
                clipUrl={hasRecording && transcriptTimes(doc.speakers.parts).exact ? `/api/sources/${id}/clip` : null}
                people={sourcePeople(ctx.database.db, id).map((p) => ({ id: p.id, name: p.name }))}
                initialSection={section !== undefined && /^\d+$/.test(section) ? Number(section) : undefined}
                initialPart={part !== undefined && /^\d+$/.test(part) ? Number(part) : undefined}
                timesAction={
                  hasRecording && !transcriptTimes(doc.speakers.parts).exact ? (
                    <form action={timesFromRecordingAction.bind(null, id)}>
                      <SubmitButton lastRun={aiLastRun(`transcript-times:${id}`)} variant="secondary" title="Read the stored recording again on this computer to learn when each part was said (nothing is sent anywhere; takes about as long as the import did)" icon={<Clock />} pending="Starting…">
                        Get times from the recording
                      </SubmitButton>
                    </form>
                  ) : null
                }
                actions={
                  <>
                    {hasKey || fromAudio ? (
                      <form action={labelSpeakersAction.bind(null, id)}>
                        <SubmitButton lastRun={aiLastRun(`label-speakers:${id}`)} variant="secondary" title={labelAgainTitle(hasKey, fromAudio, doc.speakers.textEdited === true)} icon={<Sparkles />} pending="Starting…">
                          {hasKey ? "Label again with AI" : "Label again from the recording"}
                        </SubmitButton>
                      </form>
                    ) : null}
                    {measureButton}
                    {voicesButton}
                    {hasFixes ? (
                      <form action={fixWordsAction.bind(null, id)}>
                        <SubmitButton variant="secondary" title="Put the words on your word-fix list (Settings, Word fixes) into this transcript. Undo speaker labels puts the words back" icon={<SpellCheck />} pending="Fixing…">
                          Fix words from your list
                        </SubmitButton>
                      </form>
                    ) : null}
                    <form action={clearSpeakersAction.bind(null, id)}>
                      <SubmitButton variant="ghost" title={doc.speakers.textEdited ? "Take the speaker names and your text fixes off, and put back the text as it was imported" : "Take the speaker names off and put back the text as it was imported"} icon={<Undo2 />} pending="Undoing…">
                        Undo speaker labels
                      </SubmitButton>
                    </form>
                  </>
                }
              />
            </>
          ) : (
            <>
              <p className="mt-1 mb-4 text-sm text-muted">
                This transcript has no speaker names yet.{" "}
                {namedLines
                  ? "Its lines already say who said what, so you can use those names as they are. "
                  : null}
                {fromAudio
                  ? "The recording can tell your voice from the other side by how loud each word is; the AI can also name who is who from the text and the interview's panel."
                  : "The AI can work out who said what from the text and the interview's panel."}{" "}
                Or you can name each part yourself.
                Either way the words stay exactly as imported{doc.status === "pending" ? ", and extraction tells questions from answers more easily" : ""}.
                {audioTooClose ? " The recording's two sides are too close in loudness to tell apart, so only the text can be used." : ""}
                {!hasKey && fromAudio && !namedLines
                  ? " With no AI service, the louder voice is taken to be you (true when you recorded the call on your own computer), the other side is one person, and lines the recording can't settle are marked to check."
                  : ""}
                {!hasKey && !fromAudio && !namedLines
                  ? " With no AI service, import a transcript that's already cleaned up, with each turn named (\"Name: words\" lines, as meeting tools export them), or name each part yourself."
                  : ""}
              </p>
              <div className="flex flex-wrap gap-3">
                {namedLines ? (
                  <form action={namedLinesAction.bind(null, id)}>
                    <SubmitButton title="Use the speaker names already on the transcript's lines, on this computer (nothing is sent anywhere). Undo speaker labels puts the text back as imported" icon={<UserCheck />} pending="Reading names…">
                      Use the names in the transcript
                    </SubmitButton>
                  </form>
                ) : null}
                <form action={labelSpeakersAction.bind(null, id)}>
                  <SubmitButton lastRun={aiLastRun(`label-speakers:${id}`)} variant={namedLines ? "secondary" : undefined} title={labelTitle(hasKey, fromAudio)} disabled={!hasKey && !fromAudio} icon={<Users />} pending="Starting…">
                    {fromAudio ? "Label speakers" : "Label speakers with AI"}
                  </SubmitButton>
                </form>
                {measureButton}
                {voicesButton}
                <form action={manualSpeakersAction.bind(null, id)}>
                  <SubmitButton variant="secondary" title="Split the transcript into short parts so you can name each speaker yourself" icon={<UserPen />} pending="Opening…">
                    Name speakers yourself
                  </SubmitButton>
                </form>
              </div>
              <div className="mt-6">
                <TranscriptExport
                  title={doc.title}
                  versions={[{ label: "As imported", suffix: "original", text: doc.parsedText ?? "" }]}
                />
              </div>
              <details className="mt-4 text-sm">
                <summary className="inline-flex cursor-pointer items-center gap-1.5 font-semibold text-accent-text">
                  <FileText className="size-4" aria-hidden />
                  Source text
                </summary>
                <pre className="mt-3 max-h-96 overflow-auto rounded-xl border border-line bg-surface p-4 text-xs whitespace-pre-wrap">{doc.parsedText}</pre>
              </details>
            </>
          )}
        </section>
      ) : (
        <details className="mt-10 text-sm">
          <summary className="inline-flex cursor-pointer items-center gap-1.5 font-semibold text-accent-text">
                  <FileText className="size-4" aria-hidden />
                  Source text
                </summary>
          <pre className="mt-3 max-h-96 overflow-auto rounded-xl border border-line bg-surface p-4 text-xs whitespace-pre-wrap">{doc.parsedText}</pre>
        </details>
      )}

      {isTranscript && doc.speakers && show ? (
        <section id="sections" className="mt-10 scroll-mt-24" aria-labelledby="sections-title">
          <SectionTitle id="sections-title" icon={<ListTree />}>
            How the call went
          </SectionTitle>
          <p className="mt-1 mb-4 text-sm text-muted">
            {doc.roundId
              ? "The AI splits the call into the sections it actually had and sets them beside the run of show you planned for this interview, so you can see what ran long, what was skipped and what came up that you didn't plan for."
              : "The AI splits the call into the sections it actually had. File this transcript under an interview to compare them with that interview's run of show."}{" "}
            Each section becomes a filter in Who said what.
          </p>
          <RunOfShowCompare show={show} />
          <form action={splitSectionsAction.bind(null, id, undefined)} className="mt-3">
            <SubmitButton lastRun={aiLastRun(`transcript-sections:${id}`)}
              variant={show.sections ? "ghost" : "primary"}
              disabled={!hasKey}
              title={hasKey ? "The AI splits the call into its sections and compares them with your plan (sends the labeled transcript, the speakers' names and the plan; uses your AI service)" : "Connect an AI service in Settings first"}
              icon={<ListTree />}
              pending="Starting…"
            >
              {show.sections ? "Split again with AI" : "Split into sections with AI"}
            </SubmitButton>
          </form>
        </section>
      ) : null}

      <section id="questions" className="mt-10 scroll-mt-24" aria-labelledby="questions-title">
        <SectionTitle id="questions-title" icon={<MessageCircleQuestion />}>
          Questions from this {doc.kind === "notes" ? "import" : "call"}
        </SectionTitle>
      {doc.status === "pending" || doc.status === "failed" ? (
        <form action={extractAction.bind(null, id)} className="mb-8 space-y-4 rounded-xl border border-line bg-surface p-5">
          <p className="text-sm">
            Extraction sends this text to the AI to find each question you were asked and your answer to it. A
            long interview takes a few minutes.
          </p>
          <ExtractOptionsFields picked={picks} available={hasInterview} showCore />
          <SubmitButton lastRun={aiLastRun(`extract-questions:${id}`)} title="The AI model picked for Question extraction pulls the interview questions out of this source" disabled={!hasKey} icon={<Sparkles />} pending="Extracting… this can take a few minutes">
            {doc.status === "failed" ? "Try extraction again" : "Extract questions"}
          </SubmitButton>
          {!hasKey ? (
            <p className="text-sm font-semibold text-product">
              Connect an AI service in <Link href="/settings" className="underline">Settings</Link> first.
            </p>
          ) : null}
        </form>
      ) : null}

      {review ? (
        <form id="review" action={saveReviewAction.bind(null, id, review.length)} className="scroll-mt-24 space-y-4">
          <p className="text-sm">
            <span className="font-bold text-ink">{review.length} questions found.</span> Untick anything you were not really asked and fix the wording. Categories say what part of the job each question tests; the AI ticks the ones it thinks fit (marked with a spark) and may suggest a new one, which joins your list only if you add it. Where a
            question is like one already in your bank, choose to merge it into that one or keep it as a new question. Where they asked
            for more on your answer, combine the follow-up with the question it followed, so the question and your whole answer are saved
            and graded as one.
          </p>
          {suggested !== undefined ? (
            <Banner tone="ok">
              {Number(suggested) > 0
                ? `The AI suggested categories for ${suggested} ${suggested === "1" ? "question" : "questions"}, marked with a spark and added to what you had picked. Your edits and ticks are kept.`
                : "The AI found no category on your list that fits these questions. Your edits and ticks are kept."}
            </Banner>
          ) : null}
          {categoryOptions.length ? (
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <SubmitButton lastRun={aiLastRun(`suggest-categories:${id}`)}
                variant="secondary"
                formAction={suggestReviewCategoriesAction.bind(null, id, review.length)}
                disabled={!hasKey}
                title="Send these questions, the start of your answers and your category list to the AI model picked for Suggest question categories; it ticks the categories that fit. Your edits and ticks stay as they are"
                icon={<Tags />}
                pending="Suggesting categories…"
              >
                Suggest categories
              </SubmitButton>
              <span className="text-muted">Ticks the categories from your list that fit each question, added to anything you picked.</span>
            </div>
          ) : null}
          <ol className="space-y-4">
            {review.map(({ index, extracted, duplicate, similar, suggestedCategories, proposedCategories }) => (
              // Keyed by the suggestions too, so the pickers show new ones after Suggest categories reloads the page.
              <li key={`${index}:${(extracted.chosen ?? []).join(",")}:${(extracted.categories ?? []).join(",")}`} className="rounded-xl border border-line bg-surface p-5">
                <div className="flex flex-wrap items-center gap-3">
                  <label className="flex items-center gap-2 text-sm font-bold text-ink">
                    <input type="checkbox" name={`q${index}_include`} defaultChecked={!extracted.excluded} className="size-4 accent-[var(--accent)]" />
                    Keep #{index + 1}
                  </label>
                  {extracted.followUpOf !== null ? <Chip>Follow-up to #{extracted.followUpOf + 1}</Chip> : null}
                  <CombineSelect
                    index={index}
                    followUpOf={extracted.followUpOf}
                    initial={extracted.combineWith ?? null}
                    choices={review.slice(0, index).map((r) => ({ index: r.index, text: r.extracted.question }))}
                  />
                  <select name={`q${index}_category`} defaultValue={extracted.category} className={selectClass} aria-label="Type" title="Type: how the question is asked and scored">
                    {QUESTION_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {CATEGORY_LABELS[c]}
                      </option>
                    ))}
                  </select>
                  <input name={`q${index}_askedBy`} defaultValue={extracted.askedBy ?? ""} placeholder="Asked by" aria-label="Asked by" className={`${inputClass} !w-48`} />
                </div>
                <textarea name={`q${index}_text`} defaultValue={extracted.question} rows={2} className={`${inputClass} mt-3`} aria-label="Question" />
                <div className="mt-2">
                  <CategoryPicker
                    name={`q${index}_categories`}
                    options={categoryOptions}
                    selected={extracted.chosen ?? suggestedCategories.map((c) => c.id)}
                    suggested={suggestedCategories.map((c) => c.id)}
                    proposed={proposedCategories.filter((n) => !(extracted.chosen ?? []).some((c) => c.toLowerCase() === `new:${n.toLowerCase()}`))}
                    preferred={roleCategories?.ids}
                    preferredLabel={roleCategories ? `For ${roleCategories.roleName}` : undefined}
                  />
                </div>
                <details className="mt-2 text-sm">
                  <summary className="cursor-pointer font-semibold text-accent-text">
                    As said, and your answer{extracted.answer ? "" : " (none found)"}
                  </summary>
                  <blockquote className="mt-2 border-l-2 border-accent pl-3 italic">{extracted.verbatim}</blockquote>
                  {extracted.answer ? <p className="mt-2 whitespace-pre-wrap">{extracted.answer}</p> : null}
                </details>
                {similar.length ? (
                  <div className="mt-3 rounded-lg border border-product/50 bg-product/5 p-3 text-sm">
                    <p className="flex items-center gap-2 font-semibold text-ink">
                      <GitCompareArrows className="size-4 shrink-0" aria-hidden />
                      Similar to {similar.length === 1 ? "a question" : `${similar.length} questions`} already in your bank
                    </p>
                    <select
                      name={`q${index}_mergeId`}
                      defaultValue={extracted.mergeInto ?? ((duplicate?.score ?? 0) >= MERGE_BY_DEFAULT ? duplicate?.id : "")}
                      className={`${selectClass} mt-2 w-full`}
                      aria-label="Merge into an existing question"
                    >
                      {similar.map((q) => (
                        <option key={q.id} value={q.id}>
                          Merge into “{q.text.slice(0, 100)}” ({similarityLabel(q.score)})
                        </option>
                      ))}
                      <option value="">Keep as a new question</option>
                    </select>
                  </div>
                ) : null}
              </li>
            ))}
          </ol>
          {hasInterview ? (
            <div className="rounded-xl border border-line bg-surface p-5">
              <ExtractOptionsFields picked={picks} available show="review" legend="When you save, also" />
            </div>
          ) : null}
          <SubmitButton title="Save the ticked questions to your question bank" icon={<Save />} pending="Saving…">Save to question bank</SubmitButton>
        </form>
      ) : null}

      {doc.status === "reviewed" && !saved ? (
        <p className="text-sm">
          Reviewed. See it in the <Link href="/questions" className="underline">question bank</Link>.
        </p>
      ) : null}

      {results.length ? (
        <section className="mt-6 rounded-xl border border-line bg-surface p-5 text-sm" aria-label="Also done with this transcript">
          <h3 className="flex items-center gap-2 font-bold text-ink">
            <CheckCheck className="size-4 text-accent-text" aria-hidden />
            Also done with this transcript
          </h3>
          <ul className="mt-2 space-y-1">
            {results.map((r) => (
              <li key={r.option}>
                <span className={r.ok ? "font-semibold text-ink" : "font-semibold text-product"}>
                  {optionLabel(r.option)}: {r.ok ? "done" : "didn't finish"}.
                </span>{" "}
                {r.code ? friendlyError(r.code) : r.detail}
              </li>
            ))}
          </ul>
          {interviewHref ? (
            <Link href={interviewHref} title="Open the interview these were made for" className="mt-2 inline-block font-semibold text-accent-text underline">
              See them on the interview
            </Link>
          ) : null}
        </section>
      ) : null}

      </section>

      {doc.parsedText?.trim() && (doc.kind === "transcript" || doc.kind === "notes") ? (
        <PeopleCard
          docId={id}
          title={
            <SectionTitle id="people-title" icon={<Contact />}>
              About the people
            </SectionTitle>
          }
          findings={findingsView(ctx.database.db, id)}
          kept={keptHere}
          hasKey={hasKey}
          hasCompany={Boolean(doc.companyId)}
          justKept={kept !== undefined && /^\d+$/.test(kept) ? Number(kept) : null}
        />
      ) : null}

      <section id="manage" className="mt-10 scroll-mt-24 rounded-xl border border-line bg-surface p-5 text-sm" aria-labelledby="manage-title">
        <SectionTitle id="manage-title" icon={<Settings2 />}>
          Manage this import
        </SectionTitle>
        <p className="mt-1 text-muted">
          {doc.roleId && row.role
            ? `Linked to ${[row.company, row.role].filter(Boolean).join(" · ")}${roundName ? `, ${roundName}` : ", not to one of its interviews"}.`
            : "Not linked to a job."}
        </p>
        <form action={moveSourceAction.bind(null, id)} className="mt-4 grid items-end gap-3 md:grid-cols-[1fr_1fr_auto]">
          <JobInterviewPicker
            jobs={jobs}
            rounds={moveRounds}
            jobLabel={doc.roleId ? "Move to a job" : "Link to a job"}
            emptyLabel="Pick a job"
            noInterviewLabel="The job as a whole"
            pickLabel="And interview"
          />
          <SubmitButton variant="secondary" title="Tie this import, and the questions from it, to the job and interview picked" icon={<ArrowRightLeft />} pending="Moving…">
            {doc.roleId ? "Move" : "Link"}
          </SubmitButton>
        </form>
        <div className="mt-4 flex flex-wrap gap-3">
          {doc.roleId ? (
            <form action={unlinkSourceAction.bind(null, id)}>
              <SubmitButton variant="ghost" title="Take this import off its job and interview; it stays in Imports and its questions stay in your bank" icon={<Link2Off />} pending="Unlinking…">
                Unlink from the job
              </SubmitButton>
            </form>
          ) : null}
        </div>
        <details className="mt-4 rounded-lg border border-line-2 p-4">
          <summary className="cursor-pointer font-semibold text-danger">Delete this import…</summary>
          <DeleteImportForm docId={id} preview={preview} recording={doc.format === "audio"} />
        </details>
      </section>
    </>
  );
}

