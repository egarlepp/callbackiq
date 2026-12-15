import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { KdfCost } from "@/lib/vault/kdf";

/** Cheap Argon2id settings so tests run fast. Production uses DEFAULT_KDF_COST. */
export const FAST_KDF: KdfCost = { memoryCost: 1024, timeCost: 1, parallelism: 1 };

export const PASSPHRASE = "correct horse battery staple";

export function makeTempDir(): { dir: string; cleanup: () => void } {
  const dir = mkdtempSync(path.join(os.tmpdir(), "callbackiq-test-"));
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}
