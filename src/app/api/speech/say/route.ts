import { z } from "zod";
import { appConfig, appRuntime, friendlyError } from "@/lib/app/server";
import { sameOrigin } from "@/lib/app/same-origin";
import { getInterviewerVoice } from "@/lib/services/settings";
import { INTERVIEWER_VOICES, InterviewerVoiceError, localVoiceEngine } from "@/lib/speech/interviewer-voice";
import { VaultError } from "@/lib/vault/errors";

/*
 * Says one line in the interviewer's voice, made on this computer. The audio
 * goes straight back to the page and is never stored. Any failure is an error
 * status, and the page falls back to the browser's own voice.
 */

export const dynamic = "force-dynamic";

const json = (status: number, error: string) => Response.json({ error }, { status });
const bodySchema = z.object({
  text: z.string().trim().min(1).max(4_000),
  /** Settings' Listen button tries a voice before it is saved. */
  voice: z.number().int().min(0).max(INTERVIEWER_VOICES.length - 1).optional(),
});

export async function POST(request: Request): Promise<Response> {
  if (!sameOrigin(request)) return json(403, "Cross-site requests are not allowed.");
  let ctx;
  try {
    ctx = appRuntime().require();
  } catch (err) {
    return json(401, friendlyError(err instanceof VaultError ? err : new VaultError("LOCKED", "The vault is locked")));
  }
  const body = bodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return json(400, "There is nothing to say.");
  try {
    const voice = body.data.voice ?? getInterviewerVoice(ctx.database.db).voice;
    const { audio, mimeType } = await localVoiceEngine(appConfig().dataDir).say(body.data.text, voice);
    return new Response(new Uint8Array(audio), { headers: { "Content-Type": mimeType, "Cache-Control": "no-store" } });
  } catch (err) {
    if (err instanceof InterviewerVoiceError) return json(503, err.message);
    return json(500, friendlyError(err));
  }
}
