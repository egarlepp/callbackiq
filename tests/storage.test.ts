import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppRuntime } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { attempts, encryptedFiles, practiceSessions, questions } from "@/lib/db/schema";
import { formatBytes } from "@/lib/format-bytes";
import { dataUsage, isInside, modelsElsewhere, programUsage, recentProgramUsage, walkFiles } from "@/lib/services/storage";
import type { SpeechModelFile } from "@/lib/speech/catalog";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

let tmp: { dir: string; cleanup: () => void };
beforeEach(() => {
  tmp = makeTempDir();
});
afterEach(() => tmp.cleanup());

function put(rel: string, bytes: number): void {
  const file = path.join(tmp.dir, rel);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, Buffer.alloc(bytes));
}

describe("dataUsage", () => {
  let runtime: AppRuntime;
  beforeEach(async () => {
    runtime = new AppRuntime(loadConfig({ CALLBACKIQ_DATA_DIR: tmp.dir }));
    await runtime.setup(PASSPHRASE, FAST_KDF);
  });
  afterEach(() => runtime.lock());

  it("splits the data folder by what each file is, and adds up to the total", async () => {
    const { database, files } = runtime.require();
    const db = database.db;
    const add = async (name: string, mimeType: string, size: number) => {
      const s = await files.put(Buffer.alloc(size, 1));
      db.insert(encryptedFiles).values({ id: s.id, originalName: name, mimeType, sizeBytes: s.sizeBytes, sha256: s.sha256 }).run();
      return s.id;
    };
    await add("cv.pdf", "application/pdf", 5000);
    await add("photo.webp", "image/webp", 3000);
    await add("Example call.mp3", "application/octet-stream", 9000);
    const answer = await add("answer.webm", "audio/webm", 4000);
    const q = db.insert(questions).values({ text: "Why robotics?", category: "motivation" }).returning().get();
    const session = db.insert(practiceSessions).values({ mode: "practice" }).returning().get();
    db.insert(attempts).values({ sessionId: session.id, questionId: q.id, attemptNo: 1, audioFileId: answer }).run();
    await files.put(Buffer.alloc(100));
    put("models/voices/fictional.onnx", 2000);
    put("tmp/work.wav", 10);
    put("pre-restore-2026-12-01-abc/callbackiq.db", 700);
    put("notes.txt", 5);

    const { kinds, total } = await dataUsage(db, tmp.dir);
    expect(kinds.documents.files).toBe(1);
    expect(kinds.documents.bytes).toBeGreaterThanOrEqual(5000);
    expect(kinds.pictures.files).toBe(1);
    expect(kinds.interviewAudio.files).toBe(1);
    expect(kinds.practiceAudio.files).toBe(1);
    expect(kinds.unlinked.files).toBe(1);
    expect(kinds.database.bytes).toBeGreaterThan(0);
    expect(kinds.settings.files).toBeGreaterThanOrEqual(1);
    expect(kinds.models).toEqual({ bytes: 2000, files: 1 });
    expect(kinds.temporary).toEqual({ bytes: 10, files: 1 });
    expect(kinds.aside).toEqual({ bytes: 700, files: 1 });
    expect(kinds.other).toEqual({ bytes: 5, files: 1 });
    expect(Object.values(kinds).reduce((n, k) => n + k.bytes, 0)).toBe(total.bytes);
    expect(Object.values(kinds).reduce((n, k) => n + k.files, 0)).toBe(total.files);
  });
});

describe("programUsage", () => {
  it("splits packages, build cache and code, and leaves the data folder out", async () => {
    put("node_modules/pkg/index.js", 300);
    put(".next/cache/a", 200);
    put("src/app.ts", 40);
    put("data/callbackiq.db", 9999);
    expect(await programUsage(tmp.dir, path.join(tmp.dir, "data"))).toEqual({ packages: 300, buildCache: 200, rest: 40, total: 540 });
  });

  it("is measured again only after ten minutes", async () => {
    const data = path.join(tmp.dir, "data");
    put("src/app.ts", 40);
    expect((await recentProgramUsage(tmp.dir, data, 0)).total).toBe(40);
    put("src/more.ts", 2);
    expect((await recentProgramUsage(tmp.dir, data, 60_000)).total).toBe(40);
    expect((await recentProgramUsage(tmp.dir, data, 11 * 60_000)).total).toBe(42);
  });
});

describe("walkFiles", () => {
  it("returns nothing for a missing folder", async () => {
    expect(await walkFiles(path.join(tmp.dir, "nope"))).toEqual([]);
  });

  it.skipIf(process.platform === "win32")("does not follow links", async () => {
    put("a/one", 1);
    symlinkSync(path.join(tmp.dir, "a"), path.join(tmp.dir, "link"));
    expect(await walkFiles(tmp.dir)).toEqual([{ parts: ["a", "one"], bytes: 1 }]);
  });
});

describe("modelsElsewhere", () => {
  it("keeps only models outside the data folder", () => {
    const model = (p: string): SpeechModelFile => ({ path: p, fileName: path.basename(p), family: "whisper", label: "x", sizeBytes: 1, source: "handy" });
    const inside = model(path.join(tmp.dir, "models", "a.gguf"));
    const outside = model(path.join(`${tmp.dir}-handy`, "b.gguf"));
    expect(modelsElsewhere([inside, outside], tmp.dir)).toEqual([outside]);
    expect(isInside(tmp.dir, tmp.dir)).toBe(true);
    expect(isInside(path.join(tmp.dir, "x"), tmp.dir)).toBe(false);
  });
});

describe("formatBytes", () => {
  it("picks a readable unit", () => {
    expect([0, 10, 2048, 5 * 1024 ** 2, 1.5 * 1024 ** 3].map(formatBytes)).toEqual(["0 KB", "1 KB", "2 KB", "5.0 MB", "1.50 GB"]);
  });
});
