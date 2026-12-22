import { z } from "zod";
import type { AiErrorCode } from "./client";

/*
 * A minimal client for services that speak the OpenAI-style chat completions
 * API (OpenAI, OpenRouter, Groq, Gemini's compatible endpoint, Ollama, LM
 * Studio, vLLM, llama.cpp server). Only what the app needs: one structured
 * JSON answer per call, and the list of models for the settings page.
 *
 * Like the Claude client, nothing here logs or puts prompt or response text
 * in an error message.
 */

export interface CompatTarget {
  /** Shown in errors and the usage log, e.g. "Ollama". */
  name: string;
  baseUrl: string;
  apiKey: string | null;
  model: string;
}

export interface CompatUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
}

export interface CompatResult {
  json: unknown;
  /** The model id the service reports, else the one asked for. */
  model: string;
  usage: CompatUsage;
}

export class CompatError extends Error {
  constructor(
    readonly code: AiErrorCode,
    message: string,
    readonly retryable = false,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "CompatError";
  }
}

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

const LOOPBACK = /^(localhost|127(?:\.\d{1,3}){3}|\[::1\]|::1)$/i;

/** True for an address on this computer. */
export function isLoopbackUrl(baseUrl: string): boolean {
  try {
    return LOOPBACK.test(new URL(baseUrl).hostname);
  } catch {
    return false;
  }
}

/**
 * Why this address can't be used, or null. Only http(s) is accepted, and a
 * key is never sent in the clear to another computer.
 */
export function baseUrlProblem(baseUrl: string, hasKey: boolean): string | null {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    return "Enter a full address, such as http://127.0.0.1:11434/v1.";
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return "The address must start with http:// or https://.";
  if (url.username || url.password) return "Put the key in the key field, not in the address.";
  if (url.protocol === "http:" && hasKey && !isLoopbackUrl(baseUrl)) {
    return "A key is only sent over https, or over http to this computer (localhost or 127.0.0.1).";
  }
  return null;
}

