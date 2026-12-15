import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod";
import type { AiFeature } from "./features";
import { estimateRequestCost, PRICE_TABLE_VERSION, type RequestTokens } from "./pricing";

export const DEFAULT_MODEL = "claude-opus-5-5";

export type AiErrorCode = "NO_API_KEY" | "REFUSED" | "TRUNCATED" | "INVALID_OUTPUT" | "RATE_LIMITED" | "API_ERROR" | "NETWORK";

/** Errors from Claude calls. Messages never include prompt or response content. */
export class AiError extends Error {
  readonly code: AiErrorCode;
  readonly retryable: boolean;

  constructor(code: AiErrorCode, message: string, options?: { cause?: unknown; retryable?: boolean }) {
    super(message, { cause: options?.cause });
    this.name = "AiError";
    this.code = code;
    this.retryable = options?.retryable ?? false;
  }
}

/** Upper bound for one structured call. Extraction of a long interview can take several minutes. */
export const REQUEST_TIMEOUT_MS = 15 * 60_000;

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export interface StructuredRequest<S extends z.ZodType> {
  /** Which app feature is asking, for the usage log. */
  feature: AiFeature;
  /** Stable instructions first (rubric, profile) so prompt caching can reuse them. */
  system: string;
  /** Per-call content, e.g. the transcript or the answer being scored. */
  input: string;
  schema: S;
  effort?: Effort;
  maxTokens?: number;
}

export interface StructuredResult<T> {
  data: T;
  model: string;
  usage: { inputTokens: number; outputTokens: number; cacheReadTokens: number };
}

export interface WebSearchRequest {
  /** Which app feature is asking, for the usage log. */
  feature: AiFeature;
  system: string;
  input: string;
  /** Most searches Claude may run for this request. Each costs money on top of tokens. */
  maxSearches: number;
  effort?: Effort;
  maxTokens?: number;
}

export interface WebSearchResult {
  /** Claude's answer, the text blocks joined in order. */
  text: string;
  /** Pages the answer cites, in first-cited order. */
  cited: { title: string; url: string }[];
  /** Every page the searches returned, in order. */
  found: { title: string; url: string }[];
  /** Each stretch of the answer that cites pages, with the pages it cites, in order. */
  segments: { text: string; urls: string[] }[];
  searchCount: number;
  model: string;
}

/** Resumes after a paused server-tool turn at most this many times. */
const MAX_PAUSE_RESUMES = 4;

/**
 * One Claude run as the usage log records it: metadata only, never prompt or
 * response text. A run is one app action, which can be several API requests
 * (a web search that pauses and resumes).
 */
export interface UsageEvent {
  feature: AiFeature;
  /** The model the app asked for. */
  model: string;
  /** The model that answered, which differs when the API fell back after a decline. Null when no response came back. */
  servedModel: string | null;
  /** "ok", or the AiError code the run ended with. */
  status: "ok" | AiErrorCode;
  requests: number;
  tokens: RequestTokens;
  /** Estimated US dollars at list price; null when a model is missing from the price table. */
  costUsd: number | null;
  priceVersion: string;
  startedAt: Date;
  durationMs: number;
}

/** Receives each finished run. Must not throw; errors are swallowed so logging can never break a Claude call. */
export type UsageSink = (event: UsageEvent) => void;

export interface ClaudeClientOptions {
  apiKey?: string;
  model?: string;
  /** Inject a preconfigured SDK client (tests). */
  sdk?: Anthropic;
  /** Where each run's token counts and estimated cost go (the usage log). */
  onUsage?: UsageSink;
}

type ResponseUsage = Anthropic.Beta.BetaUsage;

/** Token counts from one response. Cache writes without a TTL breakdown count as 5-minute writes, the API default. */
export function tokensFromUsage(u: ResponseUsage | null | undefined): RequestTokens {
  const cacheWrite = u?.cache_creation_input_tokens ?? 0;
  const write1h = u?.cache_creation?.ephemeral_1h_input_tokens ?? 0;
  const write5m = u?.cache_creation ? (u.cache_creation.ephemeral_5m_input_tokens ?? 0) : cacheWrite;
  return {
    inputTokens: u?.input_tokens ?? 0,
    outputTokens: u?.output_tokens ?? 0,
    cacheReadTokens: u?.cache_read_input_tokens ?? 0,
    cacheWrite5mTokens: write5m,
    cacheWrite1hTokens: write1h,
    webSearches: u?.server_tool_use?.web_search_requests ?? 0,
  };
}

