"use server";

import { redirect } from "@/lib/app/fresh-redirect";
import { friendlyError, requireUnlocked } from "@/lib/app/server";
import { addCategory, deleteCategory, mergeCategories, setCategoryArchived, updateCategory } from "@/lib/services/work-categories";

const BASE = "/questions/categories";
const str = (v: FormDataEntryValue | null): string => (typeof v === "string" ? v : "");
const color = (v: FormDataEntryValue | null) => (typeof v === "string" && v ? (v as Parameters<typeof addCategory>[1]["color"]) : null);
const fail = (err: unknown): never => redirect(`${BASE}?error=${encodeURIComponent(friendlyError(err))}`);

export async function addCategoryAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  let id: string;
  try {
    id = addCategory(ctx.database.db, { name: str(form.get("name")), color: color(form.get("color")), description: str(form.get("description")) });
  } catch (err) {
    return fail(err);
  }
  redirect(`${BASE}?added=${encodeURIComponent(id)}`);
}

export async function updateCategoryAction(id: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    updateCategory(ctx.database.db, id, { name: str(form.get("name")), color: color(form.get("color")), description: str(form.get("description")) });
  } catch (err) {
    fail(err);
  }
  redirect(`${BASE}?saved=${encodeURIComponent(id)}`);
}

export async function archiveCategoryAction(id: string, archived: boolean): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    setCategoryArchived(ctx.database.db, id, archived);
  } catch (err) {
    fail(err);
  }
  redirect(`${BASE}?${archived ? "archived" : "restored"}=1${archived ? "&show=all" : ""}`);
}

export async function deleteCategoryAction(id: string): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    deleteCategory(ctx.database.db, id);
  } catch (err) {
    fail(err);
  }
  redirect(`${BASE}?deleted=1`);
}

export async function mergeCategoriesAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const from = str(form.get("mergeId"));
  const keep = str(form.get("keepId"));
  let merged = 0;
  try {
    if (!from || !keep) throw new Error("Pick the category to merge and the one to keep.");
    if (from === keep) throw new Error("Pick two different categories.");
    merged = mergeCategories(ctx.database.db, keep, [from]);
  } catch (err) {
    fail(err);
  }
  redirect(`${BASE}?merged=${merged}&saved=${encodeURIComponent(keep)}`);
}
