import { execFileSync } from "node:child_process";
import { existsSync, promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { SEED_ENV } from "./seed-info";

/** Builds the sample vault once; each worker then copies it. Returns the clean-up. */
export default async function globalSetup(): Promise<() => Promise<void>> {
  if (!existsSync(".next/BUILD_ID")) throw new Error("There is no build to test. Run npm run build first.");
  const work = await fs.mkdtemp(path.join(os.tmpdir(), "callbackiq-e2e-"));
  const remove = () => fs.rm(work, { recursive: true, force: true, maxRetries: 5 });
  try {
    // In its own process: tsx resolves the app's @/ paths and loads its native modules.
    execFileSync(process.execPath, ["--import", "tsx", "e2e/support/seed.ts", work], { stdio: ["ignore", "ignore", "inherit"], env: { ...process.env, TZ: "UTC" } });
  } catch (err) {
    await remove();
    throw err;
  }
  process.env[SEED_ENV] = work;
  return remove;
}
