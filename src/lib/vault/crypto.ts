import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { z } from "zod";
import { VaultError } from "./errors";

export const KEY_BYTES = 32;
export const IV_BYTES = 12;
export const TAG_BYTES = 16;

export const sealedBoxSchema = z.object({
  iv: z.base64(),
  tag: z.base64(),
  ct: z.base64(),
});
/** AES-256-GCM ciphertext with its nonce and tag, base64-encoded for JSON storage. */
export type SealedBox = z.infer<typeof sealedBoxSchema>;

function assertKey(key: Uint8Array, label: string): void {
  if (key.length !== KEY_BYTES) {
    throw new RangeError(`${label} must be ${KEY_BYTES} bytes, got ${key.length}`);
  }
}

export function randomKey(): Buffer {
  return randomBytes(KEY_BYTES);
}

/** Encrypts `plaintext` with AES-256-GCM. `aad` binds the box to its purpose. */
export function seal(key: Uint8Array, plaintext: Uint8Array, aad: string): SealedBox {
  assertKey(key, "seal key");
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return {
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    ct: ct.toString("base64"),
  };
}

/** Decrypts a box from {@link seal}. Throws `CORRUPT` if the key, AAD or data are wrong. */
export function open(key: Uint8Array, box: SealedBox, aad: string): Buffer {
  assertKey(key, "open key");
  const iv = Buffer.from(box.iv, "base64");
  const tag = Buffer.from(box.tag, "base64");
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) {
    throw new VaultError("CORRUPT", "Sealed box has an invalid nonce or tag length");
  }
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAAD(Buffer.from(aad, "utf8"));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(Buffer.from(box.ct, "base64")), decipher.final()]);
  } catch (cause) {
    throw new VaultError("CORRUPT", "Sealed box failed authentication", { cause });
  }
}

/** Derives an independent 256-bit subkey from a master key with HKDF-SHA256. */
export function deriveSubkey(master: Uint8Array, info: string, salt: Uint8Array = Buffer.alloc(0)): Buffer {
  assertKey(master, "master key");
  return Buffer.from(hkdfSync("sha256", master, salt, info, KEY_BYTES));
}

/** Overwrites key material in place. Best effort: V8 may hold copies we cannot reach. */
export function wipe(...buffers: (Uint8Array | null | undefined)[]): void {
  for (const b of buffers) b?.fill(0);
}
