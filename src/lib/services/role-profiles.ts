import { eq } from "drizzle-orm";
import type { ClaudeClient } from "../ai/client";
import { proposeStructure } from "../ai/role-structure";
import { baseLines, NAME_MAX, normalizeProfile, undoUpdate, withUpdate, type SheetProfile, type UpdateMode } from "../cheatsheet/role-profile";
import type { AppDatabase } from "../db/client";
import { roleProfiles, roles } from "../db/schema";

/*
 * A job's role profile for cheat sheets, and the profiles the user saved to
 * reuse on later jobs. The rules live in cheatsheet/role-profile.ts; this is
 * where they meet the database.
 */

/** A problem the user can fix; its message is shown as is. */
export class RoleProfileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RoleProfileError";
  }
}

/** The job's profile, as it may be used. Null when the job has none. */
export function getJobProfile(db: AppDatabase, roleId: string): SheetProfile | null {
  const row = db.select({ profile: roles.sheetProfile }).from(roles).where(eq(roles.id, roleId)).get();
  return row?.profile ? normalizeProfile(row.profile) : null;
}

/** Saves the job's profile (normalized), or clears it with null. */
export function saveJobProfile(db: AppDatabase, roleId: string, profile: SheetProfile | null): SheetProfile | null {
  const clean = profile ? normalizeProfile(profile) : null;
  if (profile && !clean) throw new RoleProfileError("Pick or enter a role first.");
  const done = db.update(roles).set({ sheetProfile: clean }).where(eq(roles.id, roleId)).run();
  if (!done.changes) throw new RoleProfileError("That job no longer exists.");
  return clean;
}

export interface SavedProfile {
  id: string;
  name: string;
  profile: SheetProfile;
}

export function listSavedProfiles(db: AppDatabase): SavedProfile[] {
  return db
    .select()
    .from(roleProfiles)
    .orderBy(roleProfiles.name)
    .all()
    .flatMap((r) => {
      const profile = normalizeProfile(r.profile);
      return profile ? [{ id: r.id, name: r.name, profile }] : [];
    });
}

export function getSavedProfile(db: AppDatabase, id: string): SavedProfile | null {
  return listSavedProfiles(db).find((p) => p.id === id) ?? null;
}

/**
 * Keeps a job's profile under a name for later jobs. Saving under a name
 * already in use replaces that profile: the user is updating their own.
 */
export function saveProfileAs(db: AppDatabase, name: string, profile: SheetProfile): SavedProfile {
  const clean = name.replace(/\s+/g, " ").trim().slice(0, NAME_MAX).trim();
  if (!clean) throw new RoleProfileError("Give the profile a name.");
  // A saved profile is ready to use: no stale mark, no undo copy.
  const kept = normalizeProfile({ ...profile, active: true, stale: undefined, previous: undefined });
  if (!kept) throw new RoleProfileError("Pick or enter a role first.");
  const same = listSavedProfiles(db).find((p) => p.name.toLowerCase() === clean.toLowerCase());
  if (same) {
    db.update(roleProfiles).set({ name: clean, profile: kept, updatedAt: new Date() }).where(eq(roleProfiles.id, same.id)).run();
    return { id: same.id, name: clean, profile: kept };
  }
  const row = db.insert(roleProfiles).values({ name: clean, profile: kept }).returning({ id: roleProfiles.id }).get();
  return { id: row.id, name: clean, profile: kept };
}

export function deleteSavedProfile(db: AppDatabase, id: string): void {
  db.delete(roleProfiles).where(eq(roleProfiles.id, id)).run();
}

/**
 * Updates the job's structure for its current role, industry and level:
 * Claude's proposal when a client is given, else the catalog's lines. "keep"
 * holds the user's edits and ticks, "overwrite" replaces everything. The
 * result needs a fresh review before sheets follow it.
 */
export async function updateStructure(db: AppDatabase, client: ClaudeClient | null, roleId: string, mode: UpdateMode): Promise<{ profile: SheetProfile; byClaude: boolean }> {
  const profile = getJobProfile(db, roleId);
  if (!profile) throw new RoleProfileError("Pick or enter a role first.");
  const job = db.select({ title: roles.title, competencies: roles.competencies }).from(roles).where(eq(roles.id, roleId)).get();
  if (!job) throw new RoleProfileError("That job no longer exists.");
  const next = client ? await proposeStructure(client, { profile, jobTitle: job.title, competencies: job.competencies }) : { lines: baseLines(profile), custom: null };
  // The profile may have been edited while Claude worked: merge into what is there now.
  const now = getJobProfile(db, roleId) ?? profile;
  const saved = saveJobProfile(db, roleId, withUpdate(now, next, mode));
  return { profile: saved ?? now, byClaude: Boolean(client) };
}

/** Puts back the lines from before the last update. */
export function undoStructure(db: AppDatabase, roleId: string): void {
  const profile = getJobProfile(db, roleId);
  if (profile?.previous) saveJobProfile(db, roleId, undoUpdate(profile));
}
