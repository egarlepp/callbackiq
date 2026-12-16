"use server";

import { startBackgroundRun } from "@/lib/app/background-runs";
import { redirect } from "@/lib/app/fresh-redirect";
import { jobLabel } from "@/lib/app/run-labels";
import { claudeClient, friendlyError, requireUnlocked } from "@/lib/app/server";
import { normalizeExtras } from "@/lib/cheatsheet/extras";
import {
  clampHandsOn,
  industryByKey,
  isLevelKey,
  levelByKey,
  LINE_KEYS,
  LINE_MAX,
  newProfile,
  roleByKey,
  SPEC_FIELDS,
  UPDATE_MODES,
  withHead,
  withLevel,
  type RoleSpec,
  type SheetProfile,
  type UpdateMode,
} from "@/lib/cheatsheet/role-profile";
import { logJobActivity } from "@/lib/services/job-activity";
import { deleteSavedProfile, getJobProfile, getSavedProfile, saveJobProfile, saveProfileAs, undoStructure, updateStructure } from "@/lib/services/role-profiles";

/*
 * Server actions for a job's cheat sheet role profile. One action per step
 * of the builder; each saves what the step holds and opens the next.
 */

const str = (form: FormData, key: string): string => {
  const v = form.get(key);
  return typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "";
};
const pagePath = (roleId: string) => `/jobs/${encodeURIComponent(roleId)}/sheet-profile`;
const at = (roleId: string, step: number, note?: { ok?: string; error?: string }) => {
  const q = new URLSearchParams({ step: String(step) });
  if (note?.ok) q.set("ok", note.ok);
  if (note?.error) q.set("error", note.error);
  return `${pagePath(roleId)}?${q.toString()}#step-${step}`;
};

const NO_PROFILE = "Pick or enter a role in step 1 first.";

export async function chooseRoleAction(roleId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  let next: string;
  try {
    const typed = str(form, "roleName");
    const pick = str(form, "role");
    const before = getJobProfile(db, roleId);
    if (!typed && pick.startsWith("saved:")) {
      const saved = getSavedProfile(db, pick.slice(6));
      if (!saved) throw new Error("That saved profile no longer exists.");
      saveJobProfile(db, roleId, { ...saved.profile, active: true });
      logJobActivity(db, roleId, `Set the cheat sheet role profile to "${saved.name}"`);
      next = at(roleId, 6, { ok: `Using your saved profile "${saved.name}". Sheets for this job follow it from now on.` });
    } else {
      const listed = !typed && pick.startsWith("listed:") ? roleByKey.get(pick.slice(7)) : undefined;
      const role = listed ? { key: listed.key, name: listed.label } : typed ? { key: null, name: typed } : null;
      if (!role) throw new Error("Pick a role, or enter one of your own.");
      const saved = saveJobProfile(db, roleId, before ? withHead(before, { role }) : newProfile(role));
      next = saved?.stale ? at(roleId, 1) : at(roleId, 2);
    }
  } catch (err) {
    redirect(at(roleId, 1, { error: friendlyError(err) }));
  }
  redirect(next);
}

export async function chooseIndustryAction(roleId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  let next: string;
  try {
    const before = getJobProfile(db, roleId);
    if (!before) throw new Error(NO_PROFILE);
    const typed = str(form, "industryName");
    const pick = str(form, "industry");
    const listed = !typed && pick.startsWith("listed:") ? industryByKey.get(pick.slice(7)) : undefined;
    const industry = listed ? { key: listed.key, name: listed.label } : typed ? { key: null, name: typed } : null;
    const saved = saveJobProfile(db, roleId, withHead(before, { industry }));
    next = saved?.stale ? at(roleId, 2) : at(roleId, 3);
  } catch (err) {
    redirect(at(roleId, 2, { error: friendlyError(err) }));
  }
  redirect(next);
}

export async function levelAction(roleId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  try {
    const before = getJobProfile(db, roleId);
    if (!before) throw new Error(NO_PROFILE);
    const raw = str(form, "level");
    const level = isLevelKey(raw) ? raw : before.level;
    const handsOn = clampHandsOn(form.get("handsOn"), levelByKey.get(level)?.handsOn ?? before.handsOn);
    saveJobProfile(db, roleId, withLevel(before, level, handsOn));
  } catch (err) {
    redirect(at(roleId, 3, { error: friendlyError(err) }));
  }
  redirect(at(roleId, 4));
}

/** The specification fields of a form, or null when the form has none. */
function specOf(form: FormData): RoleSpec | null {
  if (!form.has("spec-work")) return null;
  return Object.fromEntries(SPEC_FIELDS.map((f) => [f.key, str(form, `spec-${f.key}`)])) as unknown as RoleSpec;
}

export async function specAction(roleId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  try {
    const before = getJobProfile(db, roleId);
    if (!before) throw new Error(NO_PROFILE);
    saveJobProfile(db, roleId, { ...before, spec: specOf(form) ?? before.spec });
  } catch (err) {
    redirect(at(roleId, 4, { error: friendlyError(err) }));
  }
  redirect(at(roleId, 5));
}

