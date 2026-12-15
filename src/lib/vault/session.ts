import { wipe } from "./crypto";
import { VaultError } from "./errors";
import { deriveKeys, type DerivedKeys } from "./vault";

export type LockListener = () => void;

/**
 * Holds the unlocked keys in memory only. Locks after `idleMs` without
 * activity; locking wipes the key buffers and notifies listeners (for example
 * to close the database connection).
 */
export class VaultSession {
  private keys: DerivedKeys | null = null;
  private timer: NodeJS.Timeout | null = null;
  private readonly listeners = new Set<LockListener>();
  private readonly idleMs: number;

  constructor(idleMs: number) {
    if (!Number.isFinite(idleMs) || idleMs <= 0) throw new RangeError("idleMs must be a positive number");
    this.idleMs = idleMs;
  }

  get isUnlocked(): boolean {
    return this.keys !== null;
  }

  /** Takes ownership of the master key: derives subkeys, then wipes it. */
  unlock(masterKey: Buffer): void {
    this.lock();
    try {
      this.keys = deriveKeys(masterKey);
    } finally {
      wipe(masterKey);
    }
    this.touch();
  }

  /** Returns the keys and counts as activity. Throws LOCKED if locked. */
  requireKeys(): DerivedKeys {
    if (!this.keys) throw new VaultError("LOCKED", "The vault is locked");
    this.touch();
    return this.keys;
  }

  touch(): void {
    if (!this.keys) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.lock(), this.idleMs);
    this.timer.unref();
  }

  lock(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!this.keys) return;
    wipe(this.keys.dbKey, this.keys.fileKey);
    this.keys = null;
    for (const listener of this.listeners) {
      try {
        listener();
      } catch (err) {
        console.error("vault: lock listener failed:", err instanceof Error ? err.name : "unknown error");
      }
    }
  }

  onLock(listener: LockListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
