import { createHash } from "node:crypto";
import { createReadStream, promises as fs } from "node:fs";

/*
 * A minimal POSIX ustar writer and streaming reader, just enough for backups:
 * regular files only, short relative names, no links or extended headers.
 * Tar rather than ZIP because entry sizes sit in each header, so a backup of
 * any size can be written and read in one pass without holding it in memory,
 * and any tar tool (Windows ships tar.exe) can list it.
 */

const BLOCK = 512;
/** ustar stores sizes in 11 octal digits: just under 8 GiB per entry. */
export const MAX_TAR_ENTRY_BYTES = 8 ** 11 - 1;
const MAX_NAME = 100;

export class TarError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TarError";
  }
}

function octal(value: number, width: number): string {
  return value.toString(8).padStart(width - 1, "0") + "\0";
}

function header(name: string, size: number, mtimeSeconds: number): Buffer {
  if (!name || Buffer.byteLength(name) >= MAX_NAME || name.startsWith("/") || name.split("/").includes("..")) {
    throw new TarError(`Unsupported entry name: ${name}`);
  }
  if (!Number.isSafeInteger(size) || size < 0 || size > MAX_TAR_ENTRY_BYTES) throw new TarError("Entry too large");
  const h = Buffer.alloc(BLOCK, 0);
  h.write(name, 0, "utf8");
  h.write(octal(0o600, 8), 100, "ascii");
  h.write(octal(0, 8), 108, "ascii");
  h.write(octal(0, 8), 116, "ascii");
  h.write(octal(size, 12), 124, "ascii");
  h.write(octal(Math.max(0, Math.floor(mtimeSeconds)), 12), 136, "ascii");
  h.write("        ", 148, "ascii");
  h.write("0", 156, "ascii");
  h.write("ustar\0", 257, "ascii");
  h.write("00", 263, "ascii");
  let sum = 0;
  for (const byte of h) sum += byte;
  h.write(octal(sum, 7) + " ", 148, "ascii");
  return h;
}

const padding = (size: number) => (BLOCK - (size % BLOCK)) % BLOCK;

export interface WrittenEntry {
  name: string;
  size: number;
  /** SHA-256 of the entry's bytes, hex. */
  sha256: string;
}

/** Writes a tar file sequentially through a file handle. Call {@link finish} once. */
export class TarWriter {
  private constructor(private readonly handle: fs.FileHandle) {}

  static async create(filePath: string): Promise<TarWriter> {
    return new TarWriter(await fs.open(filePath, "wx", 0o600));
  }

  async addBuffer(name: string, data: Uint8Array, mtime = new Date()): Promise<WrittenEntry> {
    await this.handle.write(header(name, data.length, mtime.getTime() / 1000));
    await this.handle.write(data);
    await this.handle.write(Buffer.alloc(padding(data.length)));
    return { name, size: data.length, sha256: createHash("sha256").update(data).digest("hex") };
  }

  /**
   * Copies a file on disk into the archive. The size is taken before reading;
   * a file that changes size while being copied is an error, not a silent
   * truncation.
   */
  async addFile(name: string, sourcePath: string): Promise<WrittenEntry> {
    const stat = await fs.stat(sourcePath);
    await this.handle.write(header(name, stat.size, stat.mtimeMs / 1000));
    const hash = createHash("sha256");
    let copied = 0;
    for await (const chunk of createReadStream(sourcePath)) {
      const buf = chunk as Buffer;
      copied += buf.length;
      if (copied > stat.size) throw new TarError(`${name} grew while it was being backed up`);
      hash.update(buf);
      await this.handle.write(buf);
    }
    if (copied !== stat.size) throw new TarError(`${name} shrank while it was being backed up`);
    await this.handle.write(Buffer.alloc(padding(stat.size)));
    return { name, size: stat.size, sha256: hash.digest("hex") };
  }

