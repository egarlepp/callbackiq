import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { APP_VERSION, formatReleaseDate, RELEASES, releaseProblems, type Release } from "@/lib/app/release-notes";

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

  it("catches releases out of order, duplicated, or badly formatted", () => {
    expect(releaseProblems([release("0.15.0"), release("0.16.0")])).toHaveLength(1);
    expect(releaseProblems([release("0.15.0"), release("0.15.0")]).length).toBeGreaterThan(0);
    expect(releaseProblems([release("v0.15")])).toHaveLength(1);
    expect(releaseProblems([release("0.15.0", "11/12/2026")])).toHaveLength(1);
    expect(releaseProblems([{ ...release("0.15.0"), groups: [] }])).toHaveLength(1);
    expect(releaseProblems([])).toHaveLength(1);
    expect(releaseProblems([release("0.10.0"), release("0.9.0")])).toEqual([]);
  });

  it("formats dates in US style regardless of time zone", () => {
    expect(formatReleaseDate("2026-12-11")).toBe("Dec 11, 2026");
  });
});
