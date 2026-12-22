import { appRuntime } from "@/lib/app/server";
import { sameOrigin } from "@/lib/app/same-origin";
import { jobImportText } from "@/lib/services/jobs";

/*
 * The words of a transcript or notes imported for a job, for reading on its
 * Artifacts tab. Only this app's own pages may ask, and only for an import
 * that belongs to the job in the path.
 */

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ roleId: string; docId: string }> }): Promise<Response> {
  if (!sameOrigin(request)) return new Response("Cross-site requests are not allowed.", { status: 403 });
  const { roleId, docId } = await params;
  const runtime = appRuntime();
  if ((await runtime.status()) !== "unlocked") return new Response("The vault is locked.", { status: 401 });
  const text = jobImportText(runtime.require().database.db, roleId, docId);
  if (!text) return new Response("Not found.", { status: 404 });
  return new Response(text, {
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
}
