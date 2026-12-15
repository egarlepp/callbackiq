import { writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppRuntime } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { questions } from "@/lib/db/schema";
import { VaultError } from "@/lib/vault/errors";
import { tempDir } from "@/lib/vault/temp";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

describe("app runtime", () => {
  let dir: string;
  let cleanup: () => void;
  let runtime: AppRuntime;

  beforeEach(() => {
    ({ dir, cleanup } = makeTempDir());
    runtime = new AppRuntime(loadConfig({ CALLBACKIQ_DATA_DIR: dir, CALLBACKIQ_IDLE_LOCK_MINUTES: "1" }));
  });
  afterEach(() => {
    runtime.lock();
    vi.useRealTimers();
    cleanup();
  });

  it("goes uninitialized -> unlocked -> locked -> unlocked, keeping data", async () => {
    expect(await runtime.status()).toBe("uninitialized");
    const { recoveryKey } = await runtime.setup(PASSPHRASE, FAST_KDF);
    expect(await runtime.status()).toBe("unlocked");
    runtime.require().database.db.insert(questions).values({ text: "Why us?", category: "motivation" }).run();

    runtime.lock();
    expect(await runtime.status()).toBe("locked");
    expect(() => runtime.require()).toThrow(VaultError);

    await runtime.recover(recoveryKey);
    expect(runtime.require().database.db.select().from(questions).all()).toHaveLength(1);
    runtime.lock();
    await runtime.unlock(PASSPHRASE);
    expect(await runtime.status()).toBe("unlocked");
  });

  it("stays locked after a wrong passphrase", async () => {
    await runtime.setup(PASSPHRASE, FAST_KDF);
    runtime.lock();
    await expect(runtime.unlock("definitely the wrong one")).rejects.toBeInstanceOf(VaultError);
    expect(await runtime.status()).toBe("locked");
  });

  it("sweeps temp plaintext on unlock", async () => {
    await runtime.setup(PASSPHRASE, FAST_KDF);
    runtime.lock();
    mkdirSync(tempDir(dir), { recursive: true });
    const leftover = path.join(tempDir(dir), "crash-leftover.wav");
    writeFileSync(leftover, "plaintext audio");
    await runtime.unlock(PASSPHRASE);
    expect(() => writeFileSync(leftover, "", { flag: "r+" })).toThrow();
  });

  it("locks itself after the idle timeout", async () => {
    await runtime.setup(PASSPHRASE, FAST_KDF);
    vi.useFakeTimers();
    runtime.session.touch();
    vi.advanceTimersByTime(61_000);
    expect(await runtime.status()).toBe("locked");
  });
});
