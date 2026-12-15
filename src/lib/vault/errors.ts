export type VaultErrorCode =
  | "NOT_INITIALIZED"
  | "ALREADY_INITIALIZED"
  | "WRONG_PASSPHRASE"
  | "WRONG_RECOVERY_KEY"
  | "INVALID_RECOVERY_KEY_FORMAT"
  | "WEAK_PASSPHRASE"
  | "LOCKED"
  | "CORRUPT"
  | "WRONG_DATABASE_KEY";

/** Errors raised by the vault. Messages never contain key material or user content. */
export class VaultError extends Error {
  readonly code: VaultErrorCode;

  constructor(code: VaultErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "VaultError";
    this.code = code;
  }
}
