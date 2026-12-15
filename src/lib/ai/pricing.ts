/*
 * Claude API list prices, used to estimate what each Claude run cost.
 *
 * Source: https://platform.claude.com/docs/en/about-claude/pricing (checked
 * 2026-12-13). Prices change: edit this table when they do and bump
 * PRICE_TABLE_VERSION. Each usage row stores the cost worked out when the run
 * happened plus this version, so editing the table never changes history.
 *
 * These are list prices for the Claude API (first party, global routing). A
 * negotiated discount, monthly plan credits or another platform (Bedrock,
 * Vertex) change what is actually billed, so the app calls the result an
 * estimate.
 */

export const PRICE_TABLE_VERSION = "2026-12-13";

/** US dollars per million tokens. */
export interface ModelPrice {
  input: number;
  /** Writing to the 5-minute prompt cache (1.25x input). */
  cacheWrite5m: number;
  /** Writing to the 1-hour prompt cache (2x input). */
  cacheWrite1h: number;
  /** Reading from the prompt cache. */
  cacheRead: number;
  output: number;
}

interface PriceEntry extends ModelPrice {
  label: string;
  /** Prices for a prompt over `threshold` input tokens (Claude Haiku 5.5 only). */
  longContext?: { threshold: number } & ModelPrice;
}

/** Web search: $10 per 1,000 searches, on top of tokens. */
export const WEB_SEARCH_USD_PER_SEARCH = 0.01;

export const MODEL_PRICES: Readonly<Record<string, PriceEntry>> = {
  "claude-fable-5-2": { label: "Claude Fable 5.2", input: 8, cacheWrite5m: 10, cacheWrite1h: 16, cacheRead: 0.2, output: 40 },
  "claude-fable-5-1": { label: "Claude Fable 5.1", input: 10, cacheWrite5m: 12.5, cacheWrite1h: 20, cacheRead: 0.25, output: 50 },
  "claude-fable-5": { label: "Claude Fable 5", input: 10, cacheWrite5m: 12.5, cacheWrite1h: 20, cacheRead: 1, output: 50 },
  "claude-opus-5-5": { label: "Claude Opus 5.5", input: 4, cacheWrite5m: 5, cacheWrite1h: 8, cacheRead: 0.2, output: 20 },
  "claude-opus-5": { label: "Claude Opus 5", input: 5, cacheWrite5m: 6.25, cacheWrite1h: 10, cacheRead: 0.5, output: 25 },
  "claude-opus-4-8": { label: "Claude Opus 4.8", input: 5, cacheWrite5m: 6.25, cacheWrite1h: 10, cacheRead: 0.5, output: 25 },
  "claude-opus-4-7": { label: "Claude Opus 4.7", input: 5, cacheWrite5m: 6.25, cacheWrite1h: 10, cacheRead: 0.5, output: 25 },
  "claude-opus-4-6": { label: "Claude Opus 4.6", input: 5, cacheWrite5m: 6.25, cacheWrite1h: 10, cacheRead: 0.5, output: 25 },
  "claude-sonnet-5-5": { label: "Claude Sonnet 5.5", input: 2, cacheWrite5m: 2.5, cacheWrite1h: 4, cacheRead: 0.1, output: 10 },
  "claude-sonnet-5": { label: "Claude Sonnet 5", input: 2, cacheWrite5m: 2.5, cacheWrite1h: 4, cacheRead: 0.2, output: 10 },
  "claude-sonnet-4-6": { label: "Claude Sonnet 4.6", input: 3, cacheWrite5m: 3.75, cacheWrite1h: 6, cacheRead: 0.3, output: 15 },
  "claude-haiku-5-5": {
    label: "Claude Haiku 5.5",
    input: 0.1,
    cacheWrite5m: 0.125,
    cacheWrite1h: 0.2,
    cacheRead: 0.01,
    output: 0.5,
    longContext: { threshold: 100_000, input: 0.5, cacheWrite5m: 0.625, cacheWrite1h: 1, cacheRead: 0.05, output: 2.5 },
  },
  "claude-haiku-4-5": { label: "Claude Haiku 4.5", input: 1, cacheWrite5m: 1.25, cacheWrite1h: 2, cacheRead: 0.1, output: 5 },
};

/** Token counts for one API request, as the response's `usage` reports them. */
export interface RequestTokens {
  /** Uncached input only. */
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWrite5mTokens: number;
  cacheWrite1hTokens: number;
  webSearches: number;
}

/** A model id as the API returns it, mapped to the table's key (drops a date suffix such as -20251001). */
export function priceKey(model: string): string | null {
  const id = model.trim().toLowerCase();
  if (Object.hasOwn(MODEL_PRICES, id)) return id;
  const undated = id.replace(/-\d{8}$/, "");
  return Object.hasOwn(MODEL_PRICES, undated) ? undated : null;
}

function priceEntry(model: string): PriceEntry | null {
  const key = priceKey(model);
  return key ? (MODEL_PRICES[key] ?? null) : null;
}

export function modelLabel(model: string): string {
  return priceEntry(model)?.label ?? model;
}

/**
 * Estimated US dollars for one API request, or null when the model is not in
 * the table (the tokens are still recorded). Priced per request, because
 * Claude Haiku 5.5's long-prompt rate is decided per request.
 */
export function estimateRequestCost(model: string, t: RequestTokens): number | null {
  const entry = priceEntry(model);
  if (!entry) return null;
  const promptTokens = t.inputTokens + t.cacheReadTokens + t.cacheWrite5mTokens + t.cacheWrite1hTokens;
  const p: ModelPrice = entry.longContext && promptTokens > entry.longContext.threshold ? entry.longContext : entry;
  const tokensUsd =
    (t.inputTokens * p.input +
      t.cacheWrite5mTokens * p.cacheWrite5m +
      t.cacheWrite1hTokens * p.cacheWrite1h +
      t.cacheReadTokens * p.cacheRead +
      t.outputTokens * p.output) /
    1_000_000;
  return tokensUsd + t.webSearches * WEB_SEARCH_USD_PER_SEARCH;
}
