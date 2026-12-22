import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { LinkedInExportError } from "../ingest/linkedin";
import { UnsupportedFileError } from "../ingest/parse";
import { AiError, ClaudeClient, type UsageEvent } from "../ai/client";
import type { AiFeature } from "../ai/features";
import { EMPTY_ROUTING, resolveTarget, type AiRouting, type RouteConnection } from "../ai/providers";
import { getAiRouting } from "../services/settings";
import { recordClaudeUsage } from "../services/claude-usage";
import { lastRunTitle } from "../services/ai-runs";
import { recordSpeechRun } from "../services/speech-runs";
import type { SpeechTranscriber } from "../speech/adapter";
import { loggedTranscriber, type SpeechRunKind } from "../speech/run-log";
import { loadConfig, type AppConfig } from "../config";
import { loadRubrics, type Rubric } from "../rubrics";
import { listUserRubrics } from "../services/user-rubrics";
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

/** The shipped rubric files, read once. */
export function fileRubrics(): Rubric[] {
  rubricsCache ??= loadRubrics();
  return rubricsCache;
}

/**
 * Every installed rubric: the shipped files plus your own versions from the
 * vault (while it is unlocked). The newest version of each is the one new
 * scores use.
 */
export function rubrics(): Rubric[] {
  const files = fileRubrics();
  const ctx = appRuntime().peek();
  return ctx ? [...files, ...listUserRubrics(ctx.database.db)] : files;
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
  /** True when AI tasks can run: a Claude key is set, or some task goes to one of the user's other connections. */
  ready: boolean;
}

/**
 * The key and model in use. A key saved in Settings wins over ANTHROPIC_API_KEY;
 * a model chosen in Settings wins over CLAUDE_MODEL. Needs the vault unlocked
 * to read Settings; when locked, only the environment is considered.
 */
async function resolveClaude(): Promise<{ status: ClaudeStatus; apiKey: string | null; connections: RouteConnection[]; routing: AiRouting }> {
  const config = appConfig();
  const runtime = appRuntime();
  let saved: ClaudeSettings = { apiKey: null, model: null, connections: [] };
  let routing: AiRouting = EMPTY_ROUTING;
  if ((await runtime.status()) === "unlocked") {
    const ctx = runtime.require();
    saved = await ctx.settings.read();
    routing = getAiRouting(ctx.database.db);
  }
  const envKey = process.env.ANTHROPIC_API_KEY?.trim() || null;
  const apiKey = saved.apiKey ?? envKey;
  return {
    apiKey,
    connections: saved.connections.map(({ id, name, baseUrl, apiKey: key, local }) => ({ id, name, baseUrl, apiKey: key, local })),
    routing,
    status: {
      keySource: saved.apiKey ? "vault" : envKey ? "env" : null,
      model: saved.model ?? config.claudeModel,
      maskedKey: apiKey ? maskApiKey(apiKey) : null,
      ready: Boolean(apiKey) || usesConnection(routing, saved.connections.length),
    },
  };
}

function usesConnection(routing: AiRouting, connectionCount: number): boolean {
  return connectionCount > 0 && [routing.default, ...Object.values(routing.features)].some((ref) => ref?.startsWith("conn:"));
}

export async function claudeStatus(): Promise<ClaudeStatus> {
  return (await resolveClaude()).status;
}

export interface TaskAi {
  /** False when the task goes to Claude and no Claude key is set. */
  ready: boolean;
  /** Who answers, for a sentence: "Claude", or the connection's name. */
  name: string;
  /** The model picked for the task. */
  model: string;
  /** Where it runs: Claude (list prices are known), a service of the user's, or this computer. */
  runs: "claude" | "service" | "local";
}

/** Who answers each of these tasks, and whether it can run now. */
export async function aiForTasks<F extends AiFeature>(features: readonly F[]): Promise<Record<F, TaskAi>> {
  const { apiKey, status, connections, routing } = await resolveClaude();
  const entries = features.map((f): [F, TaskAi] => {
    const t = resolveTarget(routing, f, status.model, connections);
    return [
      f,
      t.kind === "claude"
        ? { ready: apiKey !== null, name: "Claude", model: t.model, runs: "claude" }
        : { ready: true, name: t.connection.name, model: t.model, runs: t.connection.local ? "local" : "service" },
    ];
  });
  return Object.fromEntries(entries) as Record<F, TaskAi>;
}

