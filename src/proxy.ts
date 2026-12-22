import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { hostIsLocal } from "@/lib/app/local-host";

/*
 * Only accept requests addressed to this computer. The app binds to 127.0.0.1,
 * so the Host header of a genuine request always names this machine. Refusing
 * any other Host stops a website open in the same browser from reaching the
 * vault by pointing its own domain at 127.0.0.1. This runs on every request:
 * pages, route handlers, server actions and static files alike.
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
  matcher: "/:path*",
};
