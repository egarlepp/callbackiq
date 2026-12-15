import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { Transform, type TransformCallback } from "node:stream";
import { KEY_BYTES, TAG_BYTES } from "./crypto";
import { VaultError } from "./errors";

/*
 * Chunked AES-256-GCM file format (version 1)
 *
 *   header  = "CIQF" | version u8 | chunkSize u32be | noncePrefix 8 bytes   (17 bytes)
 *   chunk i = AES-GCM(plaintext[i]) | tag (16 bytes)
 *     nonce = noncePrefix | i as u32be
 *     AAD   = header | i as u32be | final flag u8
 *
 * Every chunk is authenticated with its index and whether it is the last one,
 * so reordering, dropping, or truncating chunks fails decryption. Large audio
 * files stream through in fixed memory.
 */

const MAGIC = Buffer.from("CIQF", "ascii");
const FORMAT_VERSION = 1;
const HEADER_BYTES = 17;
export const DEFAULT_CHUNK_SIZE = 64 * 1024;
const MAX_CHUNKS = 0xffffffff;

function buildHeader(chunkSize: number, noncePrefix: Buffer): Buffer {
  const header = Buffer.alloc(HEADER_BYTES);
  MAGIC.copy(header, 0);
  header.writeUInt8(FORMAT_VERSION, 4);
  header.writeUInt32BE(chunkSize, 5);
  noncePrefix.copy(header, 9);
  return header;
}

function chunkNonce(noncePrefix: Buffer, index: number): Buffer {
  const nonce = Buffer.alloc(12);
  noncePrefix.copy(nonce, 0);
  nonce.writeUInt32BE(index, 8);
  return nonce;
}

function chunkAad(header: Buffer, index: number, final: boolean): Buffer {
  const tail = Buffer.alloc(5);
  tail.writeUInt32BE(index, 0);
  tail.writeUInt8(final ? 1 : 0, 4);
  return Buffer.concat([header, tail]);
}

function assertFileKey(key: Uint8Array): void {
  if (key.length !== KEY_BYTES) throw new RangeError(`File key must be ${KEY_BYTES} bytes`);
}

/** Transform stream: plaintext in, encrypted file format out. */
export class EncryptStream extends Transform {
  private readonly key: Uint8Array;
  private readonly chunkSize: number;
  private readonly noncePrefix = randomBytes(8);
  private readonly header: Buffer;
  private pending: Buffer[] = [];
  private pendingBytes = 0;
  private index = 0;

  constructor(key: Uint8Array, chunkSize = DEFAULT_CHUNK_SIZE) {
    super();
    assertFileKey(key);
    if (!Number.isInteger(chunkSize) || chunkSize < 1024 || chunkSize > 16 * 1024 * 1024) {
      throw new RangeError("chunkSize must be an integer between 1 KiB and 16 MiB");
    }
    this.key = key;
    this.chunkSize = chunkSize;
    this.header = buildHeader(chunkSize, this.noncePrefix);
    this.push(this.header);
  }

  private sealChunk(plain: Buffer, final: boolean): Buffer {
    if (this.index >= MAX_CHUNKS) throw new VaultError("CORRUPT", "File is too large for this format");
    const cipher = createCipheriv("aes-256-gcm", this.key, chunkNonce(this.noncePrefix, this.index));
    cipher.setAAD(chunkAad(this.header, this.index, final));
    const out = Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
    this.index += 1;
    return out;
  }

  override _transform(data: Buffer, _enc: BufferEncoding, done: TransformCallback): void {
    try {
      this.pending.push(data);
      this.pendingBytes += data.length;
      // Keep at least one byte back so the last chunk is always sealed as final.
      while (this.pendingBytes > this.chunkSize) {
        const all = Buffer.concat(this.pending);
        this.push(this.sealChunk(all.subarray(0, this.chunkSize), false));
        const rest = all.subarray(this.chunkSize);
        this.pending = [rest];
        this.pendingBytes = rest.length;
      }
      done();
    } catch (err) {
      done(err as Error);
    }
  }

  override _flush(done: TransformCallback): void {
    try {
      this.push(this.sealChunk(Buffer.concat(this.pending), true));
      this.pending = [];
      this.pendingBytes = 0;
      done();
    } catch (err) {
      done(err as Error);
    }
  }
}

/** Transform stream: encrypted file format in, plaintext out. Fails on any tampering. */
export class DecryptStream extends Transform {
  private readonly key: Uint8Array;
  private header: Buffer | null = null;
  private noncePrefix: Buffer | null = null;
  private blockSize = 0;
  private buffered = Buffer.alloc(0);
  private index = 0;

  constructor(key: Uint8Array) {
    super();
    assertFileKey(key);
    this.key = key;
  }

  private openChunk(sealed: Buffer, final: boolean): Buffer {
    if (!this.header || !this.noncePrefix) throw new VaultError("CORRUPT", "Missing file header");
    if (sealed.length < TAG_BYTES) throw new VaultError("CORRUPT", "Encrypted file is truncated");
    const body = sealed.subarray(0, sealed.length - TAG_BYTES);
    const tag = sealed.subarray(sealed.length - TAG_BYTES);
    try {
      const decipher = createDecipheriv("aes-256-gcm", this.key, chunkNonce(this.noncePrefix, this.index));
      decipher.setAAD(chunkAad(this.header, this.index, final));
      decipher.setAuthTag(tag);
      const plain = Buffer.concat([decipher.update(body), decipher.final()]);
      this.index += 1;
      return plain;
    } catch (cause) {
      throw new VaultError("CORRUPT", "Encrypted file failed authentication (wrong key, tampered, or truncated)", { cause });
    }
  }

  private readHeader(): boolean {
    if (this.header) return true;
    if (this.buffered.length < HEADER_BYTES) return false;
    const header = this.buffered.subarray(0, HEADER_BYTES);
    if (!header.subarray(0, 4).equals(MAGIC)) throw new VaultError("CORRUPT", "Not a CallbackIQ encrypted file");
    if (header.readUInt8(4) !== FORMAT_VERSION) throw new VaultError("CORRUPT", "Unsupported encrypted file version");
    const chunkSize = header.readUInt32BE(5);
    if (chunkSize < 1024 || chunkSize > 16 * 1024 * 1024) throw new VaultError("CORRUPT", "Invalid chunk size in header");
    this.header = Buffer.from(header);
    this.noncePrefix = Buffer.from(header.subarray(9, 17));
    this.blockSize = chunkSize + TAG_BYTES;
    this.buffered = this.buffered.subarray(HEADER_BYTES);
    return true;
  }

  override _transform(data: Buffer, _enc: BufferEncoding, done: TransformCallback): void {
    try {
      this.buffered = Buffer.concat([this.buffered, data]);
      if (!this.readHeader()) return done();
      // A block is non-final only if more data follows it.
      while (this.buffered.length > this.blockSize) {
        this.push(this.openChunk(this.buffered.subarray(0, this.blockSize), false));
        this.buffered = this.buffered.subarray(this.blockSize);
      }
      done();
    } catch (err) {
      done(err as Error);
    }
  }

  override _flush(done: TransformCallback): void {
    try {
      if (!this.readHeader()) throw new VaultError("CORRUPT", "Encrypted file is truncated");
      this.push(this.openChunk(this.buffered, true));
      this.buffered = Buffer.alloc(0);
      done();
    } catch (err) {
      done(err as Error);
    }
  }
}