/**
 * The AI client, or null when nothing can answer: no Claude key saved in
 * Settings or set in the environment, and no task sent to one of the user's
 * own connections. Each task goes to the model picked for it in Settings.
 * Every run is written to the usage log (Settings, AI usage); pass the job's
 * id when the action belongs to one.
 */
export async function claudeClient(opts: { roleId?: string | null } = {}): Promise<ClaudeClient | null> {
  const { apiKey, status, connections, routing } = await resolveClaude();
  if (!apiKey && !usesConnection(routing, connections.length)) return null;
  return new ClaudeClient({
    apiKey: apiKey ?? undefined,
    model: status.model,
    onUsage: usageSink(opts.roleId ?? null),
    route: (feature) => resolveTarget(routing, feature, status.model, connections),
  });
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

/**
 * Wraps a transcriber so each run lands in the speech run log
 * (Settings > Speech model). A locked vault or a write error drops the row.
 */
export function withSpeechRunLog(transcriber: SpeechTranscriber, kind: SpeechRunKind): SpeechTranscriber;
export function withSpeechRunLog(transcriber: SpeechTranscriber | null, kind: SpeechRunKind): SpeechTranscriber | null;
export function withSpeechRunLog(transcriber: SpeechTranscriber | null, kind: SpeechRunKind): SpeechTranscriber | null {
  if (!transcriber) return null;
  return loggedTranscriber(transcriber, kind, (event) => {
    try {
      recordSpeechRun(appRuntime().require().database.db, event);
    } catch (err) {
      console.warn(`[speech] could not record a ${event.kind} run: ${err instanceof Error ? err.name : "error"}`);
    }
  });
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
  NO_API_KEY: "Claude rejected the API key, or none is set. Add your key in Settings, AI models, or pick another AI service for this task there.",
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
/** What to say when another AI service fails. A switch, not a lookup table, so no message is chosen by a computed key. */
function connectionMessage(code: AiError["code"], n: string): string {
  switch (code) {
    case "NO_API_KEY":
      return `${n} rejected the key. Check the connection in Settings, AI models.`;
    case "RATE_LIMITED":
      return `${n} is rate limiting requests. Wait a minute and try again.`;
    case "NETWORK":
      return `Could not reach ${n}. If it runs on this computer, check that its server is started.`;
    case "TRUNCATED":
      return `${n} stopped before finishing. The model's context or output limit may be too small for this text (in Ollama, raise the context length).`;
    case "INVALID_OUTPUT":
      return `${n} did not reply in the shape the app needs. Try again, or pick a larger model for this task in Settings, AI models.`;
    case "REFUSED":
      return `${n} declined this request.`;
    default:
      return `${n} returned an error. Check the connection in Settings, AI models.`;
  }
}

/** What to say for a bare error code, where which AI service failed is no longer known. */
function codeMessage(code: string): string {
  switch (code) {
    case "NO_API_KEY":
      return "No AI service is connected for this, or it rejected the key. Check Settings, AI models.";
    case "RATE_LIMITED":
      return "The AI service is rate limiting requests. Wait a minute and try again.";
    case "NETWORK":
      return "Could not reach the AI service. Check your connection, or its server if it runs on this computer.";
    case "INVALID_OUTPUT":
      return "The AI returned something unexpected. Try again.";
    case "REFUSED":
      return "The AI declined this request.";
    case "API_ERROR":
      return "The AI service returned an error. Try again.";
    default:
      return AI_MESSAGES[code] ?? code;
  }
}

export function friendlyError(err: unknown): string {
  if (err instanceof VaultError) return VAULT_MESSAGES[err.code] ?? "Vault error.";
  if (err instanceof AiError && err.provider) {
    // Written for the user where it is thrown: it says which model to pick instead.
    if (err.code === "NO_WEB_SEARCH") return err.message;
    return connectionMessage(err.code, err.provider);
  }
  if (err instanceof AiError) return AI_MESSAGES[err.code] ?? "Claude API error.";
  if (typeof err === "string") return codeMessage(err);
  if (err instanceof UnsupportedFileError || err instanceof LinkedInExportError) return err.message;
  if (err instanceof ZodError) return err.issues[0]?.message ?? "Some fields are not valid.";
  if (err instanceof Error) return err.message;
  return "Something went wrong.";
}

/**
 * The hover line for an AI button: when the AI action keyed `key` last ran
 * (such as "analyze-job:<roleId>"). For server components; empty while locked.
 */
export function aiLastRun(key: string): string {
  try {
    return lastRunTitle(appRuntime().require().database.db, key);
  } catch {
    return "";
  }
}
