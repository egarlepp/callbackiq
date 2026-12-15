import { z } from "zod";
import { appRuntime } from "@/lib/app/server";
import { sameOrigin } from "@/lib/app/same-origin";
import { addDismissed, DEBRIEF_DISMISS_COOKIE, debriefsToAsk, parseDismissed } from "@/lib/services/finished-interviews";

/*
 * The "How did it go?" banner. GET lists interviews that are over and still
 * have no debrief; POST { notNow: roundId } stops asking about one (kept in a
 * cookie). Reading uses peek(), so the banner's polling never counts as
 * activity and the vault still auto-locks.
 */

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

function cookieValue(request: Request): string | undefined {
  const header = request.headers.get("cookie") ?? "";
  for (const part of header.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === DEBRIEF_DISMISS_COOKIE) return decodeURIComponent(rest.join("="));
  }
  return undefined;
}

export function GET(request: Request): Response {
  if (!sameOrigin(request)) return new Response("Cross-site requests are not allowed.", { status: 403 });
  const ctx = appRuntime().peek();
  if (!ctx) return Response.json({ locked: true, finished: [] }, { headers: NO_STORE });
  const finished = debriefsToAsk(ctx.database.db, new Date(), parseDismissed(cookieValue(request))).map((f) => ({
    roundId: f.roundId,
    roleId: f.roleId,
    name: f.name,
    who: f.company ?? f.title,
  }));
  return Response.json({ locked: false, finished }, { headers: NO_STORE });
}

const notNowSchema = z.object({ notNow: z.string().uuid() });

export async function POST(request: Request): Promise<Response> {
  if (!sameOrigin(request)) return new Response("Cross-site requests are not allowed.", { status: 403 });
  if (!appRuntime().peek()) return new Response("The vault is locked.", { status: 401 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return new Response("The request could not be read.", { status: 400 });
  }
  const parsed = notNowSchema.safeParse(body);
  if (!parsed.success) return new Response("Send { notNow: round id }.", { status: 400 });
  const value = encodeURIComponent(addDismissed(cookieValue(request), parsed.data.notNow));
  return new Response(null, {
    status: 204,
    headers: { ...NO_STORE, "Set-Cookie": `${DEBRIEF_DISMISS_COOKIE}=${value}; Path=/; Max-Age=2592000; SameSite=Lax; HttpOnly` },
  });
}
