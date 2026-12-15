import { appRuntime } from "@/lib/app/server";
import { sameOrigin } from "@/lib/app/same-origin";
import { readOriginal } from "@/lib/services/cheat-sheets";

/*
 * Serves a cheat sheet's original file (the one it was attached or imported
 * from), decrypted in memory, so it can be viewed as it was made.
 *
 * An HTML sheet is someone's own page and may carry scripts, so it is served
 * under a sandboxing Content-Security-Policy: no scripts, no forms, no
 * network except web fonts and inline styles. Markdown, text and JSON are
 * served as plain text. ?download=1 saves the file instead.
 */

export const dynamic = "force-dynamic";

const HTML_POLICY = [
  "sandbox",
  "default-src 'none'",
  "style-src 'unsafe-inline' https://fonts.googleapis.com",
  "font-src https://fonts.gstatic.com data:",
  "img-src data:",
].join("; ");

export async function GET(request: Request, { params }: { params: Promise<{ sheetId: string }> }): Promise<Response> {
  if (!sameOrigin(request)) return new Response("Cross-site requests are not allowed.", { status: 403 });
  const { sheetId } = await params;
  const runtime = appRuntime();
  if ((await runtime.status()) !== "unlocked") return new Response("The vault is locked.", { status: 401 });
  const file = await readOriginal(runtime.require(), sheetId);
  if (!file) return new Response("Not found.", { status: 404 });
  const download = new URL(request.url).searchParams.get("download") === "1";
  const ascii = file.name.replace(/[^\x20-\x7E]/g, "_").replace(/["\\]/g, "_");
  const isHtml = file.mimeType === "text/html";
  const isPdf = file.mimeType === "application/pdf";
  const headers: Record<string, string> = {
    "Content-Type": download ? file.mimeType : isHtml ? "text/html; charset=utf-8" : isPdf ? "application/pdf" : "text/plain; charset=utf-8",
    "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.name)}`,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  };
  if (isHtml) headers["Content-Security-Policy"] = HTML_POLICY;
  return new Response(new Uint8Array(file.data), { headers });
}
