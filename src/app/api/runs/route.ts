import { z } from "zod";
import { appRuntime } from "@/lib/app/server";
import { sameOrigin } from "@/lib/app/same-origin";
import { listActiveRuns, markRunsSeen } from "@/lib/services/ai-runs";

/*
 * Background Claude runs for the header: GET lists running runs and finished
 * ones not yet seen; POST { seen: [ids] } dismisses notices. Reading uses
 * peek(), so the header's polling never counts as activity and the vault
 * still auto-locks when the user walks away.
 */

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

export function GET(request: Request): Response {
  if (!sameOrigin(request)) return new Response("Cross-site requests are not allowed.", { status: 403 });
  const ctx = appRuntime().peek();
  if (!ctx) return Response.json({ locked: true, runs: [] }, { headers: NO_STORE });
  return Response.json({ locked: false, runs: listActiveRuns(ctx.database.db) }, { headers: NO_STORE });
}

const seenSchema = z.object({ seen: z.array(z.string().uuid()).max(100) });

export async function POST(request: Request): Promise<Response> {
  if (!sameOrigin(request)) return new Response("Cross-site requests are not allowed.", { status: 403 });
  const ctx = appRuntime().peek();
  if (!ctx) return new Response("The vault is locked.", { status: 401 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return new Response("The request could not be read.", { status: 400 });
  }
  const parsed = seenSchema.safeParse(body);
  if (!parsed.success) return new Response("Send { seen: [run ids] }.", { status: 400 });
  return Response.json({ seen: markRunsSeen(ctx.database.db, parsed.data.seen) }, { headers: NO_STORE });
}
