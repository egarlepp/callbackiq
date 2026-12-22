import { describe, expect, it } from "vitest";
import { getMiddlewareRouteMatcher } from "next/dist/shared/lib/router/utils/middleware-route-matcher";
import { hostIsLocal, hostName } from "@/lib/app/local-host";
import { config, proxy } from "@/proxy";
import { NextRequest } from "next/server";

describe("only requests addressed to this computer are served", () => {
  it("accepts this computer's own hosts, with or without a port", () => {
    for (const h of [
      "localhost",
      "localhost:3000",
      "127.0.0.1",
      "127.0.0.1:3000",
      "127.0.0.1:65535",
      "[::1]",
      "[::1]:3000",
      "::1",
      "LOCALHOST:3000",
    ]) {
      expect(hostIsLocal(h), h).toBe(true);
    }
  });

  it("refuses any other host — the DNS-rebinding case", () => {
    for (const h of [
      "evil.test",
      "evil.test:3000",
      "rebind.test:3000",
      "127.0.0.1.evil.test",
      "localhost.evil.test",
      "attacker.com",
      "0.0.0.0:3000",
      "169.254.1.1",
      "example.com:80",
      "localhost:3000.evil.test",
      "[::1]evil.test",
    ]) {
      expect(hostIsLocal(h), h).toBe(false);
    }
  });

  it("refuses a request with no Host header", () => {
    expect(hostIsLocal(null)).toBe(false);
    expect(hostIsLocal(undefined)).toBe(false);
    expect(hostIsLocal("")).toBe(false);
  });

  it("strips the port and keeps IPv6 literals whole", () => {
    expect(hostName("127.0.0.1:3000")).toBe("127.0.0.1");
    expect(hostName("[::1]:3000")).toBe("[::1]");
    expect(hostName("::1")).toBe("::1");
    expect(hostName("Evil.Test:443")).toBe("evil.test");
  });
});

describe("which requests go through the proxy", () => {
  // Next.js cuts a proxied request's body at 10 MB, so real uploads must not be proxied.
  const matches = getMiddlewareRouteMatcher(
    config.matcher.map((m) => ({ regexp: "^/.*$", originalSource: m.source, missing: m.missing as never })),
  );
  const proxied = (host: string | undefined) =>
    matches("/api/backup/restore", { headers: host === undefined ? {} : { host } } as never, {});

  it("leaves this computer's own requests alone, so large uploads arrive whole", () => {
    for (const h of ["localhost", "localhost:3000", "127.0.0.1", "127.0.0.1:3000", "[::1]", "[::1]:3000"]) {
      expect(proxied(h), h).toBe(false);
    }
  });

  it("sends every other host to the proxy, which refuses it", () => {
    for (const h of [
      "evil.test",
      "evil.test:3000",
      "localhost.evil.test",
      "evil.test.localhost",
      "127.0.0.1.evil.test:3000",
      "127a0b0c1:3000",
      "localhost:3000.evil.test",
      "localhost:3000, evil.test",
      "evil.test/localhost",
      "x@127.0.0.1:3000",
      "0.0.0.0:3000",
    ]) {
      expect(proxied(h), h).toBe(true);
      const res = proxy(new NextRequest("http://127.0.0.1:3000/", { headers: { host: h } }));
      expect(res.status, h).toBe(403);
    }
    expect(proxied(undefined)).toBe(true);
  });

  it("covers every path", () => {
    expect(config.matcher.map((m) => m.source)).toEqual(["/:path*"]);
  });
});
