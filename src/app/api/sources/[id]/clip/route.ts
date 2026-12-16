import { appConfig, appRuntime } from "@/lib/app/server";
import { sameOrigin } from "@/lib/app/same-origin";
import { transcriptClip } from "@/lib/services/speaker-audio";

/*
 * A few seconds of a transcript's recording, so the user can hear who said a
 * line marked to check. Decoded on this computer and served only to this
 * app's own pages; nothing is kept.
 */

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  if (!sameOrigin(request)) return new Response("Cross-site requests are not allowed.", { status: 403 });
  const { id } = await params;
  const url = new URL(request.url);
  const at = Number(url.searchParams.get("at"));
  const length = Number(url.searchParams.get("ms") ?? "");
  if (!Number.isFinite(at) || at < 0 || at > 24 * 3_600_000) return new Response("Give the time to play from.", { status: 400 });
  const runtime = appRuntime();
  if ((await runtime.status()) !== "unlocked") return new Response("The vault is locked.", { status: 401 });
  const ctx = runtime.require();
  const config = appConfig();
  let clip: Buffer | null;
  try {
    clip = await transcriptClip(ctx, config.dataDir, config.speech.ffmpeg, id, at, Number.isFinite(length) && length > 0 ? length : undefined);
  } catch {
    return new Response("The recording could not be read. Check that ffmpeg is installed (Settings, Speech).", { status: 502 });
  }
  if (!clip) return new Response("Not found.", { status: 404 });
  return new Response(new Uint8Array(clip), {
    headers: {
      "Content-Type": "audio/wav",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