/**
 * Updates the structure for the current role, industry, level and
 * specification. Posted by the two update buttons: "keep" holds the user's
 * edits and ticks, "overwrite" replaces everything. With Claude set up the
 * proposal is Claude's and runs in the background; without, the listed
 * role's structure is used at once.
 */
export async function updateStructureAction(roleId: string, mode: UpdateMode, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  if (!(UPDATE_MODES as readonly string[]).includes(mode)) redirect(at(roleId, 5, { error: "Unknown update." }));
  const kept = mode === "keep" ? "Your edits and ticks were kept." : "Everything was replaced.";
  const review = "Check the sections, then save in step 6 so sheets follow it.";
  let href = at(roleId, 5);
  try {
    const before = getJobProfile(db, roleId);
    if (!before) throw new Error(NO_PROFILE);
    // Whatever the form the button sat in holds (the specification, or the section table) is saved first.
    const spec = specOf(form);
    const edited = withSections(spec ? { ...before, spec } : before, form);
    if (edited !== before) saveJobProfile(db, roleId, edited);
    const client = await claudeClient({ roleId });
    if (!client) {
      await updateStructure(db, null, roleId, mode);
      href = at(roleId, 5, { ok: `Claude is not set up, so the structure came from the app's own list for this role. ${kept} ${review}` });
    } else {
      startBackgroundRun(ctx, { feature: "role-structure", key: `role-structure:${roleId}`, label: `Cheat sheet structure: ${jobLabel(db, roleId)}`, href }, async () => {
        await updateStructure(db, client, roleId, mode);
        logJobActivity(db, roleId, "Updated the cheat sheet structure with Claude");
        const note = `Claude updated the structure. ${kept} ${review}`;
        return { message: note, href: at(roleId, 5, { ok: note }) };
      });
    }
  } catch (err) {
    redirect(at(roleId, 5, { error: friendlyError(err) }));
  }
  redirect(href);
}

export async function undoStructureAction(roleId: string): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    undoStructure(ctx.database.db, roleId);
  } catch (err) {
    redirect(at(roleId, 5, { error: friendlyError(err) }));
  }
  redirect(at(roleId, 5, { ok: "The structure from before the update is back." }));
}

/** The profile with the section table of a form applied, or unchanged when the form has no table. */
function withSections(before: SheetProfile, form: FormData): SheetProfile {
  if (!form.has(`text-${LINE_KEYS[0]}`)) return before;
  const was = new Map(before.lines.map((l) => [l.key, l]));
  const lines = LINE_KEYS.map((key) => {
    const old = was.get(key);
    const text = form.has(`text-${key}`) ? str(form, `text-${key}`).slice(0, LINE_MAX) : (old?.text ?? "");
    // A line the user reworded is theirs from now on: updates that keep edits leave it alone.
    return { key, on: form.get(`on-${key}`) === "on", text, source: old && old.text === text ? old.source : ("you" as const) };
  });
  const custom = normalizeExtras({ custom: { title: str(form, "customTitle"), ask: str(form, "customAsk") } }).custom;
  return { ...before, lines, custom };
}

export async function sectionsAction(roleId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  try {
    const before = getJobProfile(db, roleId);
    if (!before) throw new Error(NO_PROFILE);
    saveJobProfile(db, roleId, withSections(before, form));
  } catch (err) {
    redirect(at(roleId, 5, { error: friendlyError(err) }));
  }
  redirect(at(roleId, 6));
}

export async function reviewAction(roleId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  let ok: string;
  try {
    const before = getJobProfile(db, roleId);
    if (!before) throw new Error(NO_PROFILE);
    const accepted: SheetProfile = { ...before, active: true };
    delete accepted.stale;
    delete accepted.previous;
    if (str(form, "intent") === "save") {
      const saved = saveProfileAs(db, str(form, "name") || before.role.name, accepted);
      ok = `Saved as "${saved.name}". Sheets for this job follow it, and it is listed under Role for later jobs.`;
    } else {
      ok = "Saved for this job. Sheets you build from now on follow it; sheets already built stay as they are until you rebuild them.";
    }
    saveJobProfile(db, roleId, accepted);
    logJobActivity(db, roleId, "Saved the cheat sheet role profile");
  } catch (err) {
    redirect(at(roleId, 6, { error: friendlyError(err) }));
  }
  redirect(at(roleId, 6, { ok }));
}

export async function removeProfileAction(roleId: string): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    saveJobProfile(ctx.database.db, roleId, null);
    logJobActivity(ctx.database.db, roleId, "Removed the cheat sheet role profile");
  } catch (err) {
    redirect(at(roleId, 6, { error: friendlyError(err) }));
  }
  redirect(`${pagePath(roleId)}?ok=${encodeURIComponent("Profile removed. Sheets for this job use the standard layout again.")}`);
}

export async function deleteSavedProfileAction(roleId: string, id: string): Promise<void> {
  const ctx = await requireUnlocked();
  deleteSavedProfile(ctx.database.db, id);
  redirect(at(roleId, 1, { ok: "Saved profile deleted. Jobs already using it keep their own copy." }));
}
