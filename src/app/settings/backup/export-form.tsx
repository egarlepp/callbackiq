"use client";

import { FileDown } from "lucide-react";
import { useState } from "react";
import { Banner, Button } from "@/components/ui";

const FORMATS = [
  { value: "markdown", label: "Markdown", hint: "a readable document, one section per question" },
  { value: "csv", label: "CSV", hint: "one row per answer, for Excel or Google Sheets" },
  { value: "json", label: "JSON", hint: "everything, structured, for other tools" },
] as const;

/** Exports questions and answers as plain text, after a confirm tick. */
export function QaExportForm({ questions, answers }: { questions: number; answers: number }) {
  const [confirmed, setConfirmed] = useState(false);
  return (
    <form method="post" action="/api/export/questions" className="space-y-5">
      <p className="text-sm">
        {questions} {questions === 1 ? "question" : "questions"} in the bank, {answers} {answers === 1 ? "answer" : "answers"} in your library.
      </p>
      <fieldset className="space-y-2 text-sm">
        <legend className="mb-1.5 font-bold text-ink">Format</legend>
        {FORMATS.map((f, i) => (
          <label key={f.value} className="flex items-center gap-2">
            <input type="radio" name="format" value={f.value} defaultChecked={i === 0} className="size-4 accent-[var(--accent)]" />
            <span className="font-semibold text-ink">{f.label}</span>
            <span className="text-muted">{f.hint}</span>
          </label>
        ))}
      </fieldset>
      <fieldset className="space-y-2 text-sm">
        <legend className="mb-1.5 font-bold text-ink">Include</legend>
        <label className="flex items-center gap-2">
          <input type="checkbox" name="includePractice" defaultChecked className="size-4 accent-[var(--accent)]" />
          Practice answers too (transcripts and scores), not only best answers from the library
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" name="answeredOnly" className="size-4 accent-[var(--accent)]" />
          Only questions that have an answer
        </label>
      </fieldset>
      <Banner tone="warn">
        This file is <strong>not encrypted</strong>. It holds your interview questions, where they were asked and your answers in
        plain text. Anyone who can open the file can read it, and copies in Downloads, cloud sync or email stay readable. Use a
        backup to move data between installs.
      </Banner>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          name="confirm"
          checked={confirmed}
          onChange={(e) => setConfirmed(e.target.checked)}
          className="size-4 accent-[var(--accent)]"
        />
        I understand this file is not encrypted.
      </label>
      <Button title="Download your questions and answers as plain, unencrypted files" type="submit" icon={<FileDown />} disabled={!confirmed}>
        Export questions and answers
      </Button>
    </form>
  );
}
