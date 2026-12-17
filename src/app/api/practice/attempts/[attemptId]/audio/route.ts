import { appConfig, appRuntime, friendlyError, withSpeechRunLog } from "@/lib/app/server";
import { MAX_AUDIO_BYTES, attachRecording, PracticeError } from "@/lib/services/practice";
import { getSpeechModelFor } from "@/lib/services/settings";
import { createTranscriber } from "@/lib/speech/adapter";
import { VaultError } from "@/lib/vault/errors";
import { sameOrigin } from "@/lib/app/same-origin";

/*
 * Receives one recorded or imported answer. A route handler rather than a
 * server action, because recordings can exceed the server-action body limit.
 * The app binds to 127.0.0.1 only; this still refuses cross-site requests.
 */

export const dynamic = "force-dynamic";

const json = (status: number, body: Record<string, unknown>) => Response.json(body, { status });

export async function POST(request: Request, { params }: { params: Promise<{ attemptId: string }> }): Promise<Response> {
  if (!sameOrigin(request)) return json(403, { error: "Cross-site uploads are not allowed." });
  const { attemptId } = await params;
  const runtime = appRuntime();
  let ctx;
  try {
    ctx = runtime.require();
  } catch (err) {
    return json(401, { error: friendlyError(err instanceof VaultError ? err : new VaultError("LOCKED", "The vault is locked")) });
  }

  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_AUDIO_BYTES + 1024 * 1024) return json(413, { error: friendlyError(new PracticeError("AUDIO_TOO_LARGE")) });

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return json(400, { error: "The upload could not be read." });
  }
  const audio = form.get("audio");
  if (!(audio instanceof File)) return json(400, { error: friendlyError(new PracticeError("AUDIO_EMPTY")) });
  if (audio.size > MAX_AUDIO_BYTES) return json(413, { error: friendlyError(new PracticeError("AUDIO_TOO_LARGE")) });
  const duration = Number(form.get("durationSeconds"));
  const captions = form.get("captions");

  try {
    const config = appConfig();
    const result = await attachRecording(ctx, config.dataDir, withSpeechRunLog(await createTranscriber(config.speech, getSpeechModelFor(ctx.database.db, "practice")), "practice"), attemptId, {
      audio: Buffer.from(await audio.arrayBuffer()),
      mimeType: audio.type,
      fileName: audio.name,
      clientDurationSeconds: Number.isFinite(duration) && duration > 0 ? duration : null,
      captions: typeof captions === "string" ? captions.slice(0, 20_000) : null,
    });
    return json(200, { ...result });
  } catch (err) {
    const status = err instanceof PracticeError ? (err.code === "TRANSCRIPTION_FAILED" ? 502 : 400) : 500;
    return json(status, { error: friendlyError(err) });
  }
}
