import { createReadStream } from "node:fs";
import { promises as fs } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppRuntime } from "@/lib/app/runtime";
import { RELEASES } from "@/lib/app/release-notes";
import { createBackup, saveStagedManifest, stageBackup } from "@/lib/backup/backup";
import { loadConfig } from "@/lib/config";
import { questions } from "@/lib/db/schema";
import { keyfilePath } from "@/lib/vault/keyfile";
import * as vault from "@/lib/vault/vault";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

const NEW_PASSPHRASE = "a brand new fictional passphrase";

function runtimeFor(dir: string): AppRuntime {
  return new AppRuntime(loadConfig({ CALLBACKIQ_DATA_DIR: dir, CALLBACKIQ_IDLE_LOCK_MINUTES: "5" }));
}

describe("change passphrase and recovery key", () => {
  let dir: string;
  let cleanup: () => void;
  let runtime: AppRuntime;
  let recoveryKey: string;

  beforeEach(async () => {
    ({ dir, cleanup } = makeTempDir());
    runtime = runtimeFor(dir);
    ({ recoveryKey } = await runtime.setup(PASSPHRASE, FAST_KDF));
    runtime.require().database.db.insert(questions).values({ text: "Why this role?", category: "motivation" }).run();
  });
  afterEach(() => {
    runtime.lock();
    vi.restoreAllMocks();
    cleanup();
  });

  const readKeyfileRaw = () => fs.readFile(keyfilePath(dir), "utf8");

  it("switches unlocking to the new passphrase and keeps data, staying unlocked", async () => {
    await runtime.changePassphrase({ kind: "passphrase", passphrase: PASSPHRASE }, NEW_PASSPHRASE, FAST_KDF);
    expect(await runtime.status()).toBe("unlocked");
    expect(runtime.require().database.db.select().from(questions).all()).toHaveLength(1);

    runtime.lock();
    await expect(runtime.unlock(PASSPHRASE)).rejects.toMatchObject({ code: "WRONG_PASSPHRASE" });
    await runtime.unlock(NEW_PASSPHRASE);
    expect(runtime.require().database.db.select().from(questions).all()).toHaveLength(1);
    // The recovery key is untouched.
    runtime.lock();
    await runtime.recover(recoveryKey);
    expect(await runtime.status()).toBe("unlocked");
  });

  it("accepts the recovery key as proof instead of the current passphrase", async () => {
    await runtime.changePassphrase({ kind: "recovery", recoveryKey }, NEW_PASSPHRASE, FAST_KDF);
    runtime.lock();
    await runtime.unlock(NEW_PASSPHRASE);
    expect(await runtime.status()).toBe("unlocked");
  });

  it("refuses a wrong current passphrase or recovery key and changes nothing", async () => {
    const before = await readKeyfileRaw();
    await expect(
      runtime.changePassphrase({ kind: "passphrase", passphrase: "not the passphrase at all" }, NEW_PASSPHRASE, FAST_KDF),
    ).rejects.toMatchObject({ code: "WRONG_PASSPHRASE" });
    await expect(
      runtime.changePassphrase({ kind: "recovery", recoveryKey: "AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA" }, NEW_PASSPHRASE, FAST_KDF),
    ).rejects.toMatchObject({ code: "WRONG_RECOVERY_KEY" });
    expect(await readKeyfileRaw()).toBe(before);
    expect(await runtime.status()).toBe("unlocked");
  });

  it("refuses a short new passphrase before touching anything", async () => {
    const before = await readKeyfileRaw();
    await expect(runtime.changePassphrase({ kind: "passphrase", passphrase: PASSPHRASE }, "short", FAST_KDF)).rejects.toMatchObject({
      code: "WEAK_PASSPHRASE",
    });
    expect(await readKeyfileRaw()).toBe(before);
  });

  it("refuses while locked", async () => {
    runtime.lock();
    await expect(
      runtime.changePassphrase({ kind: "passphrase", passphrase: PASSPHRASE }, NEW_PASSPHRASE, FAST_KDF),
    ).rejects.toMatchObject({ code: "LOCKED" });
    await runtime.unlock(PASSPHRASE);
  });

  it("puts the old key file back if the new passphrase does not open it", async () => {
    const before = await readKeyfileRaw();
    const real = vault.unlockWithPassphrase;
    let calls = 0;
    vi.spyOn(vault, "unlockWithPassphrase").mockImplementation(async (d, p) => {
      calls += 1;
      // The first call checks the current passphrase; the second is the check after writing.
      if (calls === 2) throw new Error("simulated check failure");
      return real(d, p);
    });
    await expect(
      runtime.changePassphrase({ kind: "passphrase", passphrase: PASSPHRASE }, NEW_PASSPHRASE, FAST_KDF),
    ).rejects.toThrow("simulated check failure");
    vi.restoreAllMocks();
    expect(await readKeyfileRaw()).toBe(before);
    runtime.lock();
    await runtime.unlock(PASSPHRASE);
    expect(await runtime.status()).toBe("unlocked");
  });

  it("runs two changes one after the other, the last one winning", async () => {
    const other = "another fictional passphrase";
    await Promise.all([
      runtime.changePassphrase({ kind: "passphrase", passphrase: PASSPHRASE }, NEW_PASSPHRASE, FAST_KDF),
      runtime.changePassphrase({ kind: "recovery", recoveryKey }, other, FAST_KDF),
    ]);
    runtime.lock();
    await expect(runtime.unlock(NEW_PASSPHRASE)).rejects.toMatchObject({ code: "WRONG_PASSPHRASE" });
    await runtime.unlock(other);
    expect(await runtime.status()).toBe("unlocked");
  });

  it("gives a new recovery key, retiring the old one but not the passphrase", async () => {
    const fresh = await runtime.newRecoveryKey({ kind: "passphrase", passphrase: PASSPHRASE });
    expect(fresh).not.toBe(recoveryKey);
    runtime.lock();
    await expect(runtime.recover(recoveryKey)).rejects.toMatchObject({ code: "WRONG_RECOVERY_KEY" });
    await runtime.recover(fresh);
    runtime.lock();
    await runtime.unlock(PASSPHRASE);
    expect(runtime.require().database.db.select().from(questions).all()).toHaveLength(1);
  });

  it("leaves a backup made earlier opening with the old passphrase only", async () => {
    const ctx = runtime.require();
    const created = await createBackup({ sqlite: ctx.database.sqlite, dataDir: dir, appVersion: RELEASES[0]!.version });
    const backupFile = path.join(dir, "before.ciqbackup");
    await fs.rename(created.path, backupFile);
    await runtime.changePassphrase({ kind: "passphrase", passphrase: PASSPHRASE }, NEW_PASSPHRASE, FAST_KDF);

    const target = makeTempDir();
    const other = runtimeFor(target.dir);
    try {
      const staged = await stageBackup(target.dir, createReadStream(backupFile));
      await saveStagedManifest(staged);
      await expect(
        other.restore(staged.id, { kind: "passphrase", passphrase: NEW_PASSPHRASE }, { replaceExisting: false }),
      ).rejects.toMatchObject({ code: "WRONG_PASSPHRASE" });
      await other.restore(staged.id, { kind: "passphrase", passphrase: PASSPHRASE }, { replaceExisting: false });
      expect(other.require().database.db.select().from(questions).all()).toHaveLength(1);
    } finally {
      other.lock();
      target.cleanup();
    }
  });
});
