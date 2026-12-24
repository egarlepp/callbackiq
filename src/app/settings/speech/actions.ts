"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "@/lib/app/fresh-redirect";
import { appConfig, friendlyError, requireUnlocked, withSpeechRunLog } from "@/lib/app/server";
import { getPickedSpeechModel, pickSpeechModel, pickSpeechUseModels, setInterviewerVoice } from "@/lib/services/settings";
import { SPEECH_USES, type SpeechUseModels } from "@/lib/speech/uses";
import { speechSelfTest, type SelfTestResult } from "@/lib/speech/self-test";
import { startBackgroundRun } from "@/lib/app/background-runs";
import { DEFAULT_INTERVIEWER_VOICE, downloadInterviewerVoice, INTERVIEWER_VOICE_MODEL, removeInterviewerVoice } from "@/lib/speech/interviewer-voice";
import { downloadVoiceModels, removeVoiceModels } from "@/lib/speech/voices";
import { cancelSpeechDownload, downloadSpeechModel, findSpeechDownload, removeSpeechModel } from "@/lib/speech/downloads";

/**
 * Settings > Speech > Models and where each is used: one save for the Default
 * column (name "model") and each use's column (name "use:<use>", "same"
 * follows the default). The default is checked first, so a bad pick there
 * leaves the uses as they were.
 */
export async function saveSpeechChoicesAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const raw = form.get("model");
  const choice = typeof raw === "string" && raw !== "" && raw !== "auto" ? raw : null;
  const picks: SpeechUseModels = {};
  for (const use of SPEECH_USES) {
    const v = form.get(`use:${use}`);
    if (typeof v === "string" && v !== "" && v !== "same") picks[use] = v;
  }
  try {
    const config = appConfig().speech;
    await pickSpeechModel(ctx.database.db, config, choice);
    await pickSpeechUseModels(ctx.database.db, config, picks);
  } catch (err) {
    redirect(`/settings/speech?error=${encodeURIComponent(friendlyError(err))}#uses`);
  }
  revalidatePath("/", "layout");
  redirect("/settings/speech?saved=1#uses");
}

/** Settings > Speech > Test: checks ffmpeg, the model, loading it and transcribing one second of silence. */
export async function testSpeechAction(
  _prev: SelfTestResult | null,
  _form: FormData,
): Promise<SelfTestResult> {
  const ctx = await requireUnlocked();
  return speechSelfTest(
    appConfig().speech,
    getPickedSpeechModel(ctx.database.db),
    (t) => withSpeechRunLog(t, "self-test"),
  );
}

/** Downloads the voice separation models, in the background. */
export async function downloadVoiceModelsAction(): Promise<void> {
  const ctx = await requireUnlocked();
  const { dataDir } = appConfig();
  startBackgroundRun(
    ctx,
    { feature: "voice-models", key: "voice-models", label: "Downloading the voice separation models", href: "/settings/speech#voices" },
    async () => {
      await downloadVoiceModels(dataDir);
      return { message: "Voice separation models downloaded and checked. Use Tell voices apart on a recorded interview.", href: "/settings/speech#voices" };
    },
  );
  redirect("/settings/speech#voices");
}

/** Deletes the voice separation models. Voices already separated stay on their transcripts. */
export async function removeVoiceModelsAction(): Promise<void> {
  await requireUnlocked();
  await removeVoiceModels(appConfig().dataDir);
  redirect("/settings/speech?voicesRemoved=1#voices");
}

/** Downloads the voice that reads mock and practice questions, in the background. */
export async function downloadInterviewerVoiceAction(): Promise<void> {
  const ctx = await requireUnlocked();
  const { dataDir } = appConfig();
  startBackgroundRun(
    ctx,
    { feature: "interviewer-voice", key: "interviewer-voice", label: `Downloading the interviewer voice (${INTERVIEWER_VOICE_MODEL.megabytes} MB)`, href: "/settings/speech#interviewer-voice" },
    async () => {
      await downloadInterviewerVoice(dataDir);
      return { message: "Interviewer voice downloaded and checked. Mock interviews and practice now use it.", href: "/settings/speech#interviewer-voice" };
    },
  );
  redirect("/settings/speech#interviewer-voice");
}

/** Saves which voice reads the questions. */
export async function saveInterviewerVoiceAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const picked = String(form.get("voice") ?? "");
  try {
    setInterviewerVoice(ctx.database.db, picked === "browser" ? { source: "browser", voice: DEFAULT_INTERVIEWER_VOICE } : { source: "natural", voice: picked });
  } catch (err) {
    redirect(`/settings/speech?error=${encodeURIComponent(friendlyError(err))}#interviewer-voice`);
  }
  redirect("/settings/speech?voiceSaved=1#interviewer-voice");
}

/** Deletes the downloaded voice; the browser's voice reads the questions again. */
export async function removeInterviewerVoiceAction(): Promise<void> {
  await requireUnlocked();
  await removeInterviewerVoice(appConfig().dataDir);
  redirect("/settings/speech#interviewer-voice");
}

function pickedDownload(form: FormData) {
  const raw = form.get("download");
  const d = typeof raw === "string" ? findSpeechDownload(raw) : undefined;
  if (!d) redirect(`/settings/speech?error=${encodeURIComponent("That model isn't in the download list.")}#download`);
  return d;
}

/** Downloads one listed speech-to-text model into the CallbackIQ models folder, in the background. */
export async function downloadSpeechModelAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const d = pickedDownload(form);
  const { dataDir } = appConfig();
  startBackgroundRun(
    ctx,
    { feature: "speech-model", key: `speech-model:${d.id}`, label: `Downloading ${d.label}`, href: "/settings/speech#download" },
    async () => {
      await downloadSpeechModel(dataDir, d.id);
      return { message: `${d.label} downloaded and checked. Pick it under Models and where each is used.`, href: "/settings/speech#download" };
    },
  );
  redirect("/settings/speech#download");
}

/** Stops a download that is running. The partial file is deleted. */
export async function cancelSpeechDownloadAction(form: FormData): Promise<void> {
  await requireUnlocked();
  cancelSpeechDownload(pickedDownload(form).id);
  redirect("/settings/speech#download");
}

/** Deletes a model this page downloaded. Models Handy downloaded are never touched. */
export async function removeSpeechModelAction(form: FormData): Promise<void> {
  await requireUnlocked();
  const d = pickedDownload(form);
  await removeSpeechModel(appConfig().dataDir, d.id);
  revalidatePath("/practice", "layout");
  redirect(`/settings/speech?modelRemoved=${encodeURIComponent(d.id)}#download`);
}
