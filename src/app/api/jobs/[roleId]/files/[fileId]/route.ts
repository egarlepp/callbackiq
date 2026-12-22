import { HTML_POLICY, inlineFile } from "@/lib/app/inline-file";
import { appRuntime } from "@/lib/app/server";
import { sameOrigin } from "@/lib/app/same-origin";
import { jobDownload, jobFileText } from "@/lib/services/jobs";

/*
 * Serves a job's file (cover letter, job description, the CV sent for it or
 * another upload), decrypted in memory. Only files that belong to the job in
 * the path are served, and only to this app's own pages. PDFs and pictures
 * open in the page, HTML opens sandboxed with its scripts off, and any other
 * type is a download. ?download=1 always saves the file; ?text=1 returns the
 * text read from it.
 */

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ roleId: string; fileId: string }> }): Promise<Response> {
  if (!sameOrigin(request)) return new Response("Cross-site requests are not allowed.", { status: 403 });
  const { roleId, fileId } = await params;
  const runtime = appRuntime();
  if ((await runtime.status()) !== "unlocked") return new Response("The vault is locked.", { status: 401 });
  const ctx = runtime.require();
  const query = new URL(request.url).searchParams;
  if (query.get("text") === "1") {
    const text = jobFileText(ctx.database.db, roleId, fileId);
    if (text === null) return new Response("Not found.", { status: 404 });
    return new Response(text, {
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
    });
  }
  const file = jobDownload(ctx.database.db, roleId, fileId);
  if (!file) return new Response("Not found.", { status: 404 });
  const inline = query.get("download") === "1" ? null : inlineFile(file.name);
  const body = await ctx.files.read(file.fileId);
  const ascii = file.name.replace(/[^\x20-\x7E]/g, "_").replace(/["\\]/g, "_");
  const headers: Record<string, string> = {
    "Content-Type": inline?.contentType ?? file.mimeType,
    "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.name)}`,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  };
  if (inline?.view === "html") headers["Content-Security-Policy"] = HTML_POLICY;
  return new Response(new Uint8Array(body), { headers });
}
