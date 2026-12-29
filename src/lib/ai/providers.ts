import { z } from "zod";
import { canSearchWeb } from "./web-search";
import { AI_FEATURES, isAiFeature, type AiFeature } from "./features";

/*
 * Which model answers each task. Claude stays the default; the user can add
 * other services (anything with an OpenAI-style chat completions API, such as
 * OpenAI, OpenRouter, Groq or a model on this computer in Ollama or LM Studio)
 * and send a task, or every task, to one of their models instead.
 *
 * A choice is stored as a short reference string:
 *   "claude:<model id>"                 a Claude model
 *   "conn:<connection id>:<model id>"   a model on one of the user's connections
 * Model ids may contain ":" (Ollama's "llama3.1:8b"), so only the first two
 * separators count.
 */

export interface AiPreset {
  id: string;
  label: string;
  baseUrl: string;
  /** Whether the service needs a key at all. */
  needsKey: boolean;
  /** Runs on this computer: nothing leaves it and runs cost nothing. */
  local: boolean;
  /** Where to get a key or set the server up. */
  help: string;
}

export const AI_PRESETS: readonly AiPreset[] = [
  { id: "ollama", label: "Ollama (this computer)", baseUrl: "http://127.0.0.1:11434/v1", needsKey: false, local: true, help: "Install Ollama, then pull a model, for example: ollama pull qwen3:14b" },
  { id: "lmstudio", label: "LM Studio (this computer)", baseUrl: "http://127.0.0.1:1234/v1", needsKey: false, local: true, help: "In LM Studio, load a model and start the local server (Developer tab)" },
  { id: "openai", label: "OpenAI", baseUrl: "https://api.openai.com/v1", needsKey: true, local: false, help: "Create a key at platform.openai.com, API keys" },
  { id: "openrouter", label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", needsKey: true, local: false, help: "Create a key at openrouter.ai, Keys" },
  { id: "groq", label: "Groq", baseUrl: "https://api.groq.com/openai/v1", needsKey: true, local: false, help: "Create a key at console.groq.com, API Keys" },
  { id: "gemini", label: "Google Gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", needsKey: true, local: false, help: "Create a key at aistudio.google.com, Get API key" },
  { id: "xai", label: "xAI Grok", baseUrl: "https://api.x.ai/v1", needsKey: true, local: false, help: "Create a key at console.x.ai" },
  { id: "custom", label: "Other (OpenAI-compatible)", baseUrl: "", needsKey: false, local: false, help: "Any server with /v1/chat/completions, such as vLLM, llama.cpp server or a company gateway" },
];

export function presetById(id: string): AiPreset | undefined {
  return AI_PRESETS.find((p) => p.id === id);
}

/**
 * Tasks that search the web. They run on Claude or on any online connection
 * whose model can search (web-search.ts), never on a model on this computer.
 */
export const WEB_SEARCH_FEATURES: ReadonlySet<AiFeature> = new Set<AiFeature>(["research-company", "research-more", "company-details", "sheet-research"]);

export type TargetRef = `claude:${string}` | `conn:${string}:${string}`;

export type ParsedTarget = { kind: "claude"; model: string } | { kind: "conn"; connectionId: string; model: string };

export function claudeRef(model: string): TargetRef {
  return `claude:${model}`;
}

export function connectionRef(connectionId: string, model: string): TargetRef {
  return `conn:${connectionId}:${model}`;
}

export function parseTargetRef(ref: string): ParsedTarget | null {
  if (ref.startsWith("claude:")) {
    const model = ref.slice("claude:".length).trim();
    return model ? { kind: "claude", model } : null;
  }
  if (ref.startsWith("conn:")) {
    const rest = ref.slice("conn:".length);
    const sep = rest.indexOf(":");
    if (sep <= 0) return null;
    const model = rest.slice(sep + 1).trim();
    return model ? { kind: "conn", connectionId: rest.slice(0, sep), model } : null;
  }
  return null;
}

const refSchema = z
  .string()
  .max(300)
  .refine((r) => parseTargetRef(r) !== null, "Not a model choice");

export const routingSchema = z.object({
  /** Every task without its own choice; null means the Claude model picked above. */
  default: refSchema.nullable().default(null),
  features: z.record(z.string(), refSchema).default({}),
});
export type AiRouting = z.output<typeof routingSchema>;

export const EMPTY_ROUTING: AiRouting = { default: null, features: {} };

/** Reads a stored routing record, dropping anything it does not recognize. */
export function parseRouting(raw: string | null): AiRouting {
  if (!raw) return { ...EMPTY_ROUTING, features: {} };
  try {
    const parsed = routingSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return { ...EMPTY_ROUTING, features: {} };
    const features: Partial<Record<AiFeature, string>> = {};
    for (const [k, v] of Object.entries(parsed.data.features)) if (isAiFeature(k)) features[k] = v;
    return { default: parsed.data.default, features };
  } catch {
    return { ...EMPTY_ROUTING, features: {} };
  }
}

/** A connection as the router needs it: where to send the request and with which key. */
export interface RouteConnection {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string | null;
  local: boolean;
}

export type ResolvedTarget =
  | { kind: "claude"; model: string }
  | { kind: "conn"; connection: RouteConnection; model: string };

/**
 * The model that answers one task. A task's own choice wins over the default;
 * a choice that names a removed connection falls back to the next level, and
 * finally to the Claude model. A web-search task also skips a choice that can't
 * search, such as a model on this computer.
 */
export function resolveTarget(
  routing: AiRouting,
  feature: AiFeature,
  claudeModel: string,
  connections: readonly RouteConnection[],
): ResolvedTarget {
  const needsWeb = WEB_SEARCH_FEATURES.has(feature);
  for (const ref of [routing.features[feature], routing.default]) {
    if (!ref) continue;
    const t = parseTargetRef(ref);
    if (!t) continue;
    if (t.kind === "claude") return { kind: "claude", model: t.model };
    const connection = connections.find((c) => c.id === t.connectionId);
    if (connection && !(needsWeb && !canSearchWeb(connection, t.model))) return { kind: "conn", connection, model: t.model };
  }
  return { kind: "claude", model: claudeModel };
}

/** Tasks grouped for the per-task picker, in the order people meet them. */
export const FEATURE_GROUPS: readonly { title: string; features: readonly AiFeature[] }[] = [
  { title: "Imports and transcripts", features: ["extract-questions", "extract-answers", "label-speakers", "transcript-sections", "hiring-process", "suggest-categories"] },
  { title: "Profile and facts", features: ["extract-facts", "web-profile-facts", "link-facts", "similar-facts"] },
  { title: "Practice and answers", features: ["score-answer", "suggest-answer", "clean-answer", "bank-answer", "clean-best-answer", "write-best-answer", "draft-stories", "mock-follow-up", "mock-interrupt", "mock-debrief", "negotiation-reply", "negotiation-debrief"] },
  { title: "Jobs and companies", features: ["analyze-job", "research-company", "research-more", "company-details", "interviewer-profile", "person-insights", "prep-questions", "brief-digest", "round-adapt", "question-match", "pack-highlights", "cv-check"] },
  { title: "Cheat sheets", features: ["sheet-research", "sheet-compose", "sheet-check", "sheet-sort", "sheet-shorten", "role-structure"] },
  { title: "After the interview", features: ["debrief-synopsis", "own-questions", "person-details", "thank-you", "lesson-score", "lesson-checks", "lesson-suggestions"] },
];

/** Every feature appears in exactly one group (a test checks this). */
export const GROUPED_FEATURES: readonly AiFeature[] = FEATURE_GROUPS.flatMap((g) => g.features);

export function featureName(feature: AiFeature): string {
  return AI_FEATURES[feature];
}
