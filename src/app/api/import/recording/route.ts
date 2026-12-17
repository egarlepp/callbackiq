import { appConfig, appRuntime, claudeClient, friendlyError, withSpeechRunLog } from "@/lib/app/server";
import { startBackgroundRun } from "@/lib/app/background-runs";
import { speakerLabelRun } from "@/lib/app/speaker-run";
import { canLabelFromAudio } from "@/lib/services/speakers";
import { sameOrigin } from "@/lib/app/same-origin";
import { extractOptionsFromForm } from "@/lib/ingest/extract-options";
import { InterviewLinkError, interviewLinkFromForm } from "@/lib/services/interview-link";
import { importRecording, MAX_RECORDING_BYTES, RecordingImportError, recordingMetaSchema } from "@/lib/services/recording-import";
import { getSpeechModelFor } from "@/lib/services/settings";
import { createTranscriber } from "@/lib/speech/adapter";
import { VaultError } from "@/lib/vault/errors";
import { ZodError } from "zod";

/*
 * Receives a whole recorded interview. A route handler rather than a server
 * action, because recordings are far larger than the server-action body limit.
 * The request stays open while the recording is transcribed on this computer.
 */

export const dynamic = "force-dynamic";

const json = (status: number, body: Record<string, unknown>) => Response.json(body, { status });
const field = (form: FormData, key: string): string | null => {
  const v = form.get(key);
  return typeof v === "string" && v.trim() ? v.trim() : null;
};

export async function POST(request: Request): Promise<Response> {
  if (!sameOrigin(request)) return json(403, { error: "Cross-site uploads are not allowed." });
  let ctx;
  try {
    ctx = appRuntime().require();
  } catch (err) {
    return json(401, { error: friendlyError(err instanceof VaultError ? err : new VaultError("LOCKED", "The vault is locked")) });
  }
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_RECORDING_BYTES + 1024 * 1024) return json(413, { error: friendlyError(new RecordingImportError("AUDIO_TOO_LARGE")) });

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return json(400, { error: "The upload could not be read." });
  }
  const audio = form.get("audio");
  if (!(audio instanceof File)) return json(400, { error: friendlyError(new RecordingImportError("AUDIO_EMPTY")) });
  if (audio.size > MAX_RECORDING_BYTES) return json(413, { error: friendlyError(new RecordingImportError("AUDIO_TOO_LARGE")) });

  const meta = recordingMetaSchema.safeParse({
    title: field(form, "title") ?? audio.name.replace(/\.[^.]+$/, ""),
    roleId: field(form, "roleId"),
    ...interviewLinkFromForm(form),
    extractPicks: extractOptionsFromForm(form),
    interviewDate: field(form, "interviewDate"),
    consentConfirmed: form.get("consent") === "on",
  });
  if (!meta.success) return json(400, { error: friendlyError(meta.error) });

  try {
    const config = appConfig();
    const transcriber = withSpeechRunLog(await createTranscriber(config.speech, getSpeechModelFor(ctx.database.db, "recording-import")), "recording-import");
    const result = await importRecording(ctx, config.dataDir, transcriber, {
      audio: Buffer.from(await audio.arrayBuffer()),
      mimeType: audio.type,
      fileName: audio.name,
      meta: meta.data,
    }, { ffmpeg: config.speech.ffmpeg });
    // Speaker labels run in the background, so the import answers as soon as the transcript is saved.
    // The recording's loudness labels them on its own when it can tell the voices apart; Claude names them when there is a key.
    if (form.get("labelSpeakers") === "on") {
      const client = await claudeClient();
      if (client || canLabelFromAudio(ctx.database.db, result.docId))
        startBackgroundRun(ctx, ...speakerLabelRun(ctx.database.db, client, result.docId));
    }
    return json(200, { docId: result.docId });
  } catch (err) {
    if (err instanceof RecordingImportError) return json(err.code === "TRANSCRIPTION_FAILED" ? 502 : 400, { error: err.message });
    if (err instanceof ZodError || err instanceof InterviewLinkError) return json(400, { error: friendlyError(err) });
    return json(500, { error: friendlyError(err) });
  }
}
