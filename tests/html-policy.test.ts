import { describe, expect, it } from "vitest";
import { HTML_POLICY, HTML_TAB_POLICY } from "@/lib/app/inline-file";

const directives = (policy: string) => new Map(policy.split("; ").map((d) => [d.split(" ")[0], d.split(" ").slice(1)]));

describe("policies for someone else's HTML", () => {
  it("runs no script inside the app", () => {
    const p = directives(HTML_POLICY);
    expect(p.get("sandbox")).toEqual([]);
    expect(p.get("default-src")).toEqual(["'none'"]);
    expect(p.has("script-src")).toBe(false);
  });

  it("walls a tab of its own off from the app and the network", () => {
    const p = directives(HTML_TAB_POLICY);
    // allow-same-origin would give the page the app's own access.
    expect(p.get("sandbox")).toEqual(["allow-scripts"]);
    expect(p.get("default-src")).toEqual(["'none'"]);
    expect(p.has("connect-src")).toBe(false);
    expect(p.get("script-src")).toEqual(["'unsafe-inline'"]);
    expect(p.get("img-src")).toEqual(["data:"]);
    expect(p.get("frame-ancestors")).toEqual(["'none'"]);
  });
});
