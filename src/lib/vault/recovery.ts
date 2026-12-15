import { randomBytes } from "node:crypto";
import { VaultError } from "./errors";

// Crockford base32: no I, L, O or U, so the key is easy to read and type back.
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const RECOVERY_BYTES = 20; // 160 bits -> exactly 32 base32 characters
const GROUP = 4;

function encodeBase32(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET.charAt((value >>> (bits - 5)) & 31);
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET.charAt((value << (5 - bits)) & 31);
  return out;
}

function decodeBase32(text: string): Buffer {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of text) {
    const idx = ALPHABET.indexOf(ch);
    if (idx === -1) throw new VaultError("INVALID_RECOVERY_KEY_FORMAT", "Recovery key contains an invalid character");
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** Generates a recovery key: its raw bytes, and the grouped text the user writes down. */
export function generateRecoveryKey(): { bytes: Buffer; display: string } {
  const bytes = randomBytes(RECOVERY_BYTES);
  return { bytes, display: formatRecoveryKey(bytes) };
}

export function formatRecoveryKey(bytes: Uint8Array): string {
  if (bytes.length !== RECOVERY_BYTES) throw new RangeError(`Recovery key must be ${RECOVERY_BYTES} bytes`);
  const encoded = encodeBase32(bytes);
  const groups: string[] = [];
  for (let i = 0; i < encoded.length; i += GROUP) groups.push(encoded.slice(i, i + GROUP));
  return groups.join("-");
}

/**
 * Parses a recovery key as typed by a person: case, spaces and dashes are ignored,
 * and the look-alike letters O, I and L are read as 0, 1 and 1.
 */
export function parseRecoveryKey(input: string): Buffer {
  const normalized = input
    .toUpperCase()
    .replace(/[\s-]/g, "")
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1");
  if (normalized.length !== 32) {
    throw new VaultError("INVALID_RECOVERY_KEY_FORMAT", "Recovery key must be 32 characters (8 groups of 4)");
  }
  const bytes = decodeBase32(normalized);
  if (bytes.length !== RECOVERY_BYTES) {
    throw new VaultError("INVALID_RECOVERY_KEY_FORMAT", "Recovery key has the wrong length");
  }
  return bytes;
}
