import { appRuntime } from "@/lib/app/server";
import { sameOrigin } from "@/lib/app/same-origin";
import { packFile, packText } from "@/lib/services/company-pack";

/*
 * Serves a file from a company's interview pack, decrypted in memory, only to
 * this app's own pages. PDFs and pictures open in the page; any other type
 * is always a download, so an uploaded page or script never runs here.
 * ?download=1 saves the file instead; ?text=1 returns the item's readable text.
 */

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ companyId: string; itemId: string }> }): Promise<Response> {
  if (!sameOrigin(request)) return new Response("Cross-site requests are not allowed.", { status: 403 });
  const { companyId, itemId } = await params;
  const runtime = appRuntime();
  if ((await runtime.status()) !== "unlocked") return new Response("The vault is locked.", { status: 401 });
  const query = new URL(request.url).searchParams;
  if (query.get("text") === "1") {
    const text = packText(runtime.require().database.db, companyId, itemId);
    if (text === null) return new Response("Not found.", { status: 404 });
    return new Response(text, {
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
    });
  }
  const file = await packFile(runtime.require(), companyId, itemId);
  if (!file) return new Response("Not found.", { status: 404 });
  const inline = file.inline && query.get("download") !== "1";
  const ascii = file.name.replace(/[^\x20-\x7E]/g, "_").replace(/["\\]/g, "_");
  return new Response(new Uint8Array(file.data), {
    headers: {
      "Content-Type": file.mimeType,
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    },
  });
}
