import { hashRaw } from "@node-rs/argon2";
import { z } from "zod";
import { KEY_BYTES } from "./crypto";

// @node-rs/argon2 exports Algorithm as an ambient const enum, which cannot be
// read under isolatedModules. 2 is Algorithm.Argon2id in that enum.
const ARGON2ID = 2;

export const kdfParamsSchema = z.object({
  algorithm: z.literal("argon2id"),
  // Maxima bound the work a restored backup's own keyfile can ask for, so a
  // hostile file cannot force an Argon2 derivation that exhausts memory or hangs.
  /** Memory in KiB, capped at 1 GiB. */
  memoryCost: z.number().int().min(1024).max(1024 * 1024),
  timeCost: z.number().int().min(1).max(20),
  parallelism: z.number().int().min(1).max(16),
  salt: z.base64(),
});
export type KdfParams = z.infer<typeof kdfParamsSchema>;

/** Production defaults: 64 MiB, 3 passes. About half a second on a laptop. */
export const DEFAULT_KDF_COST = { memoryCost: 64 * 1024, timeCost: 3, parallelism: 4 } as const;
export type KdfCost = Pick<KdfParams, "memoryCost" | "timeCost" | "parallelism">;

export const MIN_PASSPHRASE_LENGTH = 12;

/** Derives a 256-bit key-encryption key from the passphrase with Argon2id. */
export async function derivePassphraseKey(passphrase: string, params: KdfParams): Promise<Buffer> {
  const parsed = kdfParamsSchema.parse(params);
  return hashRaw(passphrase.normalize("NFKC"), {
    algorithm: ARGON2ID,
    memoryCost: parsed.memoryCost,
    timeCost: parsed.timeCost,
    parallelism: parsed.parallelism,
    outputLen: KEY_BYTES,
    salt: Buffer.from(parsed.salt, "base64"),
  });
}
