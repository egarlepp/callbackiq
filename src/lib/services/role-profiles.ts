import { and, eq, isNull } from "drizzle-orm";
import type { ClaudeClient } from "../ai/client";
import { proposeStructure } from "../ai/role-structure";
import { baseLines, NAME_MAX, normalizeProfile, undoUpdate, withUpdate, type SheetProfile, type UpdateMode } from "../cheatsheet/role-profile";
import type { AppDatabase } from "../db/client";
import { roleProfiles, roles } from "../db/schema";

/*
 * A job's role profile for cheat sheets, and the user's roles (saved
 * profiles, the Roles page) that jobs follow. The rules live in
 * cheatsheet/role-profile.ts; this is where they meet the database.
 *
 * A job linked to a role with no profile of its own follows the role's
 * structure; once the job's structure is edited it keeps its own version,
 * which wins until the user goes back to the role's.
 */

/** A problem the user can fix; its message is shown as is. */
export class RoleProfileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RoleProfileError";
  }
}

export interface JobProfileState {
  /** What the job's sheets use: its own version, else its role's. */
  profile: SheetProfile | null;
  /** True when the job has a version of its own. */
  own: boolean;
  /** The role the job is linked to, if any. */
  role: { id: string; name: string } | null;
}

export function getJobProfileState(db: AppDatabase, roleId: string): JobProfileState {
  const row = db
    .select({ profile: roles.sheetProfile, linkId: roleProfiles.id, linkName: roleProfiles.name, linkProfile: roleProfiles.profile })
    .from(roles)
    .leftJoin(roleProfiles, eq(roleProfiles.id, roles.roleProfileId))
    .where(eq(roles.id, roleId))
    .get();
  if (!row) return { profile: null, own: false, role: null };
  const role = row.linkId && row.linkName ? { id: row.linkId, name: row.linkName } : null;
  const own = row.profile ? normalizeProfile(row.profile) : null;
  if (own) return { profile: own, own: true, role };
  return { profile: row.linkProfile ? normalizeProfile(row.linkProfile) : null, own: false, role };
}

/** The job's profile, as it may be used: its own, else its role's. Null when it has neither. */
export function getJobProfile(db: AppDatabase, roleId: string): SheetProfile | null {
  return getJobProfileState(db, roleId).profile;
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

/**
 * Links a job to a role, or unlinks it with null. With follow, the job's own
 * version is dropped so its sheets follow the role from now on.
 */
export function linkJobToRole(db: AppDatabase, roleId: string, roleProfileId: string | null, opts: { follow?: boolean } = {}): void {
  if (roleProfileId && !db.select({ id: roleProfiles.id }).from(roleProfiles).where(eq(roleProfiles.id, roleProfileId)).get()) {
    throw new RoleProfileError("That role no longer exists.");
  }
  const done = db
    .update(roles)
    .set(opts.follow ? { roleProfileId, sheetProfile: null } : { roleProfileId })
    .where(eq(roles.id, roleId))
    .run();
  if (!done.changes) throw new RoleProfileError("That job no longer exists.");
}

/**
 * Deletes a role. Jobs that followed it keep a copy of its structure as their
 * own, so their sheets do not change.
 */
export function deleteSavedProfile(db: AppDatabase, id: string): void {
  db.transaction((tx) => {
    const row = tx.select({ profile: roleProfiles.profile }).from(roleProfiles).where(eq(roleProfiles.id, id)).get();
    if (!row) return;
    const copy = normalizeProfile(row.profile);
    tx.update(roles).set({ sheetProfile: copy }).where(and(eq(roles.roleProfileId, id), isNull(roles.sheetProfile))).run();
    tx.update(roles).set({ roleProfileId: null }).where(eq(roles.roleProfileId, id)).run();
    tx.delete(roleProfiles).where(eq(roleProfiles.id, id)).run();
  });
}

// ── Building on a job or on a role ──────────────────────────────────────────

/** Where the structure builder saves: one job's own version, or a role on the Roles page. */
export type ProfileTarget = { kind: "job"; id: string } | { kind: "role"; id: string };

export const targetKey = (t: ProfileTarget): string => `${t.kind}:${t.id}`;

export function parseTarget(key: string): ProfileTarget {
  const at = key.indexOf(":");
  const kind = key.slice(0, at);
  const id = key.slice(at + 1);
  if (at < 1 || !id || (kind !== "job" && kind !== "role")) throw new RoleProfileError("Unknown page.");
  return { kind, id };
}

export function getTargetProfile(db: AppDatabase, target: ProfileTarget): SheetProfile | null {
  return target.kind === "job" ? getJobProfile(db, target.id) : (getSavedProfile(db, target.id)?.profile ?? null);
}

/** Saves the structure where the builder is: a job's own version, or the role itself (every job that follows it). */
export function saveTargetProfile(db: AppDatabase, target: ProfileTarget, profile: SheetProfile): SheetProfile | null {
  if (target.kind === "job") return saveJobProfile(db, target.id, profile);
  const clean = normalizeProfile(profile);
  if (!clean) throw new RoleProfileError("Pick or enter a role first.");
  const done = db.update(roleProfiles).set({ profile: clean, updatedAt: new Date() }).where(eq(roleProfiles.id, target.id)).run();
  if (!done.changes) throw new RoleProfileError("That role no longer exists.");
  return clean;
}

/**
 * Updates the structure for its current role, industry and level: Claude's
 * proposal when a client is given, else the catalog's lines. "keep" holds the
 * user's edits and ticks, "overwrite" replaces everything. The result needs a
 * fresh review before sheets follow it.
 */
export async function updateStructure(db: AppDatabase, client: ClaudeClient | null, target: ProfileTarget, mode: UpdateMode): Promise<{ profile: SheetProfile; byClaude: boolean }> {
  const profile = getTargetProfile(db, target);
  if (!profile) throw new RoleProfileError("Pick or enter a role first.");
  let context: { jobTitle: string; competencies: string[] };
  if (target.kind === "job") {
    const job = db.select({ title: roles.title, competencies: roles.competencies }).from(roles).where(eq(roles.id, target.id)).get();
    if (!job) throw new RoleProfileError("That job no longer exists.");
    context = { jobTitle: job.title, competencies: job.competencies };
  } else {
    context = { jobTitle: getSavedProfile(db, target.id)?.name ?? profile.role.name, competencies: [] };
  }
  const next = client ? await proposeStructure(client, { profile, ...context }) : { lines: baseLines(profile), custom: null };
  // The profile may have been edited while Claude worked: merge into what is there now.
  const now = getTargetProfile(db, target) ?? profile;
  const saved = saveTargetProfile(db, target, withUpdate(now, next, mode));
  return { profile: saved ?? now, byClaude: Boolean(client) };
}

/** Puts back the lines from before the last update. */
export function undoStructure(db: AppDatabase, target: ProfileTarget): void {
  const profile = getTargetProfile(db, target);
  if (profile?.previous) saveTargetProfile(db, target, undoUpdate(profile));
}
