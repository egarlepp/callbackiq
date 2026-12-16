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
import {
  deleteSavedProfile,
  getJobProfileState,
  getSavedProfile,
  getTargetProfile,
  linkJobToRole,
  parseTarget,
  saveJobProfile,
  saveProfileAs,
  saveTargetProfile,
  undoStructure,
  updateStructure,
  type ProfileTarget,
} from "@/lib/services/role-profiles";

/*
 * Server actions for the cheat sheet structure builder, on a job (its own
 * version) or on a role from the Roles page. Each takes the builder's target
 * as "job:<id>" or "role:<id>". One action per step; each saves what the
 * step holds and opens the next.
 */

const str = (form: FormData, key: string): string => {
  const v = form.get(key);
  return typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "";
};
const pagePath = (t: ProfileTarget) => (t.kind === "job" ? `/jobs/${encodeURIComponent(t.id)}/sheet-profile` : `/roles/${encodeURIComponent(t.id)}/structure`);
const at = (t: ProfileTarget, step: number, note?: { ok?: string; error?: string }) => {
  const q = new URLSearchParams({ step: String(step) });
  if (note?.ok) q.set("ok", note.ok);
  if (note?.error) q.set("error", note.error);
  return `${pagePath(t)}?${q.toString()}#step-${step}`;
};
/** Logs on the job's activity list; a role has none. */
const logOn = (db: Parameters<typeof logJobActivity>[0], t: ProfileTarget, text: string) => {
  if (t.kind === "job") logJobActivity(db, t.id, text);
};

const NO_PROFILE = "Pick or enter a role in step 1 first.";

export async function chooseRoleAction(key: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const t = parseTarget(key);
  const { db } = ctx.database;
  let next: string;
  try {
    const typed = str(form, "roleName");
    const pick = str(form, "role");
    const before = getTargetProfile(db, t);
    if (!typed && pick.startsWith("saved:")) {
      if (t.kind !== "job") throw new Error("Pick a listed role, or enter one of your own.");
      const saved = getSavedProfile(db, pick.slice(6));
      if (!saved) throw new Error("That role no longer exists.");
      linkJobToRole(db, t.id, saved.id, { follow: true });
      logOn(db, t, `Set the role to "${saved.name}"`);
      next = at(t, 6, { ok: `This job is now a ${saved.name} job. Its sheets follow that role's structure, and change when the role does.` });
    } else {
      const listed = !typed && pick.startsWith("listed:") ? roleByKey.get(pick.slice(7)) : undefined;
      const role = listed ? { key: listed.key, name: listed.label } : typed ? { key: null, name: typed } : null;
      if (!role) throw new Error("Pick a role, or enter one of your own.");
      const saved = saveTargetProfile(db, t, before ? withHead(before, { role }) : newProfile(role));
      next = saved?.stale ? at(t, 1) : at(t, 2);
    }
  } catch (err) {
    redirect(at(t, 1, { error: friendlyError(err) }));
  }
  redirect(next);
}

export async function chooseIndustryAction(key: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const t = parseTarget(key);
  const { db } = ctx.database;
  let next: string;
  try {
    const before = getTargetProfile(db, t);
    if (!before) throw new Error(NO_PROFILE);
    const typed = str(form, "industryName");
    const pick = str(form, "industry");
    const listed = !typed && pick.startsWith("listed:") ? industryByKey.get(pick.slice(7)) : undefined;
    const industry = listed ? { key: listed.key, name: listed.label } : typed ? { key: null, name: typed } : null;
    const saved = saveTargetProfile(db, t, withHead(before, { industry }));
    next = saved?.stale ? at(t, 2) : at(t, 3);
  } catch (err) {
    redirect(at(t, 2, { error: friendlyError(err) }));
  }
  redirect(next);
}

export async function levelAction(key: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const t = parseTarget(key);
  const { db } = ctx.database;
  try {
    const before = getTargetProfile(db, t);
    if (!before) throw new Error(NO_PROFILE);
    const raw = str(form, "level");
    const level = isLevelKey(raw) ? raw : before.level;
    const handsOn = clampHandsOn(form.get("handsOn"), levelByKey.get(level)?.handsOn ?? before.handsOn);
    saveTargetProfile(db, t, withLevel(before, level, handsOn));
  } catch (err) {
    redirect(at(t, 3, { error: friendlyError(err) }));
  }
  redirect(at(t, 4));
}

/** The specification fields of a form, or null when the form has none. */
function specOf(form: FormData): RoleSpec | null {
  if (!form.has("spec-work")) return null;
  return Object.fromEntries(SPEC_FIELDS.map((f) => [f.key, str(form, `spec-${f.key}`)])) as unknown as RoleSpec;
}

export async function specAction(key: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const t = parseTarget(key);
  const { db } = ctx.database;
  try {
    const before = getTargetProfile(db, t);
    if (!before) throw new Error(NO_PROFILE);
    saveTargetProfile(db, t, { ...before, spec: specOf(form) ?? before.spec });
  } catch (err) {
    redirect(at(t, 4, { error: friendlyError(err) }));
  }
  redirect(at(t, 5));
}

/**
 * Updates the structure for the current role, industry, level and
 * specification. Posted by the two update buttons: "keep" holds the user's
 * edits and ticks, "overwrite" replaces everything. With Claude set up the
 * proposal is Claude's and runs in the background; without, the listed
 * role's structure is used at once.
 */
