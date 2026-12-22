import { describe, expect, it } from "vitest";
import { hostIsLocal, hostName } from "@/lib/app/local-host";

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
