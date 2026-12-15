"use client";

import { AudioLines, Lock } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { JobPicker } from "@/components/job-picker";
import { Banner, buttonClass, Field, inputClass } from "@/components/ui";
import type { JobOption } from "@/lib/services/jobs";

/**
 * Uploads a whole recorded interview. It is encrypted, then transcribed on
 * this computer, which can take a while for a long recording, so the form
 * shows progress and only moves on once the transcript is saved.
 */
export function RecordingForm({
  transcriber,
  jobs,
  defaultJob,
}: {
  transcriber: string | null;
  jobs: readonly JobOption[];
  defaultJob?: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/import/recording", { method: "POST", body: new FormData(e.currentTarget) });
      const body = (await res.json()) as { error?: string; docId?: string };
      if (!res.ok || !body.docId) throw new Error(body.error ?? "The import failed.");
      router.push(`/sources/${body.docId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The import failed.");
      setBusy(false);
    }
  };

  if (!transcriber) {
    return (
      <Banner tone="info">
        Importing a recorded interview needs a local speech model, so the audio never leaves this computer.{" "}
        <Link href="/settings/speech" className="font-bold underline">Set one up under Speech</Link>.
      </Banner>
    );
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="grid gap-5 lg:grid-cols-[3fr_2fr]">
      {error ? <div className="lg:col-span-2"><Banner tone="error">{error}</Banner></div> : null}
      <label className="flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed border-line-2 bg-surface px-6 py-12 text-center hover:border-accent">
        <AudioLines className="size-8 text-accent" aria-hidden />
        <span className="text-xl font-extrabold text-ink">Choose a recording</span>
        <span className="text-sm">
          .m4a, .mp3, .wav, .webm, .ogg or .flac, up to 300 MB. Encrypted on arrival, then transcribed on this computer by{" "}
          {transcriber}.
        </span>
        <input
          name="audio"
          type="file"
          required
          accept="audio/*,.m4a,.mp3,.wav,.webm,.ogg,.flac"
          className="mt-3 text-sm file:mr-3 file:min-h-11 file:rounded-md file:border-0 file:bg-accent file:px-4 file:font-bold file:text-on-accent"
        />
      </label>
      <div className="flex flex-col gap-4 rounded-xl border border-line bg-surface p-5">
        <Field label="Title" hint="defaults to the file name">
          <input name="title" className={inputClass} placeholder="Fernbrook: panel interview" />
        </Field>
        <JobPicker jobs={jobs} defaultValue={defaultJob} hint="sets the company too" />
        <Field label="Interview date">
          <input name="interviewDate" type="date" className={inputClass} />
        </Field>
        <Field label="Interviewers" hint="comma separated">
          <input name="interviewers" className={inputClass} />
        </Field>
        <label className="flex items-start gap-2 text-sm">
          <input name="consent" type="checkbox" required className="mt-1 size-4 accent-[var(--accent)]" />
          <span>Everyone in this recording agreed to it being recorded.</span>
        </label>
        <p className="text-xs text-muted">
          The transcript has no speaker labels. When you extract questions, Claude works out who said what, and you check
          every question on the review screen. An hour of audio can take several minutes to transcribe.
        </p>
        <button title="Encrypt the recording and turn it into a transcript on this computer" type="submit" disabled={busy} aria-busy={busy} className={buttonClass("primary")}>
          {busy ? <span aria-hidden className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" /> : <Lock />}
          {busy ? "Encrypting and transcribing…" : "Import and transcribe"}
        </button>
      </div>
    </form>
  );
}
