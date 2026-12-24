import { appConfig, appRuntime, friendlyError, withSpeechRunLog } from "@/lib/app/server";
import { sameOrigin } from "@/lib/app/same-origin";
import { NegotiationError, requireYourTurn } from "@/lib/services/negotiation";
import { audioExtension, MAX_AUDIO_BYTES, PracticeError } from "@/lib/services/practice";
import { getSpeechModelFor } from "@/lib/services/settings";
import { createTranscriber } from "@/lib/speech/adapter";
import { transcribeSoFar } from "@/lib/speech/so-far";
import { VaultError } from "@/lib/vault/errors";

/*
 * Turns one spoken reply in a negotiation practice into text, on this
 * computer. The recording is not kept: people say pay figures out loud here,
 * and the text is all the practice needs.
 */

export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ practiceId: string }> }): Promise<Response> {
  if (!sameOrigin(request)) return Response.json({ error: "Cross-site uploads are not allowed." }, { status: 403 });
  const { practiceId } = await params;
  let ctx;
  try {
    ctx = appRuntime().require();
  } catch (err) {
    return Response.json({ error: friendlyError(err instanceof VaultError ? err : new VaultError("LOCKED", "The vault is locked")) }, { status: 401 });
  }
  try {
    requireYourTurn(ctx.database.db, practiceId);
    if (Number(request.headers.get("content-length") ?? "0") > MAX_AUDIO_BYTES + 1024 * 1024) throw new PracticeError("AUDIO_TOO_LARGE");
    const audio = (await request.formData()).get("audio");
    if (!(audio instanceof File) || audio.size === 0) throw new PracticeError("AUDIO_EMPTY");
    if (audio.size > MAX_AUDIO_BYTES) throw new PracticeError("AUDIO_TOO_LARGE");
    const ext = audioExtension(audio.type, audio.name);
    if (!ext) throw new PracticeError("AUDIO_TYPE");
    const config = appConfig();
    const transcriber = await createTranscriber(config.speech, getSpeechModelFor(ctx.database.db, "practice"));
    if (!transcriber) throw new NegotiationError("NO_SPEECH_MODEL");
    const transcript = await transcribeSoFar(config.dataDir, withSpeechRunLog(transcriber, "negotiation"), Buffer.from(await audio.arrayBuffer()), ext);
    return Response.json({ transcript, source: "whisper" });
  } catch (err) {
    const known = err instanceof NegotiationError || err instanceof PracticeError;
    if (!known) console.warn(`[negotiation] transcription failed: ${err instanceof Error ? err.name : "error"}`);
    return Response.json({ error: (known ? err : new NegotiationError("AUDIO")).message }, { status: 400 });
  }
}
