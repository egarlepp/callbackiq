import { eq } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase, DbExecutor } from "../db/client";
import { appSettings, askQuestions } from "../db/schema";
import { isRoundKindKey, kindForName } from "../jobs/round-catalog";

/*
 * Stages of the Questions to ask page are the stage tags on questions. A
 * stage tag finds its kind of round by its name ("Hiring manager round" is a
 * Hiring manager interview). Renaming a stage rewrites the tag on every
 * question, and remembers the kind the old name had, so "HM chat" still
 * gathers the hiring manager interviews of every job. The remembered kinds
 * live in app_settings, so they need no table.
 */

const KEY = "ask-stage-kinds";
export const MAX_STAGE_NAME = 120;

const pinsSchema = z.record(z.string(), z.string());

/** Stage names (lower case) the user renamed, with the kind of round each stands for. */
export function stageKindPins(db: DbExecutor): Record<string, string> {
  const raw = db
    .select({ value: appSettings.value })
    .from(appSettings)
    .where(eq(appSettings.key, KEY))
    .get()?.value;
  if (!raw) return {};
  try {
    const parsed = pinsSchema.safeParse(JSON.parse(raw));
    return parsed.success
      ? Object.fromEntries(
          Object.entries(parsed.data).filter(([, v]) => isRoundKindKey(v)),
        )
      : {};
  } catch {
    return {};
  }
}

/** The kind of round a stage name stands for: a remembered one, else the one its name says. */
export function stageKindOf(
  pins: Readonly<Record<string, string>>,
  stage: string,
): string | null {
  return pins[stage.trim().toLowerCase()] ?? kindForName(stage)?.key ?? null;
}

export interface StageRename {
  /** Questions whose tag changed. */
  changed: number;
  /** True when the new name was already a stage, so the two are now one. */
  merged: boolean;
}

/** Renames a stage on every question tagged with it (any case). */
export function renameAskStage(
  db: AppDatabase,
  from: string,
  to: string,
): StageRename {
  const old = from.trim();
  const name = to.trim().replace(/\s+/g, " ");
  if (!old) throw new Error("Pick a stage to rename.");
  if (!name) throw new Error("Give the stage a name.");
  if (name.length > MAX_STAGE_NAME)
    throw new Error(`Keep the name under ${MAX_STAGE_NAME} characters.`);
  if (name === old) return { changed: 0, merged: false };
  const oldKey = old.toLowerCase();
  const newKey = name.toLowerCase();
  return db.transaction((tx) => {
    const rows = tx
      .select({ id: askQuestions.id, stages: askQuestions.stages })
      .from(askQuestions)
      .all();
    const merged =
      newKey !== oldKey &&
      rows.some((r) => r.stages.some((s) => s.toLowerCase() === newKey));
    let changed = 0;
    for (const r of rows) {
      if (!r.stages.some((s) => s.toLowerCase() === oldKey)) continue;
      const seen = new Set<string>();
      const stages: string[] = [];
      for (const s of r.stages.map((s) =>
        s.toLowerCase() === oldKey ? name : s,
      )) {
        if (seen.has(s.toLowerCase())) continue;
        seen.add(s.toLowerCase());
        stages.push(s);
      }
      tx.update(askQuestions)
        .set({ stages, updatedAt: new Date() })
        .where(eq(askQuestions.id, r.id))
        .run();
      changed++;
    }
    if (!changed) throw new Error(`No question is tagged “${old}”.`);
    const before = stageKindPins(tx);
    const kind = stageKindOf(before, old);
    const pins = new Map(Object.entries(before));
    pins.delete(oldKey);
    // Merged into a stage that already exists: that stage keeps its own kind.
    if (!merged) {
      if (kind && kindForName(name)?.key !== kind) pins.set(newKey, kind);
      else pins.delete(newKey);
    }
    const value = JSON.stringify(Object.fromEntries(pins));
    tx.insert(appSettings)
      .values({ key: KEY, value })
      .onConflictDoUpdate({
        target: appSettings.key,
        set: { value, updatedAt: new Date() },
      })
      .run();
    return { changed, merged };
  });
}