export async function updateStructureAction(key: string, mode: UpdateMode, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const t = parseTarget(key);
  const { db } = ctx.database;
  if (!(UPDATE_MODES as readonly string[]).includes(mode)) redirect(at(t, 5, { error: "Unknown update." }));
  const kept = mode === "keep" ? "Your edits and ticks were kept." : "Everything was replaced.";
  const review = "Check the sections, then save in step 6 so sheets follow it.";
  let href = at(t, 5);
  try {
    const before = getTargetProfile(db, t);
    if (!before) throw new Error(NO_PROFILE);
    // Whatever the form the button sat in holds (the specification, or the section table) is saved first.
    const spec = specOf(form);
    const edited = withSections(spec ? { ...before, spec } : before, form);
    if (edited !== before) saveTargetProfile(db, t, edited);
    const jobId = t.kind === "job" ? t.id : null;
    const client = await claudeClient({ roleId: jobId });
    if (!client) {
      await updateStructure(db, null, t, mode);
      href = at(t, 5, { ok: `Claude is not set up, so the structure came from the app's own list for this role. ${kept} ${review}` });
    } else {
      const label = jobId ? jobLabel(db, jobId) : `role ${getSavedProfile(db, t.id)?.name ?? ""}`.trim();
      startBackgroundRun(ctx, { feature: "role-structure", key: `role-structure:${key}`, label: `Cheat sheet structure: ${label}`, href }, async () => {
        await updateStructure(db, client, t, mode);
        logOn(db, t, "Updated the cheat sheet structure with Claude");
        const note = `Claude updated the structure. ${kept} ${review}`;
        return { message: note, href: at(t, 5, { ok: note }) };
      });
    }
  } catch (err) {
    redirect(at(t, 5, { error: friendlyError(err) }));
  }
  redirect(href);
}

export async function undoStructureAction(key: string): Promise<void> {
  const ctx = await requireUnlocked();
  const t = parseTarget(key);
  try {
    undoStructure(ctx.database.db, t);
  } catch (err) {
    redirect(at(t, 5, { error: friendlyError(err) }));
  }
  redirect(at(t, 5, { ok: "The structure from before the update is back." }));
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

export async function sectionsAction(key: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const t = parseTarget(key);
  const { db } = ctx.database;
  try {
    const before = getTargetProfile(db, t);
    if (!before) throw new Error(NO_PROFILE);
    saveTargetProfile(db, t, withSections(before, form));
  } catch (err) {
    redirect(at(t, 5, { error: friendlyError(err) }));
  }
  redirect(at(t, 6));
}

export async function reviewAction(key: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const t = parseTarget(key);
  const { db } = ctx.database;
  let ok: string;
  try {
    const before = getTargetProfile(db, t);
    if (!before) throw new Error(NO_PROFILE);
    const accepted: SheetProfile = { ...before, active: true };
    delete accepted.stale;
    delete accepted.previous;
    if (t.kind === "role") {
      saveTargetProfile(db, t, accepted);
      ok = "Saved. Jobs that follow this role use it for the sheets you build from now on; sheets already built stay as they are until you rebuild them.";
    } else if (str(form, "intent") === "save") {
      const saved = saveProfileAs(db, str(form, "name") || before.role.name, accepted);
      linkJobToRole(db, t.id, saved.id, { follow: true });
      ok = `Saved as the role "${saved.name}" on the Roles page. This job follows it, and later jobs can pick it under Role.`;
    } else {
      saveTargetProfile(db, t, accepted);
      ok = "Saved for this job. Sheets you build from now on follow it; sheets already built stay as they are until you rebuild them.";
    }
    logOn(db, t, "Saved the cheat sheet role profile");
  } catch (err) {
    redirect(at(t, 6, { error: friendlyError(err) }));
  }
  redirect(at(t, 6, { ok }));
}

export async function removeProfileAction(key: string): Promise<void> {
  const ctx = await requireUnlocked();
  const t = parseTarget(key);
  try {
    if (t.kind !== "job") throw new Error("Delete a role on the Roles page.");
    saveJobProfile(ctx.database.db, t.id, null);
    linkJobToRole(ctx.database.db, t.id, null);
    logOn(ctx.database.db, t, "Removed the cheat sheet role profile");
  } catch (err) {
    redirect(at(t, 6, { error: friendlyError(err) }));
  }
  redirect(`${pagePath(t)}?ok=${encodeURIComponent("Profile removed. Sheets for this job use the standard layout again.")}`);
}

export async function deleteSavedProfileAction(key: string, id: string): Promise<void> {
  const ctx = await requireUnlocked();
  const t = parseTarget(key);
  deleteSavedProfile(ctx.database.db, id);
  redirect(at(t, 1, { ok: "Role deleted. Jobs that used it keep a copy of its structure as their own." }));
}

/** Drops a job's own version so its sheets follow its role's structure again. */
export async function followRoleAction(key: string): Promise<void> {
  const ctx = await requireUnlocked();
  const t = parseTarget(key);
  const { db } = ctx.database;
  let ok: string;
  try {
    if (t.kind !== "job") throw new Error("Only a job can follow a role.");
    const state = getJobProfileState(db, t.id);
    if (!state.role) throw new Error("This job has no role to follow. Pick one in step 1.");
    linkJobToRole(db, t.id, state.role.id, { follow: true });
    logOn(db, t, `Went back to the ${state.role.name} role's structure`);
    ok = `This job follows the ${state.role.name} role's structure again.`;
  } catch (err) {
    redirect(at(t, 6, { error: friendlyError(err) }));
  }
  redirect(at(t, 6, { ok }));
}
