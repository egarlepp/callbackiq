import { appConfig, appRuntime, friendlyError, withSpeechRunLog } from "@/lib/app/server";
import { sameOrigin } from "@/lib/app/same-origin";
import { MAX_RECORDING_BYTES } from "@/lib/services/recording-import";
import { listSpeechModels } from "@/lib/services/settings";
import {
  COMPARE_CLIP_SECONDS,
  compareCandidates,
  compareSpeechModels,
  DEFAULT_COMPARE_CLIP,
  MAX_COMPARE_MODELS,
  type CompareClipSeconds,
} from "@/lib/speech/compare";
import { errorDetail } from "@/lib/speech/self-test";
import { VaultError } from "@/lib/vault/errors";

/*
 * Settings > Speech > Compare models. A route handler, not a server action,
 * because a recording is larger than the server-action body limit. The answer
 * streams one JSON line per model as each finishes, then {"done":true}.
 * Only the speech run log keeps a line per model; the clip lives in the vault's temp folder for the run.
 */

export const dynamic = "force-dynamic";

const json = (status: number, body: Record<string, unknown>) => Response.json(body, { status });

const AUDIO_EXTENSIONS = new Set([".wav", ".mp3", ".m4a", ".mp4", ".webm", ".ogg", ".oga", ".opus", ".flac", ".aac", ".mov", ".mkv"]);

export async function POST(request: Request): Promise<Response> {
  if (!sameOrigin(request)) return json(403, { error: "Cross-site uploads are not allowed." });
  try {
    appRuntime().require();
  } catch (err) {
    return json(401, { error: friendlyError(err instanceof VaultError ? err : new VaultError("LOCKED", "The vault is locked")) });
  }
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_RECORDING_BYTES + 1024 * 1024) return json(413, { error: "That recording is too large (300 MB at most)." });

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return json(400, { error: "The upload could not be read." });
  }
  const audio = form.get("audio");
  if (!(audio instanceof File) || audio.size === 0) return json(400, { error: "Choose a recording to compare on." });
  if (audio.size > MAX_RECORDING_BYTES) return json(413, { error: "That recording is too large (300 MB at most)." });
  const extension = (/\.[a-z0-9]{1,8}$/i.exec(audio.name)?.[0] ?? "").toLowerCase();
  if (!AUDIO_EXTENSIONS.has(extension)) return json(400, { error: "That file type is not supported. Use an audio or video file such as .m4a, .mp3, .wav or .mp4." });

  const picked = form.getAll("model").filter((v): v is string => typeof v === "string" && v !== "");
  if (picked.length < 1) return json(400, { error: "Tick at least one model to run." });
  if (new Set(picked).size > MAX_COMPARE_MODELS) return json(400, { error: `Tick at most ${MAX_COMPARE_MODELS} models at a time.` });

  const clipRaw = Number(form.get("clipSeconds"));
  const clipSeconds: CompareClipSeconds = (COMPARE_CLIP_SECONDS as readonly number[]).includes(clipRaw) ? (clipRaw as CompareClipSeconds) : DEFAULT_COMPARE_CLIP;
  const referenceRaw = form.get("reference");
  const reference = typeof referenceRaw === "string" && referenceRaw.trim() ? referenceRaw.trim().slice(0, 100_000) : null;

  const config = appConfig().speech;
  const { candidates, unknown } = compareCandidates(config, picked, await listSpeechModels(config));
  if (unknown.length > 0) return json(400, { error: "A ticked model is no longer on this computer. Reload the page and pick again." });

  const bytes = Buffer.from(await audio.arrayBuffer());
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (line: Record<string, unknown>) => {
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(line)}\n`));
        } catch {
          // The page went away; the run stops before the next model.
        }
      };
      send({ started: true, models: candidates.length, clipSeconds });
      try {
        await compareSpeechModels(config, { bytes, extension }, candidates.map((c) => ({ ...c, transcriber: withSpeechRunLog(c.transcriber, "compare") })), {
          clipSeconds,
          reference,
          signal: request.signal,
          onResult: (result) => send({ result }),
        });
        send({ done: true });
      } catch (err) {
        send({ error: `The clip could not be prepared: ${errorDetail(err)}` });
      } finally {
        try {
          controller.close();
        } catch {
          // Already closed because the page went away.
        }
      }
    },
  });
  return new Response(stream, { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" } });
}
