import { appRuntime } from "@/lib/app/server";
import { sameOrigin } from "@/lib/app/same-origin";
import { profilePhotoFile } from "@/lib/services/user-profile";

/*
 * Your profile photo, decrypted in memory and served only to this app's own
 * pages. It is never cached on disk by the browser and never sent to Claude.
 */

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  if (!sameOrigin(request)) return new Response("Cross-site requests are not allowed.", { status: 403 });
  const runtime = appRuntime();
  if ((await runtime.status()) !== "unlocked") return new Response("The vault is locked.", { status: 401 });
  const ctx = runtime.require();
  const file = profilePhotoFile(ctx.database.db);
  if (!file) return new Response("Not found.", { status: 404 });
  const body = await ctx.files.read(file.fileId);
  return new Response(new Uint8Array(body), {
    headers: {
      "Content-Type": file.mimeType,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
    },
  });
}
