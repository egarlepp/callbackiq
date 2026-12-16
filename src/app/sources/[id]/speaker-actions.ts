"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "@/lib/app/fresh-redirect";
import { claudeClient, friendlyError, requireUnlocked } from "@/lib/app/server";
import { startBackgroundRun } from "@/lib/app/background-runs";
import { speakerLabelRun } from "@/lib/app/speaker-run";
import {
  clearSpeakers,
  saveSpeakerEdit,
  speakerEditSchema,
  startManualSpeakers,
} from "@/lib/services/speakers";

const page = (docId: string) => `/sources/${docId}`;

/** Claude labels who said what, in the background. */
export async function labelSpeakersAction(docId: string): Promise<void> {
  const ctx = await requireUnlocked();
  const client = await claudeClient();
  if (!client) redirect(`${page(docId)}?error=NO_API_KEY`);
  startBackgroundRun(ctx, ...speakerLabelRun(ctx.database.db, client, docId));
  redirect(`${page(docId)}#speakers`);
}

/** Starts naming the speakers by hand. */
export async function manualSpeakersAction(docId: string): Promise<void> {
  const ctx = await requireUnlocked();
  let error: string | null = null;
  try {
    startManualSpeakers(ctx.database.db, docId);
  } catch (err) {
    error = friendlyError(err);
  }
  redirect(
    error
      ? `${page(docId)}?error=${encodeURIComponent(error)}`
      : `${page(docId)}#speakers`,
  );
}

/** Saves the speakers' names and who said each part. */
export async function saveSpeakersAction(
  docId: string,
  input: unknown,
): Promise<{ error?: string }> {
  const ctx = await requireUnlocked();
  const parsed = speakerEditSchema.safeParse(input);
  if (!parsed.success) return { error: friendlyError(parsed.error) };
  try {
    saveSpeakerEdit(ctx.database.db, docId, parsed.data);
  } catch (err) {
    return { error: friendlyError(err) };
  }
  revalidatePath(page(docId));
  return {};
}

/** Takes the labels off and puts back the text as imported. */
export async function clearSpeakersAction(docId: string): Promise<void> {
  const ctx = await requireUnlocked();
  clearSpeakers(ctx.database.db, docId);
  redirect(`${page(docId)}#speakers`);
}
