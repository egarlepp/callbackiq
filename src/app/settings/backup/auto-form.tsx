"use client";

import { Cloud, Save } from "lucide-react";
import { useActionState, useState } from "react";
import { SubmitButton } from "@/components/submit-button";
import { Banner, buttonClass, Field, inputClass, selectClass } from "@/components/ui";
import { AUTO_EVERY_DAYS, AUTO_KEEP } from "@/lib/backup/constants";
import { formatBytes } from "@/lib/format-bytes";
import { saveAutoBackupAction, type AutoBackupFormState } from "./actions";

const EVERY_LABEL: Record<(typeof AUTO_EVERY_DAYS)[number], string> = { 1: "Every day", 3: "Every 3 days", 7: "Every week" };

/** Picks the folder, how often to copy and how many copies to keep. A browser can't browse for a folder path, so it is typed. */
export function AutoBackupForm({
  current,
  suggestions,
  bytes,
}: {
  current: { folder: string; everyDays: number; keep: number } | null;
  /** Folders a cloud service syncs, found on this computer. */
  suggestions: { name: string; folder: string }[];
  /** About how big one copy is now. */
  bytes: number;
}) {
  const [state, action] = useActionState<AutoBackupFormState, FormData>(saveAutoBackupAction, {});
  const [folder, setFolder] = useState(current?.folder ?? "");
  const [everyDays, setEveryDays] = useState(String(current?.everyDays ?? AUTO_EVERY_DAYS[0]));
  const [keep, setKeep] = useState(String(current?.keep ?? AUTO_KEEP[0]));
  return (
    <form action={action} className="space-y-4">
      {state.error ? (
        <div className="[&>*]:!mb-0">
          <Banner tone="error">{state.error}</Banner>
        </div>
      ) : null}
      <Field label="Backup folder" hint="the full path; a new last folder is created for you">
        <input
          name="folder"
          required
          value={folder}
          onChange={(e) => setFolder(e.target.value)}
          placeholder="E:\CallbackIQ backups"
          autoComplete="off"
          spellCheck={false}
          className={inputClass}
        />
      </Field>
      {suggestions.length ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted">Found on this computer:</span>
          {suggestions.map((s) => (
            <button key={s.folder} type="button" title={`Use ${s.folder}`} onClick={() => setFolder(s.folder)} className={buttonClass("secondary")}>
              <Cloud aria-hidden />
              {s.name}
            </button>
          ))}
        </div>
      ) : null}
      <div className="flex flex-wrap gap-6">
        <Field label="How often">
          <select name="everyDays" value={everyDays} onChange={(e) => setEveryDays(e.target.value)} className={selectClass}>
            {AUTO_EVERY_DAYS.map((n) => (
              <option key={n} value={n}>
                {EVERY_LABEL[n]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Keep">
          <select name="keep" value={keep} onChange={(e) => setKeep(e.target.value)} className={selectClass}>
            {AUTO_KEEP.map((n) => (
              <option key={n} value={n}>
                The newest {n} copies
              </option>
            ))}
          </select>
        </Field>
      </div>
      <p className="text-muted">
        One copy is about {formatBytes(bytes)} now, so {keep} take about {formatBytes(bytes * Number(keep))}. Older automatic copies are
        removed after a new one is made and checked; nothing else in the folder is touched.
      </p>
      <SubmitButton title="Save the folder and schedule, and make a copy now" icon={<Save />} pending="Saving and backing up…">
        {current ? "Save and back up now" : "Turn on and back up now"}
      </SubmitButton>
    </form>
  );
}
