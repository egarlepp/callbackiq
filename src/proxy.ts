import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { hostIsLocal } from "@/lib/app/local-host";

/*
 * Only accept requests addressed to this computer. The app binds to 127.0.0.1,
 * so the Host header of a genuine request always names this machine. Refusing
 * any other Host stops a website open in the same browser from reaching the
 * vault by pointing its own domain at 127.0.0.1. It covers every path: pages,
 * route handlers, server actions and static files alike.
 *
 * Next.js buffers the body of any request that passes through a proxy and cuts
 * it at 10 MB, which truncates backups and recordings. So the matcher leaves
 * out requests whose Host is exactly this computer: they would be let through
 * anyway, and their uploads now stream straight to the handler. Anything else,
 * including a missing Host, still comes here to be judged. The pattern must
 * never match a Host that hostIsLocal() refuses (tests/proxy.test.ts).
 */
export function proxy(request: NextRequest) {
  if (!hostIsLocal(request.headers.get("host"))) {
    return new NextResponse("Only requests addressed to this computer are served.", {
      status: 403,
    });
  }
  return NextResponse.next();
}

export const config = {
  matcher: [
    {
      source: "/:path*",
      missing: [{ type: "header", key: "host", value: "(localhost|127\\.0\\.0\\.1|\\[::1\\])(:[0-9]+)?" }],
    },
  ],
};
