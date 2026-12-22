/*
 * Which item of a job's Artifacts tab a link opens. Items are named by a key
 * ("file-<id>", "link-<id>", "cv", "jd"); the forms that add something have
 * keys of their own. Used by the server for the first render and by the
 * browser when a link leads back into the page.
 */

export const ADD_FILE = "add-file";
export const ADD_LINK = "add-link";
export const ATTACH_SHEET = "attach-sheet";
export const CV_ITEM = "cv";
export const JD_ITEM = "jd";

export interface ArtifactParams {
  item?: string | null;
  attach?: string | null;
  docs?: string | null;
  organized?: string | null;
}

/** The item the query asks for, or null when it names none. */
export function itemFromParams(p: ArtifactParams): string | null {
  if (p.attach === "1") return ATTACH_SHEET;
  if (p.item) return p.item;
  if (p.docs) return CV_ITEM;
  if (p.organized) return JD_ITEM;
  return null;
}

/** The first item with something to read, else the first item. */
export function defaultItem(rows: readonly { key: string; missing?: boolean }[]): string | null {
  return (rows.find((r) => !r.missing) ?? rows[0])?.key ?? null;
}
