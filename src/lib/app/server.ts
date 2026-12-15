import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { LinkedInExportError } from "../ingest/linkedin";
import { UnsupportedFileError } from "../ingest/parse";
import { AiError, ClaudeClient, type UsageEvent } from "../ai/client";
import { recordClaudeUsage } from "../services/claude-usage";
import { loadConfig, type AppConfig } from "../config";
import { loadRubrics, type Rubric } from "../rubrics";
import { maskApiKey, type ClaudeSettings } from "../settings/claude-settings";
import { VaultError } from "../vault/errors";
import { getRuntime, type AppRuntime, type UnlockedContext } from "./runtime";

/*
 * Server-only helpers shared by pages and server actions. Pages that touch
 * data call requireUnlocked(), which sends the user to setup or unlock first.
 */

let rubricsCache: Rubric[] | null = null;

export function appConfig(): AppConfig {
  return loadConfig();
}

export function appRuntime(): AppRuntime {
  return getRuntime(appConfig());
}

export function rubrics(): Rubric[] {
  rubricsCache ??= loadRubrics();
  return rubricsCache;
}

export async function requireUnlocked(): Promise<UnlockedContext> {
  const runtime = appRuntime();
  const status = await runtime.status();
  if (status === "uninitialized") redirect("/setup");
  if (status === "locked") redirect("/unlock");
  return runtime.require();
}

export interface ClaudeStatus {
  /** Where the API key comes from: entered in Settings (vault), ANTHROPIC_API_KEY, or nowhere. */
  keySource: "vault" | "env" | null;
  model: string;
  /** The end of the key in use, for display only. */
  maskedKey: string | null;
}

/**
 * The key and model in use. A key saved in Settings wins over ANTHROPIC_API_KEY;
 * a model chosen in Settings wins over CLAUDE_MODEL. Needs the vault unlocked
 * to read Settings; when locked, only the environment is considered.
 */
async function resolveClaude(): Promise<{ status: ClaudeStatus; apiKey: string | null }> {
  const config = appConfig();
  const runtime = appRuntime();
  let saved: ClaudeSettings = { apiKey: null, model: null };
  if ((await runtime.status()) === "unlocked") saved = await runtime.require().settings.read();
  const envKey = process.env.ANTHROPIC_API_KEY?.trim() || null;
  const apiKey = saved.apiKey ?? envKey;
  return {
    apiKey,
    status: {
      keySource: saved.apiKey ? "vault" : envKey ? "env" : null,
      model: saved.model ?? config.claudeModel,
      maskedKey: apiKey ? maskApiKey(apiKey) : null,
    },
  };
}

export async function claudeStatus(): Promise<ClaudeStatus> {
  return (await resolveClaude()).status;
}

/**
 * A Claude client, or null when no API key is saved in Settings or set in the
 * environment. Every run it makes is written to the usage log (Settings,
 * Claude usage); pass the job's id when the action belongs to one.
 */
export async function claudeClient(opts: { roleId?: string | null } = {}): Promise<ClaudeClient | null> {
  const { apiKey, status } = await resolveClaude();
  if (!apiKey) return null;
  return new ClaudeClient({ apiKey, model: status.model, onUsage: usageSink(opts.roleId ?? null) });
}

/** Writes each run to the usage log. A locked vault or a write error drops the row and logs no content. */
function usageSink(roleId: string | null): (event: UsageEvent) => void {
  return (event) => {
    try {
      const runtime = appRuntime();
      const db = runtime.require().database.db;
      try {
        recordClaudeUsage(db, event, roleId);
      } catch {
        // The job may have been deleted while Claude was working: keep the row without it.
        recordClaudeUsage(db, event, null);
      }
    } catch (err) {
      console.warn(`[usage] could not record a ${event.feature} run: ${err instanceof Error ? err.name : "error"}`);
    }
  };
}

const VAULT_MESSAGES: Partial<Record<VaultError["code"], string>> = {
  WRONG_PASSPHRASE: "That passphrase is not right.",
  WRONG_RECOVERY_KEY: "That recovery key is not right.",
  INVALID_RECOVERY_KEY_FORMAT: "A recovery key is 32 letters and digits in groups of four.",
  WEAK_PASSPHRASE: "Use a passphrase of at least 12 characters.",
  ALREADY_INITIALIZED: "The vault is already set up. Unlock it instead.",
  NOT_INITIALIZED: "The vault is not set up yet.",
  LOCKED: "The vault locked. Unlock it and try again.",
  CORRUPT: "The vault files look damaged. Restore data/ from a backup.",
  WRONG_DATABASE_KEY: "The database does not match this vault's key.",
};

const AI_MESSAGES: Partial<Record<string, string>> = {
  NO_API_KEY: "Claude rejected the API key, or none is set. Add your key in Settings, Claude API.",
  RATE_LIMITED: "Claude is rate limiting requests. Wait a minute and try again.",
  NETWORK: "Could not reach the Claude API. Check your connection.",
  TRUNCATED: "The response was cut off. Try splitting the transcript into two parts.",
  INVALID_OUTPUT: "Claude returned something unexpected. Try again.",
  REFUSED: "Claude declined this request.",
  API_ERROR: "The Claude API returned an error. Try again.",
  ALREADY_REVIEWED: "This source was already reviewed.",
  NO_TEXT: "This source has no text.",
  NOT_FOUND: "Source not found.",
};

/** A message safe to show the user: never contains source text or key material. */
export function friendlyError(err: unknown): string {
  if (err instanceof VaultError) return VAULT_MESSAGES[err.code] ?? "Vault error.";
  if (err instanceof AiError) return AI_MESSAGES[err.code] ?? "Claude API error.";
  if (typeof err === "string") return AI_MESSAGES[err] ?? err;
  if (err instanceof UnsupportedFileError || err instanceof LinkedInExportError) return err.message;
  if (err instanceof ZodError) return err.issues[0]?.message ?? "Some fields are not valid.";
  if (err instanceof Error) return err.message;
  return "Something went wrong.";
}
