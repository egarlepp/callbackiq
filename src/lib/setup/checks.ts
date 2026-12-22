/*
 * The checks `npm run setup` runs after installing, so a new user knows the app
 * will start and what is still missing. Each check returns a result instead of
 * throwing; only "fail" results stop setup. Nothing here reads the vault's
 * contents, sends anything over the network, or prints a secret.
 */
import { execFile } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { loadConfig, type AppConfig } from "@/lib/config";
import { discoverSpeechModels, pickDefaultModel, FAMILY_LABELS } from "@/lib/speech/catalog";
import { voiceModelStatus } from "@/lib/speech/voices";
import { keyfileExists } from "@/lib/vault/keyfile";

export type CheckStatus = "ok" | "warn" | "fail";

export interface CheckResult {
  /** Short name shown at the start of the line, such as "Node.js". */
  name: string;
  status: CheckStatus;
  /** What was found, in one line. */
  detail: string;
  /** What to do about a warning or failure. */
  fix?: string;
}

export const MIN_NODE_MAJOR = 22;
export const APP_PORT = 3000;

export type Tool = "node" | "git" | "ffmpeg";

/** The major version from "v22.11.0" or "22.11.0", or null when it isn't a version. */
export function nodeMajor(version: string): number | null {
  const match = /^v?(\d+)\.\d+\.\d+/.exec(version.trim());
  return match ? Number(match[1]) : null;
}

/** The command that installs a tool on this OS, matching the guide's tables. */
export function installHint(tool: Tool, platform: NodeJS.Platform): string {
  const hints: Record<Tool, { win32: string; darwin: string; linux: string }> = {
    node: { win32: "winget install OpenJS.NodeJS.LTS", darwin: "brew install node", linux: "Install Node.js 22 or newer from https://nodejs.org" },
    git: { win32: "winget install Git.Git", darwin: "xcode-select --install", linux: "sudo apt install git (or your distribution's package manager)" },
    ffmpeg: { win32: "winget install Gyan.FFmpeg", darwin: "brew install ffmpeg", linux: "sudo apt install ffmpeg (or your distribution's package manager)" },
  };
  const byOs = hints[tool];
  if (platform === "win32") return byOs.win32;
  if (platform === "darwin") return byOs.darwin;
  return byOs.linux;
}

export function checkNode(version: string = process.version): CheckResult {
  const major = nodeMajor(version);
  if (major !== null && major >= MIN_NODE_MAJOR) return { name: "Node.js", status: "ok", detail: version };
  return {
    name: "Node.js",
    status: "fail",
    detail: `${version} is too old; CallbackIQ needs ${MIN_NODE_MAJOR} or newer`,
    fix: installHint("node", process.platform),
  };
}

/** Runs `<command> <arg>` and resolves with the first line of its output, or null if it can't run. */
export function firstLineOf(command: string, arg: string): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(command, [arg], { timeout: 15_000, windowsHide: true }, (err, stdout) => {
      if (err) return resolve(null);
      resolve(stdout.split(/\r?\n/)[0]?.trim() || null);
    });
  });
}

export async function checkTool(
  tool: "git" | "ffmpeg",
  command: string,
  platform: NodeJS.Platform = process.platform,
  run: typeof firstLineOf = firstLineOf,
): Promise<CheckResult> {
  const name = tool === "git" ? "Git" : "ffmpeg";
  const line = await run(command, tool === "git" ? "--version" : "-version");
  if (line) return { name, status: "ok", detail: line.slice(0, 80) };
  if (tool === "git") {
    return { name, status: "warn", detail: "not found on PATH; updating with --update needs it", fix: installHint("git", platform) };
  }
  return {
    name,
    status: "warn",
    detail: `"${command}" didn't run; recorded answers can't be transcribed locally until it does`,
    fix: `${installHint("ffmpeg", platform)}, then open a new terminal (or set FFMPEG_PATH in .env.local)`,
  };
}

/** Loads one native package the app needs and runs a tiny call, so a broken install shows here instead of in the app. */
export async function checkNativePackages(appDir: string): Promise<CheckResult> {
  const req = createRequire(path.join(appDir, "package.json"));
  const broken: string[] = [];
  const probes: [string, () => Promise<unknown> | unknown][] = [
    [
      "better-sqlite3 (encrypted database)",
      () => {
        const Database = req("better-sqlite3") as new (file: string) => { prepare(sql: string): { get(): unknown }; close(): void };
        const db = new Database(":memory:");
        try {
          const row = db.prepare("select sqlite3mc_version() as v").get() as { v?: string } | undefined;
          if (!row?.v) throw new Error("the encryption extension is missing");
        } finally {
          db.close();
        }
      },
    ],
    [
      "@node-rs/argon2 (passphrase hashing)",
      async () => {
        const argon2 = req("@node-rs/argon2") as { hashRaw(p: string, o: Record<string, number | Buffer>): Promise<Buffer> };
        await argon2.hashRaw("setup-check", { memoryCost: 1024, timeCost: 1, parallelism: 1, outputLen: 16, salt: Buffer.alloc(16, 1) });
      },
    ],
    [
      "sharp (profile photos)",
      () => {
        const sharp = req("sharp") as { versions?: { vips?: string } };
        if (!sharp.versions?.vips) throw new Error("libvips didn't load");
      },
    ],
    [
      "transcribe-cpp (local speech-to-text)",
      async () => {
        const binding = await import("transcribe-cpp");
        binding.setLogHandler(() => undefined);
      },
    ],
  ];
  for (const [label, probe] of probes) {
    try {
      await probe();
    } catch (err) {
      broken.push(`${label}: ${firstLine(err)}`);
    }
  }
  if (broken.length === 0) return { name: "Native packages", status: "ok", detail: "database, hashing, images and speech engine load" };
  return {
    name: "Native packages",
    status: "fail",
    detail: broken.join("; "),
    fix: "Run npm run setup again. If it still fails, delete the node_modules folder and retry, or open an issue with this line.",
  };
}

