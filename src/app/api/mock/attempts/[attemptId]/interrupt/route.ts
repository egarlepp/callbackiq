import { appConfig, appRuntime, claudeClient, friendlyError, withSpeechRunLog } from "@/lib/app/server";
import { sameOrigin } from "@/lib/app/same-origin";
import { considerCutIn } from "@/lib/services/mock";
import { audioExtension, MAX_AUDIO_BYTES } from "@/lib/services/practice";
import { getSpeechModelFor } from "@/lib/services/settings";
import { createTranscriber } from "@/lib/speech/adapter";
import { transcribeSoFar } from "@/lib/speech/so-far";
import { VaultError } from "@/lib/vault/errors";

/*
 * Asked once during an answer to a tough interviewer: the recording so far is
 * turned into text on this computer, then the AI decides whether to cut in.
 * Nothing here is kept: the finished answer is uploaded and saved as usual.
 * Any trouble means no interruption, never an error in the middle of an answer.
 */

export const dynamic = "force-dynamic";

const none = () => Response.json({ line: null });
const seconds = (v: FormDataEntryValue | null) => {
  const n = typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) && n > 0 ? Math.min(n, 3_600) : null;
};

export async function POST(request: Request, { params }: { params: Promise<{ attemptId: string }> }): Promise<Response> {
  if (!sameOrigin(request)) return Response.json({ error: "Cross-site uploads are not allowed." }, { status: 403 });
  const { attemptId } = await params;
  let ctx;
  try {
    ctx = appRuntime().require();
  } catch (err) {
    return Response.json({ error: friendlyError(err instanceof VaultError ? err : new VaultError("LOCKED", "The vault is locked")) }, { status: 401 });
  }
  if (Number(request.headers.get("content-length") ?? "0") > MAX_AUDIO_BYTES + 1024 * 1024) return none();
  try {
    const client = await claudeClient();
    if (!client) return none();
    const form = await request.formData();
    const spoken = seconds(form.get("seconds"));
    const limit = seconds(form.get("limitSeconds"));
    if (!spoken || !limit) return none();
    const captions = form.get("captions");
    const audio = form.get("audio");
    const config = appConfig();
    const transcriber = await createTranscriber(config.speech, getSpeechModelFor(ctx.database.db, "practice"));
    let soFar = typeof captions === "string" ? captions.slice(0, 20_000) : "";
    const ext = audio instanceof File ? audioExtension(audio.type, audio.name) : null;
    if (transcriber && audio instanceof File && ext && audio.size > 0 && audio.size <= MAX_AUDIO_BYTES) {
      soFar = await transcribeSoFar(config.dataDir, withSpeechRunLog(transcriber, "mock-check"), Buffer.from(await audio.arrayBuffer()), ext);
    }
    return Response.json({ line: await considerCutIn(ctx, client, attemptId, soFar, { seconds: spoken, limitSeconds: limit }) });
  } catch (err) {
    console.warn(`[mock] no interruption: ${err instanceof Error ? err.name : "error"}`);
    return none();
  }
}
