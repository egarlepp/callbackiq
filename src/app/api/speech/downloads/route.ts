import { appRuntime } from "@/lib/app/server";
import { sameOrigin } from "@/lib/app/same-origin";
import { speechDownloadProgress } from "@/lib/speech/downloads";

/*
 * Settings > Speech > Download a model polls this for the bytes received so
 * far. Reading uses peek(), so polling never counts as activity and the vault
 * still auto-locks. Only model ids and byte counts are returned.
 */

export const dynamic = "force-dynamic";

export function GET(request: Request): Response {
  if (!sameOrigin(request)) return new Response("Cross-site requests are not allowed.", { status: 403 });
  if (!appRuntime().peek()) return Response.json({ locked: true, downloads: [] }, { headers: { "Cache-Control": "no-store" } });
  return Response.json({ locked: false, downloads: speechDownloadProgress() }, { headers: { "Cache-Control": "no-store" } });
}