export async function checkDataDir(config: AppConfig): Promise<CheckResult> {
  const name = "Data folder";
  try {
    const tmpDir = path.join(config.dataDir, "tmp");
    await fs.mkdir(tmpDir, { recursive: true });
    const probe = path.join(tmpDir, `setup-check-${process.pid}`);
    await fs.writeFile(probe, "");
    await fs.rm(probe, { force: true });
  } catch (err) {
    return {
      name,
      status: "fail",
      detail: `${config.dataDir} can't be written: ${firstLine(err)}`,
      fix: "Pick another folder with CALLBACKIQ_DATA_DIR in .env.local",
    };
  }
  const hasVault = await keyfileExists(config.dataDir);
  return {
    name,
    status: "ok",
    detail: hasVault ? `${config.dataDir} (vault found; unlock it with your passphrase)` : `${config.dataDir} (empty; the app creates your vault on first start)`,
  };
}

export async function checkSpeechModels(config: AppConfig): Promise<CheckResult> {
  const name = "Speech model";
  const models = await discoverSpeechModels({ dataDir: config.speech.dataDir, extraDirs: config.speech.extraModelDirs });
  const picked = pickDefaultModel(models);
  if (picked) {
    const others = models.length - 1;
    return {
      name,
      status: "ok",
      detail: `Automatic will use ${FAMILY_LABELS[picked.family]} ${picked.label}${others > 0 ? ` (${others} more found)` : ""}`,
    };
  }
  return {
    name,
    status: "warn",
    detail: "none found; practice falls back to the browser's live captions, which Chrome sends to Google",
    fix: "Start the app and open Settings, Speech model, and press Download beside Parakeet Unified English (recommended), or download Parakeet in Handy",
  };
}

export async function checkVoiceSeparation(config: AppConfig): Promise<CheckResult> {
  const name = "Voice separation";
  const status = await voiceModelStatus(config.dataDir);
  if (!status.engine) {
    return { name, status: "warn", detail: `the sherpa-onnx engine doesn't load: ${status.engineError ?? "unknown error"}`, fix: "Run npm run setup again" };
  }
  if (status.installed) return { name, status: "ok", detail: "engine loads and models are downloaded" };
  return { name, status: "ok", detail: "engine loads; download its models in the app under Settings, Speech when you want speaker labels" };
}

/** Resolves true when nothing is listening on the port on this computer. */
export function portIsFree(port: number, host = "127.0.0.1"): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.listen(port, host, () => server.close(() => resolve(true)));
  });
}

export async function checkPort(port: number = APP_PORT, isFree: typeof portIsFree = portIsFree): Promise<CheckResult> {
  if (await isFree(port)) return { name: "Port", status: "ok", detail: `${port} is free` };
  return {
    name: "Port",
    status: "warn",
    detail: `${port} is in use, perhaps by CallbackIQ already running`,
    fix: `Open http://127.0.0.1:${port}, or stop the other program (Ctrl+C in its window) before npm run dev`,
  };
}

export function checkClaudeKey(config: AppConfig): CheckResult {
  if (config.hasAnthropicKey) return { name: "AI service", status: "ok", detail: "ANTHROPIC_API_KEY is set in the environment or .env.local" };
  return { name: "AI service", status: "ok", detail: "connect one in the app under Settings: Claude, another online service or a model on this computer" };
}

/** Every check, in the order they are printed. */
export async function runSetupChecks(appDir: string, env: Readonly<Record<string, string | undefined>> = process.env): Promise<CheckResult[]> {
  const results: CheckResult[] = [checkNode()];
  let config: AppConfig;
  try {
    config = loadConfig(env);
  } catch (err) {
    results.push({ name: "Settings", status: "fail", detail: firstLine(err), fix: "Fix or remove that line in .env.local (see .env.example)" });
    return results;
  }
  results.push(await checkTool("git", "git"));
  results.push(await checkTool("ffmpeg", config.speech.ffmpeg));
  results.push(await checkNativePackages(appDir));
  results.push(await checkDataDir(config));
  results.push(await checkSpeechModels(config));
  results.push(await checkVoiceSeparation(config));
  results.push(checkClaudeKey(config));
  results.push(await checkPort());
  return results;
}

const MARK: Record<CheckStatus, string> = { ok: "[ok]  ", warn: "[warn]", fail: "[FAIL]" };

/** The lines printed for a set of results, with the fix indented under each problem. */
export function formatResults(results: readonly CheckResult[]): string[] {
  const width = Math.max(...results.map((r) => r.name.length));
  const lines: string[] = [];
  for (const r of results) {
    lines.push(`${MARK[r.status]} ${r.name.padEnd(width)}  ${r.detail}`);
    if (r.fix && r.status !== "ok") lines.push(`${" ".repeat(width + 9)}-> ${r.fix}`);
  }
  return lines;
}

export function summarize(results: readonly CheckResult[]): { failed: number; warnings: number; ready: boolean } {
  const failed = results.filter((r) => r.status === "fail").length;
  const warnings = results.filter((r) => r.status === "warn").length;
  return { failed, warnings, ready: failed === 0 };
}

function firstLine(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err);
  return text.split("\n")[0] ?? text;
}
