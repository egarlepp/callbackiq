import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = path.join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

function isIgnored(file: string): boolean {
  try {
    execFileSync("git", ["check-ignore", "-q", "--no-index", file]);
    return true;
  } catch {
    return false;
  }
}

describe("repository hygiene", () => {
  it.each([
    "data/callbackiq.db",
    "data/keyfile.json",
    "data/files/abc.enc",
    "data/tmp/x.wav",
    "callbackiq.db-wal",
    ".env",
    ".env.local",
    "my-recovery-key.txt",
    "recordings/answer.m4a",
    "transcripts/real-interview.md",
    "backups/data.zip",
    "callbackiq-backup-2026-12-13-1200.ciqbackup",
  ])("git ignores %s", (file) => {
    expect(isIgnored(file)).toBe(true);
  });

  it.each([".env.example", "fixtures/cv.md", "rubrics/behavioral.v1.json"])("git tracks %s", (file) => {
    expect(isIgnored(file)).toBe(false);
  });

  it("no source, test, rubric or migration file is git-ignored", () => {
    const ignored = ["src", "tests", "rubrics", "drizzle", "fixtures"].flatMap(walk).filter(isIgnored);
    expect(ignored).toEqual([]);
  });

  it("fixtures are marked fictional", () => {
    for (const file of walk("fixtures")) {
      expect(readFileSync(file, "utf8").toLowerCase(), file).toContain("fictional");
    }
  });

  it("every server action redirects through fresh-redirect, so the page shows what it saved", () => {
    const offenders = walk("src")
      .filter((f) => /\.tsx?$/.test(f))
      .filter((f) => {
        const text = readFileSync(f, "utf8");
        return /^["']use server["'];?/m.test(text) && /import\s*\{[^}]*\bredirect\b[^}]*\}\s*from\s*["']next\/navigation["']/.test(text);
      });
    expect(offenders).toEqual([]);
  });
});
