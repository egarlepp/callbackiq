/**
 * Checks the built app takes an upload over 10 MB whole. Next.js cuts the body
 * of any request that passes through src/proxy.ts at 10 MB, and only a running
 * server shows it. Builds a synthetic backup of about 12 MB, starts the app on
 * a spare port with an empty data folder, and uploads it the way a restore does.
 *
 * Run after `npm run build`: npm run test:uploads
 */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import http from "node:http";
import { createServer, type AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { AppRuntime } from "@/lib/app/runtime";
import { createBackup } from "@/lib/backup/backup";
import { loadConfig } from "@/lib/config";
import { encryptedFiles } from "@/lib/db/schema";

const BLOB_BYTES = 12 * 1024 * 1024;

async function syntheticBackup(dataDir: string): Promise<Buffer> {
  const runtime = new AppRuntime(loadConfig({ CALLBACKIQ_DATA_DIR: dataDir }));
  await runtime.setup("synthetic upload check passphrase");
  const ctx = runtime.require();
  const stored = await ctx.files.put(randomBytes(BLOB_BYTES));
  ctx.database.db
    .insert(encryptedFiles)
    .values({ id: stored.id, originalName: "synthetic.bin", mimeType: "application/octet-stream", sizeBytes: stored.sizeBytes, sha256: stored.sha256 })
    .run();
  const backup = await createBackup({ sqlite: ctx.database.sqlite, dataDir, appVersion: "0.0.0" });
  const bytes = await fs.readFile(backup.path);
  runtime.lock();
  return bytes;
}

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

function post(port: number, host: string, body: Buffer): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: "127.0.0.1", port, method: "POST", path: "/api/backup/restore", headers: { host, "content-type": "application/octet-stream", "content-length": body.length } },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString("utf8") }));
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

async function waitUntilUp(port: number): Promise<void> {
  for (let i = 0; i < 120; i += 1) {
    const up = await fetch(`http://127.0.0.1:${port}/unlock`, { redirect: "manual" }).then(
      () => true,
      () => false,
    );
    if (up) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("The app did not start. Run npm run build first.");
}

const work = await fs.mkdtemp(path.join(os.tmpdir(), "ciq-upload-check-"));
const port = await sparePort();
const backup = await syntheticBackup(path.join(work, "source"));
const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(port)], {
  env: { ...process.env, CALLBACKIQ_DATA_DIR: path.join(work, "target") },
  stdio: ["ignore", "ignore", "inherit"],
});
try {
  await waitUntilUp(port);
  for (const host of [`127.0.0.1:${port}`, `localhost:${port}`]) {
    const res = await post(port, host, backup);
    if (res.status !== 200) throw new Error(`A ${backup.length} byte backup sent to ${host} was refused: ${res.status} ${res.text}`);
    if ((JSON.parse(res.text) as { files: number }).files !== 1) throw new Error(`The backup sent to ${host} lost its file: ${res.text}`);
    process.stdout.write(`ok: ${backup.length} byte backup arrives whole at ${host}\n`);
  }
  const other = await post(port, `other.test:${port}`, Buffer.from("x"));
  if (other.status !== 403) throw new Error(`A request for another host got ${other.status}, not 403`);
  process.stdout.write("ok: a request for another host is refused\n");
} finally {
  server.kill();
  await fs.rm(work, { recursive: true, force: true });
}
