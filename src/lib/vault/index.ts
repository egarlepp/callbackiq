export { VaultError, type VaultErrorCode } from "./errors";
export { EncryptedFileStore, type StoredFile } from "./file-store";
export { DEFAULT_KDF_COST, MIN_PASSPHRASE_LENGTH, type KdfCost } from "./kdf";
export { keyfileExists } from "./keyfile";
export { formatRecoveryKey, parseRecoveryKey } from "./recovery";
export { VaultSession } from "./session";
export { sweepTemp, withPlaintextFile, withTempDir } from "./temp";
export {
  changePassphrase,
  deriveKeys,
  initializeVault,
  rotateRecoveryKey,
  unlockWithPassphrase,
  unlockWithRecoveryKey,
  validatePassphrase,
  type DerivedKeys,
} from "./vault";
