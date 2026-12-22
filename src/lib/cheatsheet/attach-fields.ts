/*
 * What the "Attach a sheet you already have" form fills in from the round or
 * interview picked. A field the user typed in is theirs: only what the form
 * suggested itself follows the pick.
 */

/** A round or an interview a sheet can be tied to. */
export interface AttachPlace {
  name: string;
  /** The interview's date, YYYY-MM-DD; null for a round with nothing booked. */
  date: string | null;
  /** An interview's own sheet always carries the interview's date. */
  fixedDate: boolean;
}

/** What the user typed; null while a field is untouched. Blank counts as typed. */
export interface TypedFields {
  title: string | null;
  date: string | null;
}

export const MAX_SHEET_NAME = 160;
const SUFFIX = " cheat sheet";

export function suggestedSheetName(place: string): string {
  const name = place.trim();
  if (!name || /cheat sheet$/i.test(name)) return name.slice(0, MAX_SHEET_NAME);
  return name.slice(0, MAX_SHEET_NAME - SUFFIX.length).trimEnd() + SUFFIX;
}

/** The name and date the form shows for the current pick (null: the job, the company or nothing). */
export function attachFields(place: AttachPlace | null, typed: TypedFields): { title: string; date: string; dateFixed: boolean } {
  const dateFixed = Boolean(place?.fixedDate && place.date);
  return {
    title: typed.title ?? (place ? suggestedSheetName(place.name) : ""),
    date: dateFixed ? (place?.date ?? "") : (typed.date ?? place?.date ?? ""),
    dateFixed,
  };
}
