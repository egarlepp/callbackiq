import { randomBytes, timingSafeEqual } from "node:crypto";
import { deriveSubkey, open, randomKey, seal, wipe, type SealedBox } from "./crypto";
import { VaultError } from "./errors";
import { DEFAULT_KDF_COST, derivePassphraseKey, MIN_PASSPHRASE_LENGTH, type KdfCost, type KdfParams } from "./kdf";
import { keyfileExists, readKeyfile, writeKeyfile, type Keyfile } from "./keyfile";
import { generateRecoveryKey, parseRecoveryKey } from "./recovery";

/*
 * Key hierarchy
 *
 *   passphrase --Argon2id--> passphrase KEK --wraps--> master key (random, 256-bit)
 *   recovery key --HKDF----> recovery KEK   --wraps--> same master key
 *   master key --HKDF "callbackiq/db/v1"----> SQLCipher key
 *   master key --HKDF "callbackiq/files/v1"--> file-encryption key
 *
 * Changing the passphrase or the recovery key re-wraps the master key only;
 * the database and files are never re-encrypted.
 */

const AAD_PASSPHRASE = "callbackiq/keyfile/v1/passphrase-wrap";
const AAD_RECOVERY = "callbackiq/keyfile/v1/recovery-wrap";
const INFO_RECOVERY = "callbackiq/recovery-kek/v1";
const INFO_DB = "callbackiq/db/v1";
const INFO_FILES = "callbackiq/files/v1";
const INFO_KEY_CHECK = "callbackiq/key-check/v1";

export interface DerivedKeys {
  dbKey: Buffer;
  fileKey: Buffer;
}

export function deriveKeys(masterKey: Uint8Array): DerivedKeys {
  return { dbKey: deriveSubkey(masterKey, INFO_DB), fileKey: deriveSubkey(masterKey, INFO_FILES) };
}

export function validatePassphrase(passphrase: string): void {
  if (passphrase.normalize("NFKC").length < MIN_PASSPHRASE_LENGTH) {
    throw new VaultError("WEAK_PASSPHRASE", `Passphrase must be at least ${MIN_PASSPHRASE_LENGTH} characters`);
  }
}

function newKdfParams(cost: KdfCost): KdfParams {
  return { algorithm: "argon2id", ...cost, salt: randomBytes(16).toString("base64") };
}

async function wrapWithPassphrase(masterKey: Buffer, passphrase: string, cost: KdfCost) {
  const kdf = newKdfParams(cost);
  const kek = await derivePassphraseKey(passphrase, kdf);
  try {
    return { kdf, wrappedByPassphrase: seal(kek, masterKey, AAD_PASSPHRASE) };
  } finally {
    wipe(kek);
  }
}

function wrapWithRecovery(masterKey: Buffer, recoveryBytes: Buffer): Keyfile["recovery"] {
  const salt = randomBytes(16);
  const kek = deriveSubkey(padRecovery(recoveryBytes), INFO_RECOVERY, salt);
  try {
    return { salt: salt.toString("base64"), wrapped: seal(kek, masterKey, AAD_RECOVERY) };
  } finally {
    wipe(kek);
  }
}

/** HKDF input must be 32 bytes for deriveSubkey; the 20-byte recovery key is zero-padded. */
function padRecovery(bytes: Buffer): Buffer {
  const out = Buffer.alloc(32);
  bytes.copy(out);
  return out;
}

function unwrap(kek: Buffer, box: SealedBox, aad: string, code: "WRONG_PASSPHRASE" | "WRONG_RECOVERY_KEY"): Buffer {
  try {
    return open(kek, box, aad);
  } catch (cause) {
    throw new VaultError(
      code,
      code === "WRONG_PASSPHRASE" ? "Wrong passphrase" : "Wrong recovery key",
      { cause },
    );
  }
}

export interface InitializeOptions {
  dataDir: string;
  passphrase: string;
  /** Override only in tests. Production uses DEFAULT_KDF_COST. */
  kdfCost?: KdfCost;
}

export interface InitializeResult {
  masterKey: Buffer;
  /** Shown to the user once. It is never stored anywhere. */
  recoveryKey: string;
}

