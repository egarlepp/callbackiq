import { appRuntime } from "@/lib/app/server";
import { sameOrigin } from "@/lib/app/same-origin";
import { jobDescriptionMarkdown } from "@/lib/services/targeting";

/*
 * Downloads a job's description as a Markdown (.md) file, decrypted in
 * memory. The posting is stored as Markdown when it is added, so this is
 * always the organized version, whatever format was uploaded.
 */

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ roleId: string }> }): Promise<Response> {
  if (!sameOrigin(request)) return new Response("Cross-site requests are not allowed.", { status: 403 });
  const { roleId } = await params;
  const runtime = appRuntime();
  if ((await runtime.status()) !== "unlocked") return new Response("The vault is locked.", { status: 401 });
  const doc = jobDescriptionMarkdown(runtime.require().database.db, roleId);
  if (!doc) return new Response("Not found.", { status: 404 });
  const ascii = doc.fileName.replace(/[^\x20-\x7E]/g, "_").replace(/["\\]/g, "_");
  return new Response(doc.markdown, {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Content-Disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(doc.fileName)}`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
