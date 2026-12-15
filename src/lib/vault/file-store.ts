import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream, promises as fs } from "node:fs";
import path from "node:path";
import { Readable, Transform, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { DecryptStream, EncryptStream } from "./file-crypto";
import { VaultError } from "./errors";

export interface StoredFile {
  id: string;
  sizeBytes: number;
  /** SHA-256 of the plaintext, hex. Lets ingest detect duplicate uploads. */
  sha256: string;
}

const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Encrypted file storage under `<dataDir>/files/<uuid>.enc`. Original file names
 * and types are kept only in the encrypted database, never on disk.
 */
export class EncryptedFileStore {
  readonly dir: string;
  private readonly key: Uint8Array;

  constructor(dataDir: string, fileKey: Uint8Array) {
    this.dir = path.join(dataDir, "files");
    this.key = fileKey;
  }

  pathFor(id: string): string {
    if (!ID_PATTERN.test(id)) throw new VaultError("CORRUPT", "Invalid file id");
    return path.join(this.dir, `${id}.enc`);
  }

  /** Encrypts a buffer or a plaintext file on disk into the store. */
  async put(source: Buffer | { path: string }): Promise<StoredFile> {
    await fs.mkdir(this.dir, { recursive: true, mode: 0o700 });
    const id = randomUUID();
    const dest = this.pathFor(id);
    const tmpDest = `${dest}.partial`;
    const hash = createHash("sha256");
    let sizeBytes = 0;
    const meter = new Transform({
      transform(chunk: Buffer, _enc, done) {
        hash.update(chunk);
        sizeBytes += chunk.length;
        done(null, chunk);
      },
    });
    const input = Buffer.isBuffer(source) ? Readable.from([source]) : createReadStream(source.path);
    try {
      await pipeline(input, meter, new EncryptStream(this.key), createWriteStream(tmpDest, { mode: 0o600, flags: "wx" }));
      await fs.rename(tmpDest, dest);
    } catch (err) {
      await fs.rm(tmpDest, { force: true });
      throw err;
    }
    return { id, sizeBytes, sha256: hash.digest("hex") };
  }

  /** Decrypts a stored file into memory. Use {@link decryptTo} for large audio. */
  async read(id: string): Promise<Buffer> {
    const parts: Buffer[] = [];
    await pipeline(
      createReadStream(this.pathFor(id)),
      new DecryptStream(this.key),
      new Writable({
        write(chunk: Buffer, _enc, done) {
          parts.push(chunk);
          done();
        },
      }),
    );
    return Buffer.concat(parts);
  }

  /** Decrypts a stored file to a plaintext path. Callers must delete it; prefer withPlaintextFile. */
  async decryptTo(id: string, destPath: string): Promise<void> {
    try {
      await pipeline(
        createReadStream(this.pathFor(id)),
        new DecryptStream(this.key),
        createWriteStream(destPath, { mode: 0o600, flags: "wx" }),
      );
    } catch (err) {
      await fs.rm(destPath, { force: true });
      throw err;
    }
  }

  async remove(id: string): Promise<void> {
    await fs.rm(this.pathFor(id), { force: true });
  }
}
