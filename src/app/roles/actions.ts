"use server";

import { redirect } from "@/lib/app/fresh-redirect";
import { friendlyError, requireUnlocked } from "@/lib/app/server";
import { addRole, applySuggestedCategories, isWeight, moveRoleCategory, removeRoleCategory, renameRole, setRoleCategory } from "@/lib/services/role-library";
import { deleteSavedProfile, getJobProfileState, linkJobToRole, saveJobProfile } from "@/lib/services/role-profiles";
import { resolveCategoryPicks } from "@/lib/services/work-categories";

/* Server actions for the Roles page and a role's page. */

const str = (form: FormData, key: string): string => {
  const v = form.get(key);
  return typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "";
};
const rolePath = (id: string) => `/roles/${encodeURIComponent(id)}`;
const note = (path: string, key: "ok" | "error", text: string, anchor = "") => `${path}?${key}=${encodeURIComponent(text)}${anchor}`;

export async function addRoleAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  let id: string;
  try {
    id = addRole(ctx.database.db, { name: str(form, "name"), base: str(form, "base"), level: str(form, "level"), industry: str(form, "industry") });
  } catch (err) {
    redirect(note("/roles", "error", friendlyError(err), "#add"));
  }
  redirect(note(rolePath(id), "ok", "Role added with the categories it usually tests. Change them below, and refine its cheat sheet structure when you are ready."));
}

export async function renameRoleAction(id: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    renameRole(ctx.database.db, id, str(form, "name"));
  } catch (err) {
    redirect(note(rolePath(id), "error", friendlyError(err)));
  }
  redirect(note(rolePath(id), "ok", "Renamed."));
}

export async function deleteRoleAction(id: string): Promise<void> {
  const ctx = await requireUnlocked();
  deleteSavedProfile(ctx.database.db, id);
  redirect(note("/roles", "ok", "Role deleted. Jobs that used it keep a copy of its cheat sheet structure as their own; its questions keep their categories."));
}

/** Adds a category (picked, or typed as new) to a role, or changes its weight. */
export async function setRoleCategoryAction(id: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  try {
    const weight = str(form, "weight") || "core";
    if (!isWeight(weight)) throw new Error("Pick Core or Sometimes.");
    const picks = form.getAll("categories").filter((v): v is string => typeof v === "string" && v.trim() !== "");
    const single = str(form, "categoryId");
    const ids = single ? [single] : db.transaction((tx) => resolveCategoryPicks(tx, picks));
    if (!ids.length) throw new Error("Pick a category, or type a new one.");
    for (const categoryId of ids) setRoleCategory(db, id, categoryId, weight);
  } catch (err) {
    redirect(note(rolePath(id), "error", friendlyError(err), "#categories"));
  }
  redirect(`${rolePath(id)}#categories`);
}

export async function removeRoleCategoryAction(id: string, categoryId: string): Promise<void> {
  const ctx = await requireUnlocked();
  removeRoleCategory(ctx.database.db, id, categoryId);
  redirect(`${rolePath(id)}#categories`);
}

export async function moveRoleCategoryAction(id: string, categoryId: string, direction: "up" | "down"): Promise<void> {
  const ctx = await requireUnlocked();
  moveRoleCategory(ctx.database.db, id, categoryId, direction === "up" ? "up" : "down");
  redirect(`${rolePath(id)}#categories`);
}

export async function suggestRoleCategoriesAction(id: string): Promise<void> {
  const ctx = await requireUnlocked();
  let added: number;
  try {
    added = applySuggestedCategories(ctx.database.db, id);
  } catch (err) {
    redirect(note(rolePath(id), "error", friendlyError(err), "#categories"));
  }
  redirect(note(rolePath(id), "ok", added ? `Added ${added} ${added === 1 ? "category" : "categories"} this role and level usually test.` : "The role already has every category it usually tests.", "#categories"));
}

/** Links a job to this role so its sheets follow the role's structure. */
export async function useRoleForJobAction(id: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    const jobId = str(form, "jobId");
    if (!jobId) throw new Error("Pick a job.");
    linkJobToRole(ctx.database.db, jobId, id, { follow: true });
  } catch (err) {
    redirect(note(rolePath(id), "error", friendlyError(err), "#jobs"));
  }
  redirect(note(rolePath(id), "ok", "The job now follows this role: its cheat sheets use the role's structure, and its questions offer the role's categories first.", "#jobs"));
}

export async function unlinkJobAction(id: string, jobId: string): Promise<void> {
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  try {
    // A job that followed the role keeps a copy of its structure, so its sheets do not change.
    const state = getJobProfileState(db, jobId);
    if (!state.own && state.profile) saveJobProfile(db, jobId, state.profile);
    linkJobToRole(db, jobId, null);
  } catch (err) {
    redirect(note(rolePath(id), "error", friendlyError(err), "#jobs"));
  }
  redirect(note(rolePath(id), "ok", "The job no longer uses this role. It keeps a copy of the role's cheat sheet structure as its own.", "#jobs"));
}
