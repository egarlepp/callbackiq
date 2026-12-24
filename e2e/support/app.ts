import { spawn, type ChildProcess } from "node:child_process";
import { promises as fs } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { startAiStandIn, type AiStandIn } from "./ai-stand-in";
import { seedFolder } from "./seed-info";

export interface RunningApp {
  url: string;
  ai: AiStandIn;
  /** What the server printed, attached to a failed test. */
  log: () => string;
  stop: () => Promise<void>;
}

const START_TIMEOUT_MS = 30_000;
/** Another program can take the spare port between finding it and using it. */
const START_TRIES = 3;

function sparePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.on("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

const exited = (child: ChildProcess) => child.exitCode !== null || child.signalCode !== null;

async function stopServer(child: ChildProcess): Promise<void> {
  if (exited(child)) return;
  const gone = new Promise((resolve) => child.once("exit", resolve));
  child.kill();
  const force = setTimeout(() => child.kill("SIGKILL"), 5_000);
  await gone;
  clearTimeout(force);
}

/** True once the app answers, false if it stopped first. */
async function waitUntilUp(url: string, child: ChildProcess): Promise<boolean> {
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (exited(child)) return false;
    const up = await fetch(`${url}/unlock`, { redirect: "manual" }).then(
      () => true,
      () => false,
    );
    if (up) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
}

/**
 * Starts the built app on a spare port with a data folder of its own: a copy
 * of the sample vault, or an empty one for a first run. The folder, key and AI
 * address are always set here, so a developer's own vault, .env.local and key
 * are never used.
 */
export async function startApp(data: "sample" | "empty"): Promise<RunningApp> {
  const work = await fs.mkdtemp(path.join(os.tmpdir(), "callbackiq-e2e-app-"));
  const dataDir = path.join(work, "data");
  if (data === "sample") await fs.cp(path.join(seedFolder(), "vault"), dataDir, { recursive: true });
  const ai = await startAiStandIn();
  const cleanUp = async () => {
    await ai.stop();
    await fs.rm(work, { recursive: true, force: true, maxRetries: 5 });
  };
  let output = "";
  for (let i = 0; i < START_TRIES; i += 1) {
    const port = await sparePort();
    const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(port)], {
      env: {
        ...process.env,
        TZ: "UTC",
        CALLBACKIQ_DATA_DIR: dataDir,
        CALLBACKIQ_IDLE_LOCK_MINUTES: "240",
        ANTHROPIC_API_KEY: "synthetic-key-for-browser-tests",
        ANTHROPIC_BASE_URL: ai.url,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const keep = (chunk: Buffer) => {
      output += chunk.toString("utf8");
    };
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    const url = `http://127.0.0.1:${port}`;
    if (await waitUntilUp(url, child)) {
      return {
        url,
        ai,
        log: () => output,
        stop: async () => {
          await stopServer(child);
          await cleanUp();
        },
      };
    }
    await stopServer(child);
  }
  await cleanUp();
  throw new Error(`The app did not start:\n${output}`);
}