/** Adds up the requests of one run and reports it once. */
class UsageTally {
  private readonly startedAt = new Date();
  private readonly tokens: RequestTokens = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWrite5mTokens: 0,
    cacheWrite1hTokens: 0,
    webSearches: 0,
  };
  private requests = 0;
  private cost: number | null = 0;
  private servedModel: string | null = null;
  private done = false;

  constructor(
    private readonly feature: AiFeature,
    private readonly model: string,
    private readonly sink: UsageSink | undefined,
  ) {}

  add(response: { model: string; usage: ResponseUsage }): void {
    this.requests += 1;
    this.servedModel = response.model;
    const t = tokensFromUsage(response.usage);
    for (const k of Object.keys(t) as (keyof RequestTokens)[]) this.tokens[k] += t[k];
    const c = estimateRequestCost(response.model, t);
    this.cost = this.cost === null || c === null ? null : this.cost + c;
  }

  /** A request that failed before a response came back (rate limit, network). Billed nothing. */
  failedRequest(): void {
    this.requests += 1;
  }

  finish(status: UsageEvent["status"]): void {
    if (this.done || !this.sink) return;
    this.done = true;
    try {
      this.sink({
        feature: this.feature,
        model: this.model,
        servedModel: this.servedModel,
        status,
        requests: this.requests,
        tokens: { ...this.tokens },
        costUsd: this.cost,
        priceVersion: PRICE_TABLE_VERSION,
        startedAt: this.startedAt,
        durationMs: Date.now() - this.startedAt.getTime(),
      });
    } catch {
      // The usage log must never break the feature that called Claude.
    }
  }
}

/**
 * Thin wrapper over the Anthropic SDK for the app's structured calls
 * (extraction, profile building, scoring). Every call returns schema-validated
 * data or throws an AiError; it never logs prompt or response text.
 */
export class ClaudeClient {
  private readonly sdk: Anthropic;
  private readonly onUsage: UsageSink | undefined;
  readonly model: string;

  constructor(opts: ClaudeClientOptions = {}) {
    const apiKey = opts.apiKey ?? process.env.ANTHROPIC_API_KEY;
    if (!opts.sdk && !apiKey) {
      throw new AiError("NO_API_KEY", "ANTHROPIC_API_KEY is not set. Add it to .env.local.");
    }
    this.sdk = opts.sdk ?? new Anthropic({ apiKey });
    this.model = opts.model ?? process.env.CLAUDE_MODEL ?? DEFAULT_MODEL;
    this.onUsage = opts.onUsage;
  }

  /** Runs one app action against Claude and reports its usage, whether it succeeds or fails. */
  private async tracked<T>(feature: AiFeature, run: (tally: UsageTally) => Promise<T>): Promise<T> {
    const tally = new UsageTally(feature, this.model, this.onUsage);
    try {
      const result = await run(tally);
      tally.finish("ok");
      return result;
    } catch (err) {
      tally.finish(err instanceof AiError ? err.code : "API_ERROR");
      throw err;
    }
  }

  /**
   * Checks that the key works and the model exists, without generating any
   * tokens (a models lookup is free). Throws an AiError otherwise.
   */
  async checkConnection(): Promise<{ model: string; displayName: string }> {
    try {
      const info = await this.sdk.models.retrieve(this.model, {}, { timeout: 20_000 });
      return { model: info.id, displayName: info.display_name };
    } catch (err) {
      throw toAiError(err);
    }
  }

  async generateStructured<S extends z.ZodType>(req: StructuredRequest<S>): Promise<StructuredResult<z.infer<S>>> {
    return this.tracked(req.feature, (tally) => this.runStructured(req, tally));
  }

  private async runStructured<S extends z.ZodType>(req: StructuredRequest<S>, tally: UsageTally): Promise<StructuredResult<z.infer<S>>> {
    let response;
    try {
      response = await this.sdk.beta.messages.parse({
        model: this.model,
        max_tokens: req.maxTokens ?? 16_000,
        // On a policy decline, the API re-runs the request on a fallback model.
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        thinking: { type: "adaptive" },
        system: [{ type: "text", text: req.system, cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: req.input }],
        output_config: { effort: req.effort ?? "high", format: betaZodOutputFormat(req.schema) },
      },
      // An explicit timeout lets large non-streaming calls (long transcripts) through the SDK's 10-minute guard.
      { timeout: REQUEST_TIMEOUT_MS },
      );
    } catch (err) {
      tally.failedRequest();
      throw toAiError(err);
    }
    tally.add(response);

    if (response.stop_reason === "refusal") {
      throw new AiError("REFUSED", "Claude declined this request");
    }
    if (response.stop_reason === "max_tokens") {
      throw new AiError("TRUNCATED", "Response hit max_tokens before finishing; raise maxTokens", { retryable: true });
    }
    const parsed = req.schema.safeParse(response.parsed_output);
    if (!parsed.success) {
      throw new AiError("INVALID_OUTPUT", "Response did not match the expected schema", { retryable: true });
    }
    return {
      data: parsed.data,
      model: response.model,
      usage: {
        inputTokens: response.usage.input_tokens,
        outputTokens: response.usage.output_tokens,
        cacheReadTokens: response.usage.cache_read_input_tokens ?? 0,
      },
    };
  }

