"use server";

import { appRuntime } from "@/lib/app/server";
import { lookSchema, saveLook, type Look } from "@/lib/services/settings";

/**
 * Keeps a copy of the theme, color preset and card bar choice in the vault, so
 * a backup carries them to another computer. The cookies stay the source the
 * pages paint from; while the vault is locked there is nowhere to save, and the
 * next change after unlocking saves the whole look again.
 */
export async function rememberLookAction(change: Look): Promise<void> {
  const parsed = lookSchema.safeParse(change);
  if (!parsed.success) return;
  const runtime = appRuntime();
  if ((await runtime.status()) !== "unlocked") return;
  saveLook(runtime.require().database.db, parsed.data);
}
