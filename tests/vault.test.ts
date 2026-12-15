import { readFileSync, statSync, writeFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { VaultError } from "@/lib/vault/errors";
import { keyfilePath } from "@/lib/vault/keyfile";
import { formatRecoveryKey, parseRecoveryKey } from "@/lib/vault/recovery";
import {
  changePassphrase,
  deriveKeys,
  initializeVault,
  rotateRecoveryKey,
  unlockWithPassphrase,
  unlockWithRecoveryKey,
} from "@/lib/vault/vault";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

async function expectVaultError(promise: Promise<unknown>, code: string): Promise<void> {
  await expect(promise).rejects.toSatisfy((e: unknown) => e instanceof VaultError && e.code === code);
}

describe("vault key management", () => {
  let dir: string;
  let cleanup: () => void;
  beforeEach(() => ({ dir, cleanup } = makeTempDir()));
  afterEach(() => cleanup());

  it("unlocks with the passphrase and with the recovery key to the same master key", async () => {
    const { masterKey, recoveryKey } = await initializeVault({ dataDir: dir, passphrase: PASSPHRASE, kdfCost: FAST_KDF });
    expect(recoveryKey).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){7}[0-9A-HJKMNP-TV-Z]{4}$/);
    expect((await unlockWithPassphrase(dir, PASSPHRASE)).equals(masterKey)).toBe(true);
    expect((await unlockWithRecoveryKey(dir, recoveryKey)).equals(masterKey)).toBe(true);
  });

  it("rejects a wrong passphrase and a wrong recovery key", async () => {
    await initializeVault({ dataDir: dir, passphrase: PASSPHRASE, kdfCost: FAST_KDF });
    await expectVaultError(unlockWithPassphrase(dir, "not the passphrase at all"), "WRONG_PASSPHRASE");
    await expectVaultError(unlockWithRecoveryKey(dir, formatRecoveryKey(Buffer.alloc(20, 7))), "WRONG_RECOVERY_KEY");
  });

  it("refuses short passphrases and a second setup", async () => {
    await expectVaultError(initializeVault({ dataDir: dir, passphrase: "short", kdfCost: FAST_KDF }), "WEAK_PASSPHRASE");
    await initializeVault({ dataDir: dir, passphrase: PASSPHRASE, kdfCost: FAST_KDF });
    await expectVaultError(initializeVault({ dataDir: dir, passphrase: PASSPHRASE, kdfCost: FAST_KDF }), "ALREADY_INITIALIZED");
  });

  it("reports an uninitialized vault", async () => {
    await expectVaultError(unlockWithPassphrase(dir, PASSPHRASE), "NOT_INITIALIZED");
  });

  it("stores no key material in plaintext and keeps the key file owner-only", async () => {
    const { masterKey, recoveryKey } = await initializeVault({ dataDir: dir, passphrase: PASSPHRASE, kdfCost: FAST_KDF });
    const raw = readFileSync(keyfilePath(dir));
    const { dbKey, fileKey } = deriveKeys(masterKey);
    for (const secret of [masterKey, dbKey, fileKey]) {
      expect(raw.includes(secret)).toBe(false);
      expect(raw.includes(Buffer.from(secret.toString("base64")))).toBe(false);
      expect(raw.includes(Buffer.from(secret.toString("hex")))).toBe(false);
    }
    expect(raw.includes(Buffer.from(recoveryKey))).toBe(false);
    expect(raw.includes(Buffer.from(PASSPHRASE))).toBe(false);
    if (process.platform !== "win32") expect(statSync(keyfilePath(dir)).mode & 0o777).toBe(0o600);
  });

  it("changes the passphrase without changing the master key or the recovery key", async () => {
    const { masterKey, recoveryKey } = await initializeVault({ dataDir: dir, passphrase: PASSPHRASE, kdfCost: FAST_KDF });
    await changePassphrase(dir, masterKey, "a brand new long passphrase", FAST_KDF);
    await expectVaultError(unlockWithPassphrase(dir, PASSPHRASE), "WRONG_PASSPHRASE");
    expect((await unlockWithPassphrase(dir, "a brand new long passphrase")).equals(masterKey)).toBe(true);
    expect((await unlockWithRecoveryKey(dir, recoveryKey)).equals(masterKey)).toBe(true);
  });

  it("rotates the recovery key, invalidating the old one", async () => {
    const { masterKey, recoveryKey } = await initializeVault({ dataDir: dir, passphrase: PASSPHRASE, kdfCost: FAST_KDF });
    const next = await rotateRecoveryKey(dir, masterKey);
    expect(next).not.toBe(recoveryKey);
    await expectVaultError(unlockWithRecoveryKey(dir, recoveryKey), "WRONG_RECOVERY_KEY");
    expect((await unlockWithRecoveryKey(dir, next)).equals(masterKey)).toBe(true);
  });

  it("refuses to re-wrap a key that does not belong to this vault", async () => {
    await initializeVault({ dataDir: dir, passphrase: PASSPHRASE, kdfCost: FAST_KDF });
    await expectVaultError(changePassphrase(dir, Buffer.alloc(32, 1), "another long passphrase", FAST_KDF), "CORRUPT");
  });

  it("detects a tampered key file", async () => {
    await initializeVault({ dataDir: dir, passphrase: PASSPHRASE, kdfCost: FAST_KDF });
    const keyfile = JSON.parse(readFileSync(keyfilePath(dir), "utf8"));
    const ct = Buffer.from(keyfile.wrappedByPassphrase.ct, "base64");
    ct[0] = (ct[0] ?? 0) ^ 0xff;
    keyfile.wrappedByPassphrase.ct = ct.toString("base64");
    writeFileSync(keyfilePath(dir), JSON.stringify(keyfile));
    await expectVaultError(unlockWithPassphrase(dir, PASSPHRASE), "WRONG_PASSPHRASE");
    writeFileSync(keyfilePath(dir), "{not json");
    await expectVaultError(unlockWithPassphrase(dir, PASSPHRASE), "CORRUPT");
  });
});

describe("recovery key format", () => {
  it("round-trips and tolerates how people type it back", () => {
    const bytes = Buffer.from("00112233445566778899aabbccddeeff01234567", "hex");
    const display = formatRecoveryKey(bytes);
    expect(parseRecoveryKey(display).equals(bytes)).toBe(true);
    const sloppy = ` ${display.toLowerCase().replace(/-/g, " ").replace(/0/g, "o").replace(/1/g, "l")} `;
    expect(parseRecoveryKey(sloppy).equals(bytes)).toBe(true);
  });

  it("rejects malformed keys", () => {
    expect(() => parseRecoveryKey("ABCD-EFGH")).toThrow(VaultError);
    expect(() => parseRecoveryKey("U".repeat(32))).toThrow(VaultError);
  });
});
