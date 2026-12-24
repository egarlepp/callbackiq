import { z } from "zod";
import { sameOrigin } from "@/lib/app/same-origin";
import { appRuntime } from "@/lib/app/server";
import { SEARCH_GROUPS } from "@/lib/search/groups";
import { SEARCH_MAX } from "@/lib/search/query";
import { searchEverything } from "@/lib/services/search";

/*
 * Search everywhere, for the header's search box. A POST although it only
 * reads: the words searched for then stay out of addresses, which end up in
 * browser history and the terminal's request log.
 */

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

const bodySchema = z.object({ q: z.string().max(SEARCH_MAX), group: z.enum(SEARCH_GROUPS).optional() });

export async function POST(request: Request): Promise<Response> {
  if (!sameOrigin(request)) return new Response("Cross-site requests are not allowed.", { status: 403 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return new Response("The request could not be read.", { status: 400 });
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return new Response("Send { q, group? }.", { status: 400 });
  const runtime = appRuntime();
  if (!runtime.peek()) return new Response("The vault is locked.", { status: 401 });
  // Someone is typing, so unlike the header's polling this counts as activity.
  return Response.json(searchEverything(runtime.require().database, parsed.data), { headers: NO_STORE });
}
