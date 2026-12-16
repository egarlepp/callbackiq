"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "@/lib/app/fresh-redirect";
import { appConfig, claudeClient, friendlyError, requireUnlocked } from "@/lib/app/server";
import { startBackgroundRun } from "@/lib/app/background-runs";
import { speakerLabelRun } from "@/lib/app/speaker-run";
import { sectionsRun } from "@/lib/app/sections-run";
import {
  clearSpeakers,
  saveSpeakerEdit,
  speakerEditSchema,
  startManualSpeakers,
} from "@/lib/services/speakers";
import { getSpeechModelFor } from "@/lib/services/settings";
import { timeTranscriptFromRecording } from "@/lib/services/transcript-times";
import { documentLabel } from "@/lib/app/run-labels";
import { createTranscriber } from "@/lib/speech/adapter";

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

/** Reads the stored recording again on this computer for when each part was said, in the background. */
export async function timesFromRecordingAction(docId: string): Promise<void> {
  const ctx = await requireUnlocked();
  const config = appConfig();
  const db = ctx.database.db;
  const transcriber = await createTranscriber(config.speech, getSpeechModelFor(db, "transcript-times"));
  startBackgroundRun(
    ctx,
    {
      feature: "transcript-times",
      key: `transcript-times:${docId}`,
      label: `Times from the recording: ${documentLabel(db, docId)}`,
      href: page(docId),
    },
    async () => {
      const n = await timeTranscriptFromRecording(ctx, config.dataDir, transcriber, docId);
      return {
        message: n
          ? `Times added to ${n} ${n === 1 ? "part" : "parts"} from the recording.`
          : "Times saved from the recording. They show once the speakers are labelled.",
        href: `${page(docId)}#speakers`,
      };
    },
  );
  redirect(`${page(docId)}#speakers`);
}

/** Claude splits the call into its sections against the interview's run of show, in the background. */
export async function splitSectionsAction(docId: string, returnTo?: string): Promise<void> {
  const ctx = await requireUnlocked();
  const client = await claudeClient();
  const back = returnTo?.startsWith("/") && !returnTo.startsWith("//") ? returnTo : `${page(docId)}#sections`;
  if (!client) redirect(`${back.split("#")[0]}${back.includes("?") ? "&" : "?"}error=NO_API_KEY`);
  startBackgroundRun(ctx, ...sectionsRun(ctx.database.db, client, docId, back));
  redirect(back);
}
