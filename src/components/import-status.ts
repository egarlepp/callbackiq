/** How an imported transcript or note stands, as a label and a chip tone. Shared by Sources and the job page. */
export const IMPORT_STATUS: Record<
  string,
  { label: string; tone?: "people" | "process" | "product" | "danger" }
> = {
  pending: { label: "Not extracted", tone: "process" },
  parsed: { label: "Awaiting review", tone: "product" },
  reviewed: { label: "In the bank", tone: "people" },
  failed: { label: "Extraction failed", tone: "danger" },
};

/** "In the bank · 6 questions", or the plain status when nothing is in the bank yet. */
export function importStatusLabel(status: string, questions: number): string {
  const label = IMPORT_STATUS[status]?.label ?? status;
  return questions
    ? `${label} · ${questions} ${questions === 1 ? "question" : "questions"}`
    : label;
}

/** "Recording", "Transcript" or "Notes". */
export function importTypeLabel(kind: string, format: string): string {
  if (format === "audio") return "Recording";
  return kind === "notes" ? "Notes" : "Transcript";
}