  /**
   * A free-text answer that may use Claude's web search tool. Search results
   * are untrusted web content: the caller treats the text as data and shows the
   * cited sources. Never logs prompt, result or response text.
   */
  async generateWithWebSearch(req: WebSearchRequest): Promise<WebSearchResult> {
    return this.tracked(req.feature, (tally) => this.runWebSearch(req, tally));
  }

  private async runWebSearch(req: WebSearchRequest, tally: UsageTally): Promise<WebSearchResult> {
    const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: req.input }];
    const textParts: string[] = [];
    const cited = new Map<string, string>();
    const found = new Map<string, string>();
    const segments: { text: string; urls: string[] }[] = [];
    let searchCount = 0;
    let model = this.model;
    for (let turn = 0; turn <= MAX_PAUSE_RESUMES; turn += 1) {
      let response: Anthropic.Beta.BetaMessage;
      try {
        response = await this.sdk.beta.messages.create(
          {
            model: this.model,
            max_tokens: req.maxTokens ?? 16_000,
            betas: ["server-side-fallback-2026-07-01"],
            fallbacks: "default",
            thinking: { type: "adaptive" },
            system: [{ type: "text", text: req.system, cache_control: { type: "ephemeral" } }],
            messages,
            tools: [{ type: "web_search_20260318", name: "web_search", max_uses: req.maxSearches }],
            output_config: { effort: req.effort ?? "medium" },
          },
          { timeout: REQUEST_TIMEOUT_MS },
        );
      } catch (err) {
        tally.failedRequest();
        throw toAiError(err);
      }
      tally.add(response);
      model = response.model;
      searchCount += response.usage.server_tool_use?.web_search_requests ?? 0;
      for (const block of response.content) {
        if (block.type === "text") {
          textParts.push(block.text);
          const urls: string[] = [];
          for (const c of block.citations ?? []) {
            if (c.type !== "web_search_result_location") continue;
            if (!cited.has(c.url)) cited.set(c.url, c.title ?? c.url);
            if (!urls.includes(c.url)) urls.push(c.url);
          }
          if (urls.length && block.text.trim()) segments.push({ text: block.text.trim(), urls });
        } else if (block.type === "web_search_tool_result" && Array.isArray(block.content)) {
          for (const r of block.content) if (!found.has(r.url)) found.set(r.url, r.title);
        }
      }
      if (response.stop_reason === "refusal") throw new AiError("REFUSED", "Claude declined this request");
      if (response.stop_reason === "max_tokens") {
        throw new AiError("TRUNCATED", "Response hit max_tokens before finishing; raise maxTokens", { retryable: true });
      }
      if (response.stop_reason !== "pause_turn") break;
      // The server paused its search loop: send the turn back unchanged and it carries on.
      messages.push({ role: "assistant", content: response.content });
      if (turn === MAX_PAUSE_RESUMES) throw new AiError("TRUNCATED", "Web search did not finish", { retryable: true });
    }
    const text = textParts.join("").trim();
    if (!text) throw new AiError("INVALID_OUTPUT", "The response had no text", { retryable: true });
    const list = (m: Map<string, string>) => [...m.entries()].map(([url, title]) => ({ url, title }));
    return { text, cited: list(cited), found: list(found), segments, searchCount, model };
  }
}

function toAiError(err: unknown): AiError {
  if (err instanceof Anthropic.RateLimitError) {
    return new AiError("RATE_LIMITED", "Rate limited by the Claude API", { cause: err, retryable: true });
  }
  if (err instanceof Anthropic.APIConnectionError) {
    return new AiError("NETWORK", "Could not reach the Claude API", { cause: err, retryable: true });
  }
  if (err instanceof Anthropic.AuthenticationError) {
    return new AiError("NO_API_KEY", "The Claude API rejected the API key", { cause: err });
  }
  if (err instanceof Anthropic.APIError) {
    const retryable = typeof err.status === "number" && err.status >= 500;
    return new AiError("API_ERROR", `Claude API error (status ${err.status ?? "unknown"})`, { cause: err, retryable });
  }
  return new AiError("API_ERROR", "Unexpected error calling the Claude API", { cause: err });
}