/** First-run setup: creates the master key and the key file. */
export async function initializeVault(opts: InitializeOptions): Promise<InitializeResult> {
  validatePassphrase(opts.passphrase);
  if (await keyfileExists(opts.dataDir)) {
    throw new VaultError("ALREADY_INITIALIZED", "The vault is already set up");
  }
  const masterKey = randomKey();
  const recovery = generateRecoveryKey();
  try {
    const { kdf, wrappedByPassphrase } = await wrapWithPassphrase(masterKey, opts.passphrase, opts.kdfCost ?? DEFAULT_KDF_COST);
    const now = new Date().toISOString();
    await writeKeyfile(opts.dataDir, {
      version: 1,
      createdAt: now,
      updatedAt: now,
      kdf,
      wrappedByPassphrase,
      recovery: wrapWithRecovery(masterKey, recovery.bytes),
      keyCheck: keyCheckValue(masterKey).toString("base64"),
    });
    return { masterKey, recoveryKey: recovery.display };
  } catch (err) {
    wipe(masterKey);
    throw err;
  } finally {
    wipe(recovery.bytes);
  }
}

export async function unlockWithPassphrase(dataDir: string, passphrase: string): Promise<Buffer> {
  const keyfile = await readKeyfile(dataDir);
  const kek = await derivePassphraseKey(passphrase, keyfile.kdf);
  try {
    const master = unwrap(kek, keyfile.wrappedByPassphrase, AAD_PASSPHRASE, "WRONG_PASSPHRASE");
    assertMasterMatches(keyfile, master);
    return master;
  } finally {
    wipe(kek);
  }
}

export async function unlockWithRecoveryKey(dataDir: string, recoveryKey: string): Promise<Buffer> {
  const keyfile = await readKeyfile(dataDir);
  const bytes = parseRecoveryKey(recoveryKey);
  const kek = deriveSubkey(padRecovery(bytes), INFO_RECOVERY, Buffer.from(keyfile.recovery.salt, "base64"));
  try {
    const master = unwrap(kek, keyfile.recovery.wrapped, AAD_RECOVERY, "WRONG_RECOVERY_KEY");
    assertMasterMatches(keyfile, master);
    return master;
  } finally {
    wipe(kek, bytes);
  }
}

/** Re-wraps the master key under a new passphrase. Data is not re-encrypted. */
export async function changePassphrase(
  dataDir: string,
  masterKey: Buffer,
  newPassphrase: string,
  kdfCost: KdfCost = DEFAULT_KDF_COST,
): Promise<void> {
  validatePassphrase(newPassphrase);
  const keyfile = await readKeyfile(dataDir);
  assertMasterMatches(keyfile, masterKey);
  const { kdf, wrappedByPassphrase } = await wrapWithPassphrase(masterKey, newPassphrase, kdfCost);
  await writeKeyfile(dataDir, { ...keyfile, kdf, wrappedByPassphrase, updatedAt: new Date().toISOString() });
}

/** Replaces the recovery key. The old one stops working. Returns the new one to show once. */
export async function rotateRecoveryKey(dataDir: string, masterKey: Buffer): Promise<string> {
  const keyfile = await readKeyfile(dataDir);
  assertMasterMatches(keyfile, masterKey);
  const recovery = generateRecoveryKey();
  try {
    await writeKeyfile(dataDir, {
      ...keyfile,
      recovery: wrapWithRecovery(masterKey, recovery.bytes),
      updatedAt: new Date().toISOString(),
    });
    return recovery.display;
  } finally {
    wipe(recovery.bytes);
  }
}

/**
 * Guards against re-wrapping a different key than the one the data uses, which
 * would lock the user out of their own data. The key file stores a one-way
 * HKDF check value of the master key for this comparison.
 */
function assertMasterMatches(keyfile: Keyfile, masterKey: Buffer): void {
  const expected = Buffer.from(keyfile.keyCheck, "base64");
  const actual = keyCheckValue(masterKey);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    throw new VaultError("CORRUPT", "The supplied master key does not match this vault");
  }
}

function keyCheckValue(masterKey: Uint8Array): Buffer {
  return deriveSubkey(masterKey, INFO_KEY_CHECK);
}
