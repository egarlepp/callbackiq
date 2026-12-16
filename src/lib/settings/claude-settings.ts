import { randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { deriveSubkey, open, seal, sealedBoxSchema, wipe } from "../vault/crypto";
import { VaultError } from "../vault/errors";

/*
 * Claude API settings entered in the app. The whole record (key, model) is
 * sealed with AES-256-GCM under a subkey of the vault's file key and written
 * to <dataDir>/settings/claude.json. Nothing is readable while the vault is
 * locked, and the key never appears in logs, errors or the database.
 */

export const CLAUDE_MODELS = [
  { id: "claude-fable-5-2", label: "Claude Fable 5.2", hint: "Most capable, costs most" },
  { id: "claude-opus-5-5", label: "Claude Opus 5.5", hint: "Best feedback" },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", hint: "Faster and cheaper" },
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", hint: "Quick drafts" },
] as const;

const SETTINGS_INFO = "callbackiq/settings/v1";
const AAD = "callbackiq/settings/v1/claude";
const FILE_VERSION = 1;

/**
 * Another AI service the user added: anything that speaks the OpenAI-style
 * chat completions API, such as OpenAI, OpenRouter, Groq, or a model running
 * on this computer in Ollama or LM Studio. Kept in the same sealed file as the
 * Claude key, because it can hold a key too.
 */
export const aiConnectionSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{6,40}$/),
  name: z.string().trim().min(1).max(60),
  /** A preset id from AI_PRESETS, or "custom". */
  preset: z.string().trim().min(1).max(30),
  /** Ends before /chat/completions, e.g. "http://127.0.0.1:11434/v1". */
  baseUrl: z.string().trim().url().max(300),
  apiKey: z.string().trim().min(1).max(500).nullable(),
  /** Model ids the user chose to offer in the task pickers. */
  models: z.array(z.string().trim().min(1).max(200)).max(50),
  /** What the service listed at its /models address when last checked. */
  available: z.array(z.string().trim().min(1).max(200)).max(2000).default([]),
  /** Runs on this computer and costs nothing per run, so the usage log records $0. */
  local: z.boolean(),
});
export type AiConnection = z.infer<typeof aiConnectionSchema>;

export const claudeSettingsSchema = z.object({
  apiKey: z.string().trim().min(1).max(500).nullable(),
  /** Null means use CLAUDE_MODEL from the environment, or the default. */
  model: z.string().trim().min(1).max(100).nullable(),
  /** Older settings files have none. */
  connections: z.array(aiConnectionSchema).max(20).default([]),
});
export type ClaudeSettings = z.output<typeof claudeSettingsSchema>;

const fileSchema = z.object({ v: z.literal(FILE_VERSION), box: sealedBoxSchema });

export const EMPTY_CLAUDE_SETTINGS: ClaudeSettings = { apiKey: null, model: null, connections: [] };

export class ClaudeSettingsStore {
  readonly file: string;
  private readonly key: Buffer;

  constructor(dataDir: string, fileKey: Uint8Array) {
    this.file = path.join(dataDir, "settings", "claude.json");
    this.key = deriveSubkey(fileKey, SETTINGS_INFO);
  }

  /** Wipes the settings key. Called when the vault locks. */
  dispose(): void {
    wipe(this.key);
  }

  async read(): Promise<ClaudeSettings> {
    let raw: string;
    try {
      raw = await fs.readFile(this.file, "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return { ...EMPTY_CLAUDE_SETTINGS };
      throw err;
    }
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(raw);
    } catch (cause) {
      throw new VaultError("CORRUPT", "Settings file is not valid JSON", { cause });
    }
    const parsed = fileSchema.safeParse(parsedJson);
    if (!parsed.success) throw new VaultError("CORRUPT", "Settings file does not match the expected format");
    const plain = open(this.key, parsed.data.box, AAD);
    try {
      const settings = claudeSettingsSchema.safeParse(JSON.parse(plain.toString("utf8")));
      if (!settings.success) throw new VaultError("CORRUPT", "Settings record does not match the expected format");
      return settings.data;
    } finally {
      wipe(plain);
    }
  }

  /** Writes the settings atomically with owner-only permissions. */
  async write(settings: z.input<typeof claudeSettingsSchema>): Promise<void> {
    const valid = claudeSettingsSchema.parse(settings);
    const plain = Buffer.from(JSON.stringify(valid), "utf8");
    const box = seal(this.key, plain, AAD);
    wipe(plain);
    await fs.mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.${randomBytes(6).toString("hex")}.tmp`;
    const handle = await fs.open(tmp, "wx", 0o600);
    try {
      await handle.writeFile(JSON.stringify({ v: FILE_VERSION, box }));
      await handle.sync();
    } finally {
      await handle.close();
    }
    try {
      await fs.rename(tmp, this.file);
    } catch (err) {
      await fs.rm(tmp, { force: true });
      throw err;
    }
  }

  async update(patch: Partial<ClaudeSettings>): Promise<ClaudeSettings> {
    const current = await this.read();
    const next = { ...current, ...patch, connections: patch.connections ?? current.connections };
    await this.write(next);
    return next;
  }
}

/** Shows only the end of a key, e.g. "sk-ant-…a1B2". */
export function maskApiKey(key: string): string {
  const tail = key.slice(-4);
  return `${key.startsWith("sk-ant-") ? "sk-ant-" : ""}…${tail}`;
}

/** A connection with its key replaced by a masked hint, safe to hand to a page. */
export interface PublicAiConnection extends Omit<AiConnection, "apiKey"> {
  maskedKey: string | null;
}

export function publicConnection(c: AiConnection): PublicAiConnection {
  const { apiKey, ...rest } = c;
  return { ...rest, maskedKey: apiKey ? maskApiKey(apiKey) : null };
}
