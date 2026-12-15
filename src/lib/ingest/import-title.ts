/*
 * The Import page's Title: where it comes from. The suggestion is built from
 * the company and the interview's name, the file name drops its extension,
 * and "typed" is whatever the user wrote. No database access, so the Import
 * page's client form can use it.
 */

export type TitleSource = "suggestion" | "file" | "typed";

export const TITLE_SOURCES: readonly TitleSource[] = ["suggestion", "file", "typed"];

/** Same limit as the import's title field. */
export const MAX_TITLE = 200;

const clip = (text: string) => text.trim().replace(/\s+/g, " ").slice(0, MAX_TITLE).trim();

/** "Company: Interview name", or the interview name alone; null with no interview name. */
export function suggestedTitle(company: string | null | undefined, interviewName: string | null | undefined): string | null {
  const name = clip(interviewName ?? "");
  if (!name) return null;
  const who = clip(company ?? "");
  return clip(who ? `${who}: ${name}` : name);
}

/** The chosen file's name without its folder or extension, as the import would save it; null with no file. */
export function fileTitle(fileName: string | null | undefined): string | null {
  const base = (fileName ?? "").split(/[\\/]/).pop() ?? "";
  const title = clip(base.replace(/\.[^.]+$/, ""));
  return title || null;
}

export interface TitleChoices {
  suggestion: string | null;
  file: string | null;
  typed: string;
}

/** Whether a source has anything to offer: typing is always possible. */
export function titleAvailable(source: TitleSource, choices: TitleChoices): boolean {
  if (source === "suggestion") return choices.suggestion !== null;
  if (source === "file") return choices.file !== null;
  return true;
}

/**
 * Which source is in use: the user's pick while it still has something to
 * offer, otherwise the suggestion when there is one, then the file name,
 * then typing.
 */
export function activeTitleSource(chosen: TitleSource | null, choices: TitleChoices): TitleSource {
  if (chosen && titleAvailable(chosen, choices)) return chosen;
  if (choices.suggestion !== null) return "suggestion";
  if (choices.file !== null) return "file";
  return "typed";
}

/** The text the Title box shows and the import saves. */
export function titleText(source: TitleSource, choices: TitleChoices): string {
  if (source === "suggestion") return choices.suggestion ?? "";
  if (source === "file") return choices.file ?? "";
  return choices.typed;
}