  /** Writes the two zero blocks that end an archive, flushes and closes. */
  async finish(): Promise<void> {
    try {
      await this.handle.write(Buffer.alloc(BLOCK * 2));
      await this.handle.sync();
    } finally {
      await this.handle.close();
    }
  }

  /** Closes without finishing; the caller deletes the partial file. */
  async abort(): Promise<void> {
    await this.handle.close().catch(() => undefined);
  }
}

export interface EntrySink {
  write(chunk: Uint8Array): Promise<void>;
  /** Called after the last byte of the entry. */
  end(): Promise<void>;
}

function parseOctal(buf: Buffer, start: number, length: number): number {
  const raw = buf.subarray(start, start + length).toString("ascii").replace(/\0.*$/s, "").trim();
  if (!/^[0-7]+$/.test(raw)) throw new TarError("Not a valid backup file (bad tar header)");
  return parseInt(raw, 8);
}

function parseHeader(h: Buffer): { name: string; size: number } | null {
  if (h.every((b) => b === 0)) return null;
  const stored = parseOctal(h, 148, 8);
  let sum = 0;
  for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 32 : (h[i] ?? 0);
  if (sum !== stored) throw new TarError("Not a valid backup file (header checksum)");
  const type = String.fromCharCode(h[156] ?? 0);
  if (type !== "0" && type !== "\0") throw new TarError("Not a valid backup file (unexpected entry type)");
  const prefix = h.subarray(345, 500).toString("utf8").replace(/\0.*$/s, "");
  const base = h.subarray(0, 100).toString("utf8").replace(/\0.*$/s, "");
  const name = prefix ? `${prefix}/${base}` : base;
  return { name, size: parseOctal(h, 124, 12) };
}

/**
 * Reads a tar stream entry by entry. `open` is called for each entry and
 * returns where its bytes go (or throws to reject the archive). Only regular
 * files are accepted. Returns the entry names in order.
 */
export async function readTar(
  source: AsyncIterable<Uint8Array>,
  open: (name: string, size: number) => Promise<EntrySink>,
): Promise<string[]> {
  const names: string[] = [];
  let pending: Buffer = Buffer.alloc(0);
  let state: "header" | "data" | "pad" | "done" = "header";
  let remaining = 0;
  let padLeft = 0;
  let sink: EntrySink | null = null;

  for await (const raw of source) {
    pending = pending.length ? Buffer.concat([pending, Buffer.from(raw)]) : Buffer.from(raw);
    while (pending.length) {
      if (state === "done") {
        // Trailing bytes after the end blocks (tools pad to a record size) must be zeros.
        if (!pending.every((b) => b === 0)) throw new TarError("Not a valid backup file (data after the end)");
        pending = Buffer.alloc(0);
        break;
      }
      if (state === "header") {
        if (pending.length < BLOCK) break;
        const h = pending.subarray(0, BLOCK);
        pending = pending.subarray(BLOCK);
        const parsed = parseHeader(h);
        if (!parsed) {
          state = "done";
          continue;
        }
        sink = await open(parsed.name, parsed.size);
        names.push(parsed.name);
        remaining = parsed.size;
        padLeft = padding(parsed.size);
        state = "data";
        if (remaining === 0) {
          await sink.end();
          sink = null;
          state = padLeft ? "pad" : "header";
        }
        continue;
      }
      if (state === "data") {
        if (!sink) throw new TarError("Not a valid backup file");
        const take = Math.min(remaining, pending.length);
        await sink.write(pending.subarray(0, take));
        pending = pending.subarray(take);
        remaining -= take;
        if (remaining === 0) {
          await sink.end();
          sink = null;
          state = padLeft ? "pad" : "header";
        }
        continue;
      }
      const skip = Math.min(padLeft, pending.length);
      pending = pending.subarray(skip);
      padLeft -= skip;
      if (padLeft === 0) state = "header";
    }
  }
  if (state !== "done") throw new TarError("The backup file is incomplete. It may have been cut off while downloading or copying.");
  return names;
}
