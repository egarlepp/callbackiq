"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "@/lib/app/fresh-redirect";
import { appConfig, claudeClient, friendlyError, requireUnlocked, withSpeechRunLog } from "@/lib/app/server";
import { startBackgroundRun } from "@/lib/app/background-runs";
import { speakerLabelRun } from "@/lib/app/speaker-run";
import { sectionsRun } from "@/lib/app/sections-run";
import {
  applyNamedLines,
  canLabelFromAudio,
  clearSpeakers,
  labelTranscriptSpeakers,
  saveSpeakerEdit,
  speakerEditSchema,
  startManualSpeakers,
} from "@/lib/services/speakers";
import { measureSpeakerAudio, notSeparableMessage, separateTranscriptVoices, voicesNotUsableMessage } from "@/lib/services/speaker-audio";
import { fixTranscriptWords } from "@/lib/services/word-fixes";
import { labelMessage } from "@/lib/app/speaker-run";
import { getSpeechModelFor } from "@/lib/services/settings";
import { timeTranscriptFromRecording } from "@/lib/services/transcript-times";
import { documentLabel } from "@/lib/app/run-labels";
import { createTranscriber } from "@/lib/speech/adapter";

const page = (docId: string) => `/sources/${docId}`;

/** Labels who said what, in the background: from the recording when it can tell the voices apart, with Claude when there is a key. */
export async function labelSpeakersAction(docId: string): Promise<void> {
  const ctx = await requireUnlocked();
  const client = await claudeClient();
  if (!client && !canLabelFromAudio(ctx.database.db, docId)) redirect(`${page(docId)}?error=NO_API_KEY`);
  startBackgroundRun(ctx, ...speakerLabelRun(ctx.database.db, client, docId));
  redirect(`${page(docId)}#speakers`);
}

/**
 * Measures each word's loudness in the stored recording (on this computer),
 * then labels the speakers from it, with Claude naming them when there is a
 * key. For recordings imported before the import measured loudness.
 */
export async function speakersFromRecordingAction(docId: string): Promise<void> {
  const ctx = await requireUnlocked();
  const config = appConfig();
  const db = ctx.database.db;
  const client = await claudeClient();
  startBackgroundRun(
    ctx,
    {
      feature: "speaker-audio",
      key: `label-speakers:${docId}`,
      label: `Speakers from the recording: ${documentLabel(db, docId)}`,
      href: page(docId),
    },
    async () => {
      const fit = await measureSpeakerAudio(ctx, config.dataDir, config.speech.ffmpeg, docId);
      if (!fit.separable) return { message: notSeparableMessage(fit), href: `${page(docId)}#speakers` };
      const outcome = await labelTranscriptSpeakers(db, client, docId);
      return { message: labelMessage(outcome), href: `${page(docId)}#speakers` };
    },
  );
  redirect(`${page(docId)}#speakers`);
}

/** Uses the names the imported transcript already has on its lines. */
export async function namedLinesAction(docId: string): Promise<void> {
  const ctx = await requireUnlocked();
  let error: string | null = null;
  try {
    applyNamedLines(ctx.database.db, docId);
  } catch (err) {
    error = friendlyError(err);
  }
  redirect(
    error
      ? `${page(docId)}?error=${encodeURIComponent(error)}`
      : `${page(docId)}#speakers`,
  );
}

/**
 * Separates the two voices in the stored recording (on this computer, in the
 * background), then labels the speakers again with the voices as a second
 * signal beside loudness.
 */
export async function voicesFromRecordingAction(docId: string): Promise<void> {
  const ctx = await requireUnlocked();
  const config = appConfig();
  const db = ctx.database.db;
  const client = await claudeClient();
  startBackgroundRun(
    ctx,
    {
      feature: "speaker-voices",
      key: `label-speakers:${docId}`,
      label: `Voices from the recording: ${documentLabel(db, docId)}`,
      href: page(docId),
    },
    async () => {
      const fit = await separateTranscriptVoices(ctx, config.dataDir, config.speech.ffmpeg, docId);
      if (!fit.usable) return { message: voicesNotUsableMessage(fit), href: `${page(docId)}#speakers` };
      const outcome = await labelTranscriptSpeakers(db, client, docId);
      return { message: `Voices separated. ${labelMessage(outcome)}`, href: `${page(docId)}#speakers` };
    },
  );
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
): Promise<{ error?: string; learned?: number }> {
  const ctx = await requireUnlocked();
  const parsed = speakerEditSchema.safeParse(input);
  if (!parsed.success) return { error: friendlyError(parsed.error) };
  let learned: number;
  try {
    learned = saveSpeakerEdit(ctx.database.db, docId, parsed.data);
  } catch (err) {
    return { error: friendlyError(err) };
  }
  revalidatePath(page(docId));
  return { learned };
}

/** Puts the user's word-fix list into this transcript's words. */
export async function fixWordsAction(docId: string): Promise<void> {
  const ctx = await requireUnlocked();
  let fixed: number;
  try {
    fixed = fixTranscriptWords(ctx.database.db, docId).reduce((sum, a) => sum + a.count, 0);
  } catch (err) {
    redirect(`${page(docId)}?error=${encodeURIComponent(friendlyError(err))}#speakers`);
  }
  redirect(`${page(docId)}?fixed=${fixed}#speakers`);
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
  const transcriber = withSpeechRunLog(await createTranscriber(config.speech, getSpeechModelFor(db, "transcript-times")), "transcript-times");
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
          : "Times saved from the recording. They show once the speakers are labeled.",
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
