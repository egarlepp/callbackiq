import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "@/lib/config";
import {
  checkClaudeKey,
  checkDataDir,
  checkNode,
  checkPort,
  checkTool,
  formatResults,
  installHint,
  nodeMajor,
  summarize,
  type CheckResult,
} from "@/lib/setup/checks";

const setupScript = path.resolve("scripts/setup.mjs");
const temps: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "ciq-setup-"));
  temps.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("setup checks", () => {
  it("reads the Node major version", () => {
    expect(nodeMajor("v22.11.0")).toBe(22);
    expect(nodeMajor("26.0.1")).toBe(26);
    expect(nodeMajor("nonsense")).toBeNull();
  });

  it("fails Node older than 22 and passes 22 or newer", () => {
    expect(checkNode("v20.18.0").status).toBe("fail");
    expect(checkNode("v20.18.0").fix).toBeTruthy();
    expect(checkNode("v22.0.0").status).toBe("ok");
  });

  it("gives an install command for each OS", () => {
    expect(installHint("ffmpeg", "win32")).toBe("winget install Gyan.FFmpeg");
    expect(installHint("ffmpeg", "darwin")).toBe("brew install ffmpeg");
    expect(installHint("git", "linux")).toContain("apt");
  });

  it("warns, never fails, when ffmpeg or git is missing", async () => {
    const missing = async () => null;
    const ffmpeg = await checkTool("ffmpeg", "ffmpeg", "win32", missing);
    expect(ffmpeg.status).toBe("warn");
    expect(ffmpeg.fix).toContain("winget install Gyan.FFmpeg");
    expect((await checkTool("git", "git", "darwin", missing)).status).toBe("warn");
    const found = await checkTool("git", "git", "linux", async () => "git version 2.47.0");
    expect(found).toMatchObject({ status: "ok", detail: "git version 2.47.0" });
  });

  it("warns when the app's port is taken", async () => {
    expect((await checkPort(3000, async () => true)).status).toBe("ok");
    const busy = await checkPort(3000, async () => false);
    expect(busy.status).toBe("warn");
    expect(busy.fix).toContain("http://127.0.0.1:3000");
  });

  it("reports an empty data folder and a folder with a vault", async () => {
    const dir = tempDir();
    const config = loadConfig({ CALLBACKIQ_DATA_DIR: dir });
    expect((await checkDataDir(config)).detail).toContain("creates your vault");
    writeFileSync(path.join(dir, "keyfile.json"), "{}");
    expect((await checkDataDir(config)).detail).toContain("vault found");
  });

  it("fails a data folder that can't be written", async () => {
    const dir = tempDir();
    const blocker = path.join(dir, "file");
    writeFileSync(blocker, "");
    const result = await checkDataDir(loadConfig({ CALLBACKIQ_DATA_DIR: path.join(blocker, "data") }));
    expect(result.status).toBe("fail");
  });

  it("never prints the Claude key", () => {
    const result = checkClaudeKey(loadConfig({ ANTHROPIC_API_KEY: "sk-ant-fake-not-a-key" }));
    expect(result.status).toBe("ok");
    expect(JSON.stringify(result)).not.toContain("sk-ant");
  });

  it("formats problems with their fix and counts only failures as blocking", () => {
    const results: CheckResult[] = [
      { name: "Node.js", status: "ok", detail: "v22.1.0" },
      { name: "ffmpeg", status: "warn", detail: "missing", fix: "install it" },
      { name: "Data folder", status: "fail", detail: "read-only", fix: "pick another" },
    ];
    const lines = formatResults(results);
    expect(lines).toHaveLength(5);
    expect(lines[0]).toMatch(/^\[ok\]/);
    expect(lines[2]).toContain("-> install it");
    expect(summarize(results)).toEqual({ failed: 1, warnings: 1, ready: false });
    expect(summarize(results.slice(0, 2)).ready).toBe(true);
  });
});

describe("setup script", () => {
  const node = (args: string[]) => spawnSync(process.execPath, [setupScript, ...args], { encoding: "utf8" });

  it("plans install then checks by default", () => {
    const out = execFileSync(process.execPath, [setupScript, "--dry-run"], { encoding: "utf8" });
    expect(out).toContain("1. Install the exact tested packages: npm ci");
    expect(out).toContain("2. Check this computer");
    expect(out).not.toContain("git pull");
  });

  it("plans pull, install, checks and start for --update --start", () => {
    const out = node(["--update", "--start", "--dry-run"]).stdout;
    const order = ["isn't running", "git pull --ff-only", "npm ci", "Check this computer", "npm run dev"].map((s) => out.indexOf(s));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("installs nothing with --check", () => {
    const out = node(["--check", "--dry-run"]).stdout;
    expect(out).not.toContain("npm ci");
    expect(out).toContain("Check this computer");
  });

  it("refuses unknown options and --check with --update", () => {
    const typo = node(["--strat"]);
    expect(typo.status).toBe(2);
    expect(typo.stderr).toContain("unknown option --strat");
    expect(node(["--check", "--update"]).status).toBe(2);
  });

  it("stops --check with a clear message when nothing is installed", () => {
    const fakeApp = tempDir();
    mkdirSync(path.join(fakeApp, "scripts"));
    const copy = path.join(fakeApp, "scripts", "setup.mjs");
    writeFileSync(copy, readFileSync(setupScript));
    const result = spawnSync(process.execPath, [copy, "--check"], { encoding: "utf8" });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("packages aren't installed");
  });

  it("has the npm commands the README and guides tell people to run", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string> };
    const documented = new Set<string>();
    for (const file of ["README.md", "CONTRIBUTING.md", "docs/GUIDE.md", "src/app/guide/page.tsx"]) {
      for (const match of readFileSync(file, "utf8").matchAll(/npm run ([a-z][\w:-]*)/g)) documented.add(match[1]!);
    }
    expect([...documented]).toContain("setup");
    expect([...documented].filter((name) => !(name in pkg.scripts))).toEqual([]);
  });

  it("runs the setup script through npm", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string> };
    expect(pkg.scripts.setup).toBe("node scripts/setup.mjs");
    expect(pkg.scripts["setup:update"]).toBe("node scripts/setup.mjs --update");
    expect(pkg.scripts["setup:check"]).toBe("node scripts/setup.mjs --check");
  });
});