export function endpoint(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/+$/, "")}${path}`;
}

export function headers(apiKey: string | null): Record<string, string> {
  const h: Record<string, string> = { "content-type": "application/json", accept: "application/json" };
  if (apiKey) h.authorization = `Bearer ${apiKey}`;
  return h;
}

export function statusError(name: string, status: number): CompatError {
  if (status === 401 || status === 403) return new CompatError("NO_API_KEY", `${name} rejected the key (status ${status})`);
  if (status === 429) return new CompatError("RATE_LIMITED", `${name} is rate limiting requests`, true);
  if (status === 404) return new CompatError("API_ERROR", `${name} does not know that model or address (status 404)`);
  return new CompatError("API_ERROR", `${name} returned an error (status ${status})`, status >= 500);
}

export async function send(fetchImpl: FetchLike, target: { name: string }, url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetchImpl(url, init);
  } catch (cause) {
    if (cause instanceof Error && (cause.name === "TimeoutError" || cause.name === "AbortError")) {
      throw new CompatError("NETWORK", `${target.name} did not answer in time`, true, { cause });
    }
    throw new CompatError("NETWORK", `Could not reach ${target.name}`, true, { cause });
  }
}

/**
 * Whether a JSON schema meets OpenAI's strict mode rules (every property
 * required, no extra properties), so strict can be asked for only when the
 * service would accept the schema.
 */
export function isStrictCompatible(schema: unknown): boolean {
  if (Array.isArray(schema)) return schema.every(isStrictCompatible);
  if (!schema || typeof schema !== "object") return true;
  const s = schema as Record<string, unknown>;
  if (s.type === "object" || s.properties) {
    const props = (s.properties ?? {}) as Record<string, unknown>;
    const required = Array.isArray(s.required) ? (s.required as string[]) : [];
    if (s.additionalProperties !== false) return false;
    if (Object.keys(props).some((k) => !required.includes(k))) return false;
  }
  return Object.entries(s).every(([k, v]) => k === "required" || isStrictCompatible(v));
}

/** The JSON schema sent to the service, from the zod schema the app validates with. */
export function jsonSchemaFor(schema: z.ZodType): Record<string, unknown> {
  const out = z.toJSONSchema(schema, { target: "draft-7", unrepresentable: "any" }) as Record<string, unknown>;
  delete out.$schema;
  return out;
}

/**
 * The JSON object in a reply. Local models often wrap it in a code fence or
 * put their reasoning in <think> tags first; both are removed.
 */
export function extractJson(text: string): unknown {
  let t = text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(t);
  if (fence?.[1]) t = fence[1].trim();
  try {
    return JSON.parse(t);
  } catch {
    const start = t.indexOf("{");
    const end = t.lastIndexOf("}");
    if (start >= 0 && end > start) return JSON.parse(t.slice(start, end + 1));
    throw new SyntaxError("No JSON object in the reply");
  }
}

const completionSchema = z.object({
  model: z.string().optional(),
  choices: z
    .array(
      z.object({
        finish_reason: z.string().nullable().optional(),
        message: z.object({ content: z.string().nullable().optional(), refusal: z.string().nullable().optional() }).optional(),
      }),
    )
    .min(1),
  usage: z
    .object({
      prompt_tokens: z.number().optional(),
      completion_tokens: z.number().optional(),
      prompt_tokens_details: z.object({ cached_tokens: z.number().optional() }).nullable().optional(),
    })
    .nullable()
    .optional(),
});

export interface CompatRequest {
  system: string;
  input: string;
  schema: z.ZodType;
  timeoutMs: number;
}

/**
 * Asks for one JSON answer that matches the schema. The schema goes both in
 * response_format and in the system prompt, because some servers ignore
 * response_format. A server that rejects json_schema is asked again with
 * plain JSON mode. Validation against the zod schema is the caller's job.
 */
export async function compatStructured(target: CompatTarget, req: CompatRequest, fetchImpl: FetchLike = fetch): Promise<CompatResult> {
  const jsonSchema = jsonSchemaFor(req.schema);
  const system = `${req.system}\n\nReply with one JSON object only, no other text. It must match this JSON schema:\n${JSON.stringify(jsonSchema)}`;
  const base = {
    model: target.model,
    messages: [
      { role: "system", content: system },
      { role: "user", content: req.input },
    ],
    stream: false,
  };
  const formats = [
    { type: "json_schema", json_schema: { name: "answer", schema: jsonSchema, strict: isStrictCompatible(jsonSchema) } },
    { type: "json_object" },
  ];

  let response: Response | null = null;
  for (const response_format of formats) {
    response = await send(fetchImpl, target, endpoint(target.baseUrl, "/chat/completions"), {
      method: "POST",
      headers: headers(target.apiKey),
      body: JSON.stringify({ ...base, response_format }),
      signal: AbortSignal.timeout(req.timeoutMs),
    });
    // 400/422 here usually means "this server or model does not take json_schema": try JSON mode once.
    if ((response.status === 400 || response.status === 422) && response_format.type === "json_schema") {
      await response.body?.cancel();
      continue;
    }
    break;
  }
  if (!response) throw new CompatError("API_ERROR", `${target.name} returned nothing`);
  if (!response.ok) {
    await response.body?.cancel();
    throw statusError(target.name, response.status);
  }

  let body: z.infer<typeof completionSchema>;
  try {
    const parsed = completionSchema.safeParse(await response.json());
    if (!parsed.success) throw new Error("shape");
    body = parsed.data;
  } catch (cause) {
    throw new CompatError("INVALID_OUTPUT", `${target.name} sent a reply the app could not read`, true, { cause });
  }
  const [choice] = body.choices;
  if (!choice) throw new CompatError("INVALID_OUTPUT", `${target.name} sent no answer`, true);
  const usage: CompatUsage = {
    inputTokens: Math.max(0, (body.usage?.prompt_tokens ?? 0) - (body.usage?.prompt_tokens_details?.cached_tokens ?? 0)),
    outputTokens: body.usage?.completion_tokens ?? 0,
    cacheReadTokens: body.usage?.prompt_tokens_details?.cached_tokens ?? 0,
  };
  const model = body.model ?? target.model;
  if (choice.message?.refusal || choice.finish_reason === "content_filter") {
    throw Object.assign(new CompatError("REFUSED", `${target.name} declined this request`), { usage, model });
  }
  if (choice.finish_reason === "length") {
    throw Object.assign(new CompatError("TRUNCATED", `${target.name} stopped before finishing; the model's output or context limit is too small`, true), { usage, model });
  }
  const content = choice.message?.content ?? "";
  try {
    return { json: extractJson(content), model, usage };
  } catch (cause) {
    throw Object.assign(new CompatError("INVALID_OUTPUT", `${target.name} did not reply with JSON`, true, { cause }), { usage, model });
  }
}

const modelListSchema = z.object({ data: z.array(z.object({ id: z.string() })) });

/** The models the service offers, sorted. Doubles as the connection check: it needs the key but costs nothing. */
export async function compatListModels(target: Omit<CompatTarget, "model">, fetchImpl: FetchLike = fetch): Promise<string[]> {
  const response = await send(fetchImpl, target, endpoint(target.baseUrl, "/models"), {
    method: "GET",
    headers: headers(target.apiKey),
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw statusError(target.name, response.status);
  }
  const parsed = modelListSchema.safeParse(await response.json().catch(() => null));
  if (!parsed.success) throw new CompatError("INVALID_OUTPUT", `${target.name} did not return a model list at ${endpoint(target.baseUrl, "/models")}`);
  return [...new Set(parsed.data.data.map((m) => m.id))].sort((a, b) => a.localeCompare(b));
}
