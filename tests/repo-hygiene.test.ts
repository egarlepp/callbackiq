import { execFileSync, spawnSync } from "node:child_process";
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

/** The ignored ones among many files, from one git call: a process per file outgrew the test timeout. */
function ignoredAmong(files: string[]): string[] {
  const run = spawnSync("git", ["check-ignore", "--no-index", "-z", "--stdin"], { input: files.join("\0"), encoding: "utf8" });
  // 0: some are ignored, 1: none are. Anything else means git could not answer.
  if (run.status !== 0 && run.status !== 1) throw new Error(run.stderr || "git check-ignore failed");
  return run.stdout.split("\0").filter(Boolean);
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
    const files = ["src", "tests", "e2e", "rubrics", "drizzle", "fixtures"].flatMap(walk);
    expect(ignoredAmong(files)).toEqual([]);
    expect(ignoredAmong([...files, "data/keyfile.json"])).toEqual(["data/keyfile.json"]);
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
