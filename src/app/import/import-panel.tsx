"use client";

import { AudioLines, CalendarPlus, FileText, FileUp, Lock, NotebookPen, Pencil, Sparkles } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from "react";
import { importAction, type FormState } from "../actions";
import { InterviewerRows } from "@/components/interviewer-rows";
import { JobPicker } from "@/components/job-picker";
import { SubmitButton } from "@/components/submit-button";
import { Banner, buttonClass, Field, inputClass, selectClass } from "@/components/ui";
import { ExtractOptionsFields } from "@/components/extract-options-fields";
import { DEFAULT_EXTRACT_OPTIONS } from "@/lib/ingest/extract-options";
import { activeTitleSource, fileTitle, MAX_TITLE, suggestedTitle, titleAvailable, titleText, type TitleSource } from "@/lib/ingest/import-title";
import type { ImportInterviewChoice, ImportPerson } from "@/lib/services/interview-link";
import type { JobOption } from "@/lib/services/jobs";

export type ImportMode = "transcript" | "notes" | "recording";

/** The Interview list's value for "add a new interview". */
export const NEW_INTERVIEW = "new";

const MODES: readonly { mode: ImportMode; label: string; icon: ReactNode; hint: string }[] = [
  { mode: "transcript", label: "Transcript", icon: <FileText className="size-4" aria-hidden />, hint: "Import a transcript of the conversation" },
  { mode: "notes", label: "Notes", icon: <NotebookPen className="size-4" aria-hidden />, hint: "Import your own notes from the interview" },
  { mode: "recording", label: "Recording", icon: <AudioLines className="size-4" aria-hidden />, hint: "Import an audio recording and transcribe it on this computer" },
];

const fileInputClass =
  "mt-3 text-sm file:mr-3 file:min-h-11 file:rounded-md file:border-0 file:bg-accent file:px-4 file:font-bold file:text-on-accent";
const dropClass =
  "flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed border-line-2 bg-surface px-6 py-12 text-center hover:border-accent";

/**
 * The Import page's one form. A toggle picks what is being imported
 * (transcript, notes or a recording), and the upload area follows it. The
 * details are shared: the job, then which of its interviews this is from (or
 * a new interview), whose panel fills in the interviewer rows. Transcripts and
 * notes go through a server action; a recording is posted to its own route,
 * because it is too large for an action and is transcribed while the request
 * waits.
 */
