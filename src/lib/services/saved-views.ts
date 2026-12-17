import { eq } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase } from "../db/client";
import { appSettings } from "../db/schema";
import { savedViewQuery } from "../questions/bank-view";

/**
 * Saved views of the Question bank: a name and the list's query (filters,
 * sort, grouping, rows per page). Kept as one JSON list in app_settings, so
 * they live in the encrypted vault like everything else and need no table.
 */
const KEY = "question-bank-views";
export const MAX_SAVED_VIEWS = 30;
export const MAX_VIEW_NAME = 60;

export interface SavedView {
  id: string;
  name: string;
  /** URL query without the "?", from savedViewQuery. */
  query: string;
}

const viewSchema = z.object({ id: z.string().min(1), name: z.string().min(1).max(MAX_VIEW_NAME), query: z.string() });

export function listSavedViews(db: AppDatabase): SavedView[] {
  const raw = db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, KEY)).get()?.value;
  if (!raw) return [];
  try {
    const parsed = z.array(viewSchema).safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

function write(db: AppDatabase, views: readonly SavedView[]): void {
  const value = JSON.stringify(views);
  db.insert(appSettings)
    .values({ key: KEY, value })
    .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: new Date() } })
    .run();
}

/**
 * Saves the list as it is now under a name. A view with the same name (any
 * case) is replaced, so saving "Prep for Acme" again updates it. Keeps only
 * the parameters a view may hold (savedViewQuery).
 */
export function saveView(db: AppDatabase, name: string, query: string): SavedView {
  const clean = name.trim().replace(/\s+/g, " ");
  if (!clean) throw new Error("Give the view a name.");
  if (clean.length > MAX_VIEW_NAME) throw new Error(`Keep the name under ${MAX_VIEW_NAME} characters.`);
  const views = listSavedViews(db);
  const same = views.find((v) => v.name.toLowerCase() === clean.toLowerCase());
  if (!same && views.length >= MAX_SAVED_VIEWS) throw new Error(`You can keep up to ${MAX_SAVED_VIEWS} views. Delete one first.`);
  const view: SavedView = { id: same?.id ?? crypto.randomUUID(), name: clean, query: savedViewQuery(new URLSearchParams(query)) };
  write(db, same ? views.map((v) => (v.id === same.id ? view : v)) : [...views, view]);
  return view;
}

export function deleteView(db: AppDatabase, id: string): void {
  write(
    db,
    listSavedViews(db).filter((v) => v.id !== id),
  );
}
