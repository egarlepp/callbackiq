import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { APP_VERSION, formatReleaseDate, nextVersion, recentReleases, RELEASES, releaseProblems, type Release } from "@/lib/app/release-notes";

const root = path.resolve(import.meta.dirname, "..");
const readJson = (file: string) => JSON.parse(readFileSync(path.join(root, file), "utf8")) as { version: string };

const release = (version: string, date = "2026-12-11"): Release => ({
  version,
  date,
  summary: "Summary",
  groups: [{ area: "Area", items: ["Item"] }],
});

describe("release notes", () => {
  it("shows the newest release as the app version, matching package.json", () => {
    expect(APP_VERSION).toBe(RELEASES[0]?.version);
    expect(readJson("package.json").version).toBe(APP_VERSION);
    expect(readJson("package-lock.json").version).toBe(APP_VERSION);
  });

  it("starts at v0.15.0 or later", () => {
    expect(RELEASES.at(-1)?.version).toBe("0.15.0");
  });

  it("has a valid, newest-first release list", () => {
    expect(releaseProblems(RELEASES)).toEqual([]);
  });

  it("lists only the last 10 versions in What's new, newest first", () => {
    expect(recentReleases()).toHaveLength(10);
    expect(recentReleases()).toEqual(RELEASES.slice(0, 10));
    expect(recentReleases([release("0.16.0"), release("0.15.0")])).toHaveLength(2);
  });

  it("catches releases out of order, duplicated, or badly formatted", () => {
    expect(releaseProblems([release("0.15.0"), release("0.16.0")])).toHaveLength(1);
    expect(releaseProblems([release("0.15.0"), release("0.15.0")]).length).toBeGreaterThan(0);
    expect(releaseProblems([release("v0.15")])).toHaveLength(1);
    expect(releaseProblems([release("0.15.0", "11/12/2026")])).toHaveLength(1);
    expect(releaseProblems([{ ...release("0.15.0"), groups: [] }])).toHaveLength(1);
    expect(releaseProblems([])).toHaveLength(1);
    expect(releaseProblems([release("0.10.0"), release("0.9.0")])).toEqual([]);
  });

  it("goes from v0.99.x to v1.0.0, never v0.100.0", () => {
    expect(nextVersion("0.98.3", "minor")).toBe("0.99.0");
    expect(nextVersion("0.99.0", "minor")).toBe("1.0.0");
    expect(nextVersion("0.99.4", "minor")).toBe("1.0.0");
    expect(nextVersion("0.99.0", "patch")).toBe("0.99.1");
    expect(nextVersion("1.0.0", "minor")).toBe("1.1.0");
    expect(nextVersion("1.99.2", "minor")).toBe("2.0.0");
    expect(nextVersion("0.42.1", "major")).toBe("1.0.0");
    expect(() => nextVersion("v1", "minor")).toThrow();
    expect(releaseProblems([release("0.100.0"), release("0.99.0")])).toHaveLength(1);
    expect(releaseProblems([release("1.0.0"), release("0.99.0")])).toEqual([]);
  });

  it("formats dates in US style regardless of time zone", () => {
    expect(formatReleaseDate("2026-12-11")).toBe("Dec 11, 2026");
  });
});
