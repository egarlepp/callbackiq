import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { classifyModel, discoverSpeechModels } from "@/lib/speech/catalog";
import {
  cancelSpeechDownload,
  downloadSpeechFile,
  downloadStates,
  downloadUrls,
  isSpeechDownloadRunning,
  removeSpeechModel,
  SPEECH_DOWNLOADS,
  speechDownloadProgress,
  type SpeechDownload,
} from "@/lib/speech/downloads";

const temps: string[] = [];
function dataDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "ciq-dl-"));
  temps.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const body = Buffer.alloc(2 * 1024 * 1024, 7);
const fake: SpeechDownload = {
  id: "fake-parakeet",
  label: "Fake Parakeet",
  family: "parakeet",
  repo: "handy-computer/fake-gguf",
  revision: "0123456789abcdef0123456789abcdef01234567",
  fileName: "parakeet-fake-Q8_0.gguf",
  bytes: body.length,
  sha256: createHash("sha256").update(body).digest("hex"),
  license: "MIT",
  note: "Test only.",
};
const roomy = { freeBytes: async () => 100 * 1024 ** 3 };

function respond(bytes: Buffer, status = 200): Response {
  return new Response(status === 200 ? new Uint8Array(bytes) : null, { status });
}

describe("the download list", () => {
  it("pins every model to a commit and a SHA-256, and discovery recognizes each file", () => {
    const ids = new Set<string>();
    for (const d of SPEECH_DOWNLOADS) {
      expect(d.revision).toMatch(/^[0-9a-f]{40}$/);
      expect(d.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(d.repo).toMatch(/^handy-computer\//);
      expect(classifyModel(d.fileName)).toBe(d.family);
      expect(ids.has(d.id)).toBe(false);
      ids.add(d.id);
    }
    expect(SPEECH_DOWNLOADS.filter((d) => d.recommended)).toHaveLength(1);
  });

  it("tries Hugging Face at the pinned revision, then Handy's mirror", () => {
    expect(downloadUrls(fake)).toEqual([
      `https://huggingface.co/${fake.repo}/resolve/${fake.revision}/${fake.fileName}`,
      `https://blob.handy.computer/${fake.repo}/${fake.revision}/${fake.fileName}`,
    ]);
  });
});

describe("downloading a model", () => {
  it("keeps a file whose checksum matches, where discovery finds it", async () => {
    const dir = dataDir();
    const file = await downloadSpeechFile(dir, fake, { ...roomy, fetchImpl: async () => respond(body) });
    expect(file).toBe(path.join(dir, "models", fake.fileName));
    const found = await discoverSpeechModels({ dataDir: dir, handyDirs: [], hfCacheDirs: [] });
    expect(found.map((m) => m.fileName)).toEqual([fake.fileName]);
    expect(isSpeechDownloadRunning(fake.id)).toBe(false);
  });

  it("falls back to the mirror when Hugging Face fails", async () => {
    const dir = dataDir();
    const asked: string[] = [];
    await downloadSpeechFile(dir, fake, {
      ...roomy,
      fetchImpl: async (url) => {
        asked.push(new URL(String(url)).host);
        return asked.length === 1 ? respond(body, 503) : respond(body);
      },
    });
    expect(asked).toEqual(["huggingface.co", "blob.handy.computer"]);
  });

  it("keeps nothing when every source sends the wrong bytes", async () => {
    const dir = dataDir();
    const wrong = Buffer.alloc(body.length, 9);
    await expect(downloadSpeechFile(dir, fake, { ...roomy, fetchImpl: async () => respond(wrong) })).rejects.toThrow(/checksum/);
    expect(readdirSync(path.join(dir, "models"))).toEqual([]);
  });

  it("refuses a short or oversized file", async () => {
    const dir = dataDir();
    await expect(downloadSpeechFile(dir, fake, { ...roomy, fetchImpl: async () => respond(body.subarray(0, 100)) })).rejects.toThrow(/100 of/);
    const big = Buffer.concat([body, Buffer.alloc(10)]);
    await expect(downloadSpeechFile(dir, fake, { ...roomy, fetchImpl: async () => respond(big) })).rejects.toThrow(/more than/);
    expect(readdirSync(path.join(dir, "models"))).toEqual([]);
  });

  it("stops before downloading when the disk is too full", async () => {
    let asked = false;
    const run = downloadSpeechFile(dataDir(), fake, {
      freeBytes: async () => 1024,
      fetchImpl: async () => {
        asked = true;
        return respond(body);
      },
    });
    await expect(run).rejects.toThrow(/GB free/);
    expect(asked).toBe(false);
  });

  it("skips the download when the right file is already there", async () => {
    const dir = dataDir();
    mkdirSync(path.join(dir, "models"));
    writeFileSync(path.join(dir, "models", fake.fileName), body);
    let asked = false;
    await downloadSpeechFile(dir, fake, {
      ...roomy,
      fetchImpl: async () => {
        asked = true;
        return respond(body);
      },
    });
    expect(asked).toBe(false);
  });

  it("shows progress while running and stops on cancel, deleting the partial file", async () => {
    const dir = dataDir();
    const fetchImpl = async (_url: string | URL | Request, init?: RequestInit) => {
      const signal = init?.signal;
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(body.subarray(0, 1024)));
          signal?.addEventListener("abort", () => controller.error(new DOMException("aborted", "AbortError")));
        },
      });
      return new Response(stream, { status: 200 });
    };
    const run = downloadSpeechFile(dir, fake, { ...roomy, fetchImpl });
    await new Promise((r) => setTimeout(r, 50));
    expect(speechDownloadProgress()).toEqual([{ id: fake.id, received: 1024, total: fake.bytes }]);
    await expect(downloadSpeechFile(dir, fake, roomy)).rejects.toThrow(/already downloading/);
    expect(cancelSpeechDownload(fake.id)).toBe(true);
    await expect(run).rejects.toThrow(/cancelled/);
    expect(readdirSync(path.join(dir, "models"))).toEqual([]);
    expect(speechDownloadProgress()).toEqual([]);
    expect(cancelSpeechDownload(fake.id)).toBe(false);
  });
});

describe("where each model stands", () => {
  it("tells a CallbackIQ download from a copy Handy already has", async () => {
    const dir = dataDir();
    const handy = path.join(dir, "handy");
    mkdirSync(handy);
    const [first, second] = SPEECH_DOWNLOADS;
    writeFileSync(path.join(handy, first!.fileName), body);
    mkdirSync(path.join(dir, "models"));
    writeFileSync(path.join(dir, "models", second!.fileName), body);
    const found = await discoverSpeechModels({ dataDir: dir, handyDirs: [handy], hfCacheDirs: [] });
    const states = downloadStates(dir, found);
    expect(states.get(first!.id)).toEqual({ kind: "elsewhere", source: "handy" });
    expect(states.get(second!.id)?.kind).toBe("downloaded");
    expect(states.get(SPEECH_DOWNLOADS[2]!.id)).toEqual({ kind: "missing" });

    await removeSpeechModel(dir, second!.id);
    expect(existsSync(path.join(dir, "models", second!.fileName))).toBe(false);
    await removeSpeechModel(dir, first!.id);
    expect(existsSync(path.join(handy, first!.fileName))).toBe(true);
  });
});
