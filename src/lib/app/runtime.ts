import type { AppConfig } from "../config";
import { openDatabase, type OpenDatabase } from "../db/client";
import { runMigrations } from "../db/migrate";
import { VaultError } from "../vault/errors";
import { CalendarFeedStore } from "../calendar/feed-store";
import { ClaudeSettingsStore } from "../settings/claude-settings";
import { EncryptedFileStore } from "../vault/file-store";
import { keyfileExists } from "../vault/keyfile";
import { VaultSession } from "../vault/session";
import { sweepTemp } from "../vault/temp";
import { closeInterruptedRuns } from "../services/ai-runs";
import { ensureSearchIndex } from "../search/search-index";
import {
  changePassphrase,
  deriveKeys,
  initializeVault,
  rotateRecoveryKey,
  unlockWithPassphrase,
  unlockWithRecoveryKey,
  validatePassphrase,
} from "../vault/vault";
import type { KdfCost } from "../vault/kdf";
import { readKeyfile, writeKeyfile } from "../vault/keyfile";
import { timingSafeEqual } from "node:crypto";
import { wipe } from "../vault/crypto";
import { AutoBackups } from "../backup/auto";
import { BackupError, swapInStagedBackup, verifyStagedBackup, type RestoreCredential } from "../backup/backup";

export type VaultStatus = "uninitialized" | "locked" | "unlocked";

/** Proof that the person at the screen owns the vault: the passphrase in use now, or the recovery key. */
export type VaultCredential = { kind: "passphrase"; passphrase: string } | { kind: "recovery"; recoveryKey: string };

export interface UnlockedContext {
  database: OpenDatabase;
  files: EncryptedFileStore;
  /** Claude API key and model entered in Settings, sealed under the vault. */
  settings: ClaudeSettingsStore;
  /** Calendar feed links (sealed) and the events last read from them (memory only). */
  calendars: CalendarFeedStore;
}

/**
 * Ties the vault, the encrypted database and the file store together. On
 * unlock it sweeps leftover temp plaintext, opens the database, and runs
 * migrations. On lock (manual or idle) it closes the database.
 */
export class AppRuntime {
  readonly config: AppConfig;
  readonly session: VaultSession;
  /** Copies the vault to the folder picked in Settings while the vault is unlocked. */
  readonly backups: AutoBackups;
  private context: UnlockedContext | null = null;
  /** Serializes key file changes, so a check after one write never sees another's. */
  private keyfileQueue: Promise<unknown> = Promise.resolve();

  constructor(config: AppConfig) {
    this.config = config;
    this.session = new VaultSession(config.idleLockMs);
    this.backups = new AutoBackups(config.dataDir, () => this.peek()?.database ?? null);
    this.session.onLock(() => this.closeContext());
  }

  async status(): Promise<VaultStatus> {
    if (this.session.isUnlocked) return "unlocked";
    return (await keyfileExists(this.config.dataDir)) ? "locked" : "uninitialized";
  }

  /** First run. Returns the recovery key, which must be shown to the user exactly once. */
  async setup(passphrase: string, kdfCost?: KdfCost): Promise<{ recoveryKey: string }> {
    const { masterKey, recoveryKey } = await initializeVault({ dataDir: this.config.dataDir, passphrase, kdfCost });
    await this.open(masterKey);
    return { recoveryKey };
  }

  async unlock(passphrase: string): Promise<void> {
    await this.open(await unlockWithPassphrase(this.config.dataDir, passphrase));
  }

  async recover(recoveryKey: string): Promise<void> {
    await this.open(await unlockWithRecoveryKey(this.config.dataDir, recoveryKey));
  }

  lock(): void {
    this.session.lock();
  }

  /**
   * Sets a new passphrase. The vault must be unlocked, and the current
   * passphrase or the recovery key is asked for again, so an unlocked screen
   * alone can't change it. Only the key file changes: the data, the recovery
   * key and backups made earlier (which keep the old passphrase) are untouched.
   * The new passphrase is tried once written; if it fails, the old key file is
   * put back, so a failed change never locks the vault.
   */
  async changePassphrase(current: VaultCredential, newPassphrase: string, kdfCost?: KdfCost): Promise<void> {
    validatePassphrase(newPassphrase);
    await this.withKeyfileChange(current, async (dataDir, masterKey) => {
      await changePassphrase(dataDir, masterKey, newPassphrase, kdfCost);
      wipe(await unlockWithPassphrase(dataDir, newPassphrase));
    });
  }

  /**
   * Replaces the recovery key and returns the new one, to show once. The old
   * key stops opening this install; backups made earlier still open with it.
   */
  async newRecoveryKey(current: VaultCredential): Promise<string> {
    let recoveryKey = "";
    await this.withKeyfileChange(current, async (dataDir, masterKey) => {
      recoveryKey = await rotateRecoveryKey(dataDir, masterKey);
      wipe(await unlockWithRecoveryKey(dataDir, recoveryKey));
    });
    return recoveryKey;
  }

