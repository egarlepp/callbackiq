import { appRuntime } from "@/lib/app/server";
import { sameOrigin } from "@/lib/app/same-origin";
import { jobDownload } from "@/lib/services/jobs";

/*
 * Downloads a job's file (cover letter, job description or other upload),
 * decrypted in memory. Only files that belong to the job in the path are
 * served, and only to this app's own pages.
 */

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ roleId: string; fileId: string }> }): Promise<Response> {
  if (!sameOrigin(request)) return new Response("Cross-site requests are not allowed.", { status: 403 });
  const { roleId, fileId } = await params;
  const runtime = appRuntime();
  if ((await runtime.status()) !== "unlocked") return new Response("The vault is locked.", { status: 401 });
  const ctx = runtime.require();
  const file = jobDownload(ctx.database.db, roleId, fileId);
  if (!file) return new Response("Not found.", { status: 404 });
  const body = await ctx.files.read(file.fileId);
  const ascii = file.name.replace(/[^\x20-\x7E]/g, "_").replace(/["\\]/g, "_");
  return new Response(new Uint8Array(body), {
    headers: {
      "Content-Type": file.mimeType,
      "Content-Disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
