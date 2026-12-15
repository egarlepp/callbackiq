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
import { initializeVault, unlockWithPassphrase, unlockWithRecoveryKey } from "../vault/vault";
import type { KdfCost } from "../vault/kdf";
import { wipe } from "../vault/crypto";
import { BackupError, swapInStagedBackup, verifyStagedBackup, type RestoreCredential } from "../backup/backup";

export type VaultStatus = "uninitialized" | "locked" | "unlocked";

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
  private context: UnlockedContext | null = null;

  constructor(config: AppConfig) {
    this.config = config;
    this.session = new VaultSession(config.idleLockMs);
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
    } catch (err) {
      this.session.lock();
      throw err;
    }
  }

  private closeContext(): void {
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