  /**
   * Runs one key file change: checks the credential, confirms it opens the
   * vault that is open now, runs the change, and puts the previous key file
   * back if the change or its check throws.
   */
  private withKeyfileChange(
    current: VaultCredential,
    change: (dataDir: string, masterKey: Buffer) => Promise<void>,
  ): Promise<void> {
    const run = async () => {
      const openKeys = this.session.requireKeys();
      const dataDir = this.config.dataDir;
      const masterKey =
        current.kind === "passphrase"
          ? await unlockWithPassphrase(dataDir, current.passphrase)
          : await unlockWithRecoveryKey(dataDir, current.recoveryKey);
      try {
        const check = deriveKeys(masterKey);
        const same = timingSafeEqual(check.dbKey, openKeys.dbKey);
        wipe(check.dbKey, check.fileKey);
        if (!same) throw new VaultError("CORRUPT", "The key file does not match the open vault");
        const before = await readKeyfile(dataDir);
        try {
          await change(dataDir, masterKey);
        } catch (err) {
          await writeKeyfile(dataDir, before);
          throw err;
        }
      } finally {
        wipe(masterKey);
      }
    };
    const next = this.keyfileQueue.then(run, run);
    this.keyfileQueue = next.catch(() => undefined);
    return next;
  }

  /**
   * Replaces this install's data with a staged backup and unlocks it.
   *
   * - The credential must open the backup (its passphrase or recovery key).
   * - An install that already has data must be unlocked, and the caller must
   *   pass replaceExisting after the user confirmed. A locked install is refused:
   *   only its owner may replace it.
   * - The replaced data is moved to <dataDir>/pre-restore-<date>/, never deleted.
   * - If the restored data fails to open, the old data is put back.
   */
  async restore(
    stagedId: string,
    credential: RestoreCredential,
    opts: { replaceExisting: boolean },
  ): Promise<{ setAside: string | null }> {
    const status = await this.status();
    if (status === "locked") throw new BackupError("LOCKED");
    if (status === "unlocked" && !opts.replaceExisting) throw new BackupError("HAS_DATA");
    const masterKey = await verifyStagedBackup(this.config.dataDir, stagedId, credential, this.config.migrationsDir);
    this.lock();
    // A copy in progress is still reading the files about to be moved.
    await this.backups.settled();
    let swap;
    try {
      swap = await swapInStagedBackup(this.config.dataDir, stagedId);
    } catch (err) {
      wipe(masterKey);
      throw err;
    }
    try {
      await this.open(masterKey);
    } catch (err) {
      await swap.rollback();
      throw err;
    }
    return { setAside: swap.setAside };
  }

  /**
   * The unlocked context without counting as activity, or null when locked.
   * For background polling (the header's run status), which must never keep
   * the vault from auto-locking.
   */
  peek(): UnlockedContext | null {
    return this.session.isUnlocked ? this.context : null;
  }

  /** The unlocked database and file store. Throws LOCKED if locked. */
  require(): UnlockedContext {
    this.session.requireKeys();
    if (!this.context) throw new VaultError("LOCKED", "The vault is locked");
    return this.context;
  }

  private async open(masterKey: Buffer): Promise<void> {
    this.session.unlock(masterKey);
    try {
      const keys = this.session.requireKeys();
      await sweepTemp(this.config.dataDir);
      const database = await openDatabase(this.config.databasePath, keys.dbKey);
      try {
        runMigrations(database.db, this.config.migrationsDir);
        // Runs still marked running were cut short by the lock or a restart.
        // Never blocks unlocking (an older migrations folder has no runs table).
        try {
          closeInterruptedRuns(database.db);
        } catch (err) {
          console.warn(`vault: could not close interrupted runs: ${err instanceof Error ? err.name : "error"}`);
        }
        // The search index is derived, so a problem with it never blocks unlocking: searching tries again.
        try {
          ensureSearchIndex(database.sqlite);
        } catch (err) {
          console.warn(`vault: could not prepare the search index: ${err instanceof Error ? err.name : "error"}`);
        }
      } catch (err) {
        database.close();
        throw err;
      }
      this.context = {
        database,
        files: new EncryptedFileStore(this.config.dataDir, keys.fileKey),
        settings: new ClaudeSettingsStore(this.config.dataDir, keys.fileKey),
        calendars: new CalendarFeedStore(this.config.dataDir, keys.fileKey),
      };
      // Invites kept from the last read show at once; the feeds are read again in the background.
      await this.context.calendars.loadKept();
      this.backups.start();
    } catch (err) {
      this.session.lock();
      throw err;
    }
  }

  private closeContext(): void {
    this.backups.stop();
    this.context?.settings.dispose();
    this.context?.calendars.dispose();
    this.context?.database.close();
    this.context = null;
  }
}

const GLOBAL_KEY = Symbol.for("callbackiq.runtime");
type GlobalWithRuntime = typeof globalThis & { [GLOBAL_KEY]?: AppRuntime };

/** One runtime per server process, surviving Next.js dev hot reloads. */
export function getRuntime(config: AppConfig): AppRuntime {
  const g = globalThis as GlobalWithRuntime;
  g[GLOBAL_KEY] ??= new AppRuntime(config);
  return g[GLOBAL_KEY];
}