export function ImportPanel({
  jobs,
  defaultJob = "",
  defaultInterview = "",
  defaultMode = "transcript",
  interviews,
  people,
  companyOfJob,
  roles,
  transcriber,
  claudeReady = false,
}: {
  jobs: readonly JobOption[];
  defaultJob?: string;
  /** An interview of defaultJob to open on, e.g. from Home's "Import the recording". */
  defaultInterview?: string;
  defaultMode?: ImportMode;
  /** Each job's interviews, newest first, with their panels. */
  interviews: Readonly<Record<string, readonly ImportInterviewChoice[]>>;
  /** Each company's people, offered by name in the interviewer rows. */
  people: Readonly<Record<string, readonly ImportPerson[]>>;
  companyOfJob: Readonly<Record<string, { companyId: string | null; company: string | null }>>;
  /** Interviewer roles for the role boxes. */
  roles: readonly string[];
  /** The local speech model's name, or null when none is set up. */
  transcriber: string | null;
  /** A Claude API key is set, so speaker labels can be offered. */
  claudeReady?: boolean;
}) {
  const router = useRouter();
  const [state, action] = useActionState<FormState, FormData>(importAction, {});
  const [mode, setMode] = useState<ImportMode>(defaultMode);
  const [roleId, setRoleId] = useState(defaultJob);
  const [pick, setPick] = useState(defaultInterview);
  const [date, setDate] = useState(() => (interviews[defaultJob] ?? []).find((o) => o.id === defaultInterview)?.date ?? "");
  const [busy, setBusy] = useState(false);
  const [recordingError, setRecordingError] = useState<string | null>(null);
  // The Title: the user's pick of where it comes from (null until they pick), what they typed,
  // the chosen file's name and a new interview's name, so the suggestion can follow it.
  const [titlePick, setTitlePick] = useState<TitleSource | null>(null);
  const [typedTitle, setTypedTitle] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [newRoundName, setNewRoundName] = useState("");
  const titleInput = useRef<HTMLInputElement>(null);

  const options = interviews[roleId] ?? [];
  const picked = options.find((o) => o.id === pick) ?? null;
  const adding = pick === NEW_INTERVIEW;
  const job = companyOfJob[roleId] ?? null;
  const company = job?.company ?? null;
  const known = job?.companyId ? (people[job.companyId] ?? []) : [];
  const recording = mode === "recording";
  const error = recording ? recordingError : (state.error ?? null);

  const chooseJob = (id: string) => {
    setRoleId(id);
    setPick("");
    setDate("");
  };
  const chooseInterview = (id: string) => {
    setPick(id);
    const round = options.find((o) => o.id === id);
    if (round) setDate(round.date);
  };

  const submitRecording = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true);
    setRecordingError(null);
    try {
      const res = await fetch("/api/import/recording", { method: "POST", body: new FormData(e.currentTarget) });
      const body = (await res.json()) as { error?: string; docId?: string };
      if (!res.ok || !body.docId) throw new Error(body.error ?? "The import failed.");
      router.push(`/sources/${body.docId}`);
    } catch (err) {
      setRecordingError(err instanceof Error ? err.message : "The import failed.");
      setBusy(false);
    }
  };

  const titleChoices = {
    suggestion: suggestedTitle(company, picked ? picked.name : adding ? newRoundName : null),
    file: fileTitle(fileName),
    typed: typedTitle,
  };
  const titleSource = activeTitleSource(titlePick, titleChoices);
  const title = titleText(titleSource, titleChoices);
  const titleButtons: readonly { source: TitleSource; icon: ReactNode; label: string; hover: string }[] = [
    {
      source: "suggestion",
      icon: <Sparkles className="size-4" aria-hidden />,
      label: "Use the suggested title",
      hover: titleChoices.suggestion ? `Use the suggested title: ${titleChoices.suggestion}` : "Pick an interview to get a suggested title",
    },
    {
      source: "file",
      icon: <FileText className="size-4" aria-hidden />,
      label: "Use the file name",
      hover: titleChoices.file ? `Use the file name: ${titleChoices.file}` : "Choose a file to use its name",
    },
    { source: "typed", icon: <Pencil className="size-4" aria-hidden />, label: "Type your own title", hover: "Type your own title" },
  ];
  const chooseTitle = (source: TitleSource) => {
    // Typing starts from what the box shows, so a suggestion can be edited.
    if (source === "typed" && titleSource !== "typed") setTypedTitle(title);
    setTitlePick(source);
    if (source === "typed") titleInput.current?.focus();
  };
  const fileChosen = (e: ChangeEvent<HTMLInputElement>) => setFileName(e.target.files?.[0]?.name ?? null);
  const titlePlaceholder = recording ? "Fernbrook: panel interview" : "Fernbrook: Priya, round 2";

  return (
    <form
      action={recording ? undefined : action}
      onSubmit={recording ? (e) => void submitRecording(e) : undefined}
      className="grid gap-5 lg:grid-cols-[3fr_2fr]"
    >
      <div role="radiogroup" aria-label="What are you importing?" className="inline-flex w-fit rounded-full border border-line bg-surface p-1 text-sm lg:col-span-2">
        {MODES.map((m) => (
          <button
            key={m.mode}
            type="button"
            role="radio"
            aria-checked={mode === m.mode}
            title={m.hint}
            onClick={() => {
              setMode(m.mode);
              setRecordingError(null);
              setFileName(null);
            }}
            className={
              mode === m.mode
                ? "inline-flex min-h-10 items-center gap-1.5 rounded-full bg-navy-2 px-4 font-bold text-white dark:bg-accent dark:text-on-accent"
                : "inline-flex min-h-10 items-center gap-1.5 rounded-full px-4 font-semibold text-muted hover:text-ink"
            }
          >
            {m.icon}
            {m.label}
          </button>
        ))}
      </div>
      {recording ? null : <input type="hidden" name="kind" value={mode} />}
      {error ? <div className="lg:col-span-2"><Banner tone="error">{error}</Banner></div> : null}

      <div className="flex flex-col gap-5">
        {recording ? (
          transcriber ? (
            <label className={dropClass}>
              <AudioLines className="size-8 text-accent" aria-hidden />
              <span className="text-xl font-extrabold text-ink">Choose a recording</span>
              <span className="text-sm">
                .m4a, .mp3, .wav, .webm, .ogg or .flac, up to 300 MB. Encrypted on arrival, then transcribed on this computer by {transcriber}.
              </span>
              <input name="audio" type="file" required accept="audio/*,.m4a,.mp3,.wav,.webm,.ogg,.flac" onChange={fileChosen} className={fileInputClass} />
            </label>
          ) : (
            <Banner tone="info">
              Importing a recorded interview needs a local speech model, so the audio never leaves this computer.{" "}
              <Link href="/settings/speech" className="font-bold underline">Set one up under Speech</Link>.
            </Banner>
          )
        ) : (
          <>
            <label className={dropClass}>
              <FileUp className="size-8 text-accent" aria-hidden />
              <span className="text-xl font-extrabold text-ink">{mode === "notes" ? "Choose your notes" : "Choose a transcript"}</span>
              <span className="text-sm">.txt, .md, .docx or .pdf, up to 20 MB. Encrypted on arrival.</span>
              <input name="file" type="file" accept=".txt,.md,.markdown,.docx,.pdf" onChange={fileChosen} className={fileInputClass} />
            </label>
            <Field label="Or paste the text">
              <textarea name="text" rows={10} className={`${inputClass} font-mono`} />
            </Field>
          </>
        )}
      </div>

      <div className="flex flex-col gap-4 rounded-xl border border-line bg-surface p-5">
        <div className="text-sm">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="import-title" className="font-bold text-ink">
              Title
            </label>
            <div role="radiogroup" aria-label="Where the title comes from" className="inline-flex rounded-md border border-line-2 bg-field p-0.5">
              {titleButtons.map((b) => {
                const on = titleSource === b.source;
                const usable = titleAvailable(b.source, titleChoices);
                return (
                  <button
                    key={b.source}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    aria-label={b.label}
                    title={b.hover}
                    disabled={!usable}
                    onClick={() => chooseTitle(b.source)}
                    className={
                      on
                        ? "grid size-8 place-items-center rounded bg-accent text-on-accent"
                        : "grid size-8 place-items-center rounded text-muted hover:text-ink disabled:opacity-40 disabled:hover:text-muted"
                    }
                  >
                    {b.icon}
                  </button>
                );
              })}
            </div>
          </div>
          <input
            ref={titleInput}
            id="import-title"
            name="title"
            value={title}
            maxLength={MAX_TITLE}
            onChange={(e) => {
              setTypedTitle(e.target.value);
              setTitlePick("typed");
            }}
            className={`${inputClass} mt-1.5`}
            placeholder={titlePlaceholder}
          />
        </div>
        <JobPicker jobs={jobs} defaultValue={defaultJob} hint="sets the company too" onChange={chooseJob} />
        <Field label="Interview" hint={roleId ? "which of the job's interviews this is from" : "pick a job first"}>
          <select
            key={roleId}
            name="roundId"
            value={pick}
            disabled={!roleId}
            onChange={(e) => chooseInterview(e.target.value)}
            className={`${selectClass} w-full`}
          >
            <option value="">{roleId ? (options.length ? "Not one of its interviews" : "None yet: not tied to an interview") : "Pick a job first"}</option>
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
            {roleId ? <option value={NEW_INTERVIEW}>+ Add an interview…</option> : null}
          </select>
        </Field>
        {adding ? (
          <fieldset className="grid gap-3 rounded-lg border border-line bg-surface-2 p-3 sm:grid-cols-[2fr_1fr_1fr]">
            <legend className="flex items-center gap-1.5 px-1 text-sm font-bold text-ink">
              <CalendarPlus className="size-4 text-accent-text" aria-hidden />
              New interview{company ? ` at ${company}` : ""}
            </legend>
            <Field label="Name">
              <input
                name="newRoundName"
                required
                maxLength={80}
                placeholder="Panel"
                value={newRoundName}
                onChange={(e) => setNewRoundName(e.target.value)}
                className={inputClass}
              />
            </Field>
            <Field label="Date">
              <input name="newRoundDate" type="date" required className={inputClass} />
            </Field>
            <Field label="Time" hint="optional">
              <input name="newRoundTime" type="time" className={inputClass} />
            </Field>
          </fieldset>
        ) : (
          <Field label="Interview date" hint={picked ? "from the interview" : undefined}>
            <input name="interviewDate" type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputClass} />
          </Field>
        )}
        <div>
          <InterviewerRows
            key={`${roleId}:${pick}`}
            initial={picked?.people ?? []}
            roles={roles}
            people={known}
            company={company}
          />
          <p className="mt-1.5 text-xs text-muted">
            {picked || adding
              ? `Anyone listed joins this interview's panel${company ? ` and ${company}'s people` : ""}. Nobody is taken off it.`
              : "Names help extraction tell interviewer questions from your answers."}
          </p>
        </div>
        {picked || adding ? (
          <div>
            <ExtractOptionsFields picked={DEFAULT_EXTRACT_OPTIONS} available show="all" legend="When you extract questions, also" />
            <p className="mt-1 text-xs text-muted">Saved with the import. Nothing runs until you extract, and you can change these then.</p>
          </div>
        ) : null}
        <label className="flex items-start gap-2 text-sm">
          <input name="consent" type="checkbox" required className="mt-1 size-4 accent-[var(--accent)]" />
          <span>
            {recording
              ? "Everyone in this recording agreed to it being recorded."
              : "I may use this transcript: the conversation was recorded with consent, or these are my own notes."}
          </span>
        </label>
        {recording ? (
          <label className="flex items-start gap-2 text-sm">
            <input name="labelSpeakers" type="checkbox" defaultChecked className="mt-1 size-4 accent-[var(--accent)]" />
            <span>
              Label speakers after transcribing.{" "}
              <span className="text-muted">
                {claudeReady
                  ? "How loud each word is tells your voice from the other side (measured on this computer), and Claude names who is who: it gets the transcript and the panel's names. The words stay exactly as transcribed, and you can rename anyone on the transcript's page."
                  : "How loud each word is tells your voice from the other side, measured on this computer. With no Claude key the louder voice is taken to be you, which holds when you recorded the call on your own computer, and lines the recording can't settle are marked for you to check. If you have a cleaned-up transcript that already names each turn, import that instead. Add your Claude API key in Settings to have Claude name who is who; you can always name speakers yourself on the transcript's page."}
              </span>
            </span>
          </label>
        ) : null}
        <p className="text-xs text-muted">
          {recording
            ? "Transcription runs on this computer and splits the text into short paragraphs. An hour of audio can take several minutes to transcribe."
            : "Importing encrypts the text on this computer. Nothing is sent to Claude until you choose to extract questions. A transcript that already names each turn (\"Name: words\" lines, as meeting tools export them) can use those names, with no Claude key."}
        </p>
        {recording ? (
          <button
            title="Encrypt the recording and turn it into a transcript on this computer"
            type="submit"
            disabled={busy || !transcriber}
            aria-busy={busy}
            className={buttonClass("primary")}
          >
            {busy ? <span aria-hidden className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" /> : <Lock />}
            {busy ? "Encrypting and transcribing…" : "Import and transcribe"}
          </button>
        ) : (
          <SubmitButton title="Encrypt the text into your vault and add it to Sources" icon={<Lock />} pending="Encrypting…">
            Import and encrypt
          </SubmitButton>
        )}
      </div>
    </form>
  );
}
