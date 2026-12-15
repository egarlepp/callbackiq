import { randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { sealedBoxSchema } from "./crypto";
import { VaultError } from "./errors";
import { kdfParamsSchema } from "./kdf";

export const KEYFILE_NAME = "keyfile.json";

export const keyfileSchema = z.object({
  version: z.literal(1),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  kdf: kdfParamsSchema,
  /** The master key, wrapped by the Argon2id passphrase key. */
  wrappedByPassphrase: sealedBoxSchema,
  /** The same master key, wrapped by a key derived from the recovery key. */
  recovery: z.object({ salt: z.base64(), wrapped: sealedBoxSchema }),
  /** One-way HKDF value of the master key, used to confirm a key belongs to this vault. */
  keyCheck: z.base64(),
});
export type Keyfile = z.infer<typeof keyfileSchema>;

export function keyfilePath(dataDir: string): string {
  return path.join(dataDir, KEYFILE_NAME);
}

export async function keyfileExists(dataDir: string): Promise<boolean> {
  try {
    await fs.access(keyfilePath(dataDir));
    return true;
  } catch {
    return false;
  }
}

export async function readKeyfile(dataDir: string): Promise<Keyfile> {
  let raw: string;
  try {
    raw = await fs.readFile(keyfilePath(dataDir), "utf8");
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "ENOENT") {
      throw new VaultError("NOT_INITIALIZED", "No key file found; the vault has not been set up", { cause });
    }
    throw cause;
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (cause) {
    throw new VaultError("CORRUPT", "Key file is not valid JSON", { cause });
  }
  const parsed = keyfileSchema.safeParse(json);
  if (!parsed.success) throw new VaultError("CORRUPT", "Key file does not match the expected format");
  return parsed.data;
}

/** Writes the key file atomically (temp file + rename) with owner-only permissions. */
export async function writeKeyfile(dataDir: string, keyfile: Keyfile): Promise<void> {
  const valid = keyfileSchema.parse(keyfile);
  await fs.mkdir(dataDir, { recursive: true, mode: 0o700 });
  const target = keyfilePath(dataDir);
  const tmp = `${target}.${randomBytes(6).toString("hex")}.tmp`;
  const handle = await fs.open(tmp, "wx", 0o600);
  try {
    await handle.writeFile(JSON.stringify(valid, null, 2));
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    await fs.rename(tmp, target);
  } catch (err) {
    await fs.rm(tmp, { force: true });
    throw err;
  }
}
