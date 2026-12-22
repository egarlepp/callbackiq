import { estimateRequestCost, modelLabel } from "../ai/pricing";

/** Typical tokens the short version takes to write, with the model's thinking. */
const OUTPUT_TOKENS = 8_000;
/** Instructions and links sent with the sheet's text. */
const BASE_INPUT_TOKENS = 3_000;
const CHARS_PER_TOKEN = 3.5;

/** One background run per sheet. */
export const shortenRunKey = (sheetId: string): string => `sheet-shorten:${sheetId}`;

/** Rough price of shortening this much text, as a sentence for the user. */
export function shortenCostNote(ai: { name: string; model: string; runs: "claude" | "service" | "local" }, chars: number): string {
  if (ai.runs === "local") return "nothing. It runs on this computer.";
  const inputTokens = BASE_INPUT_TOKENS + Math.ceil(chars / CHARS_PER_TOKEN);
  const usd =
    ai.runs === "claude"
      ? estimateRequestCost(ai.model, { inputTokens, outputTokens: OUTPUT_TOKENS, cacheReadTokens: 0, cacheWrite5mTokens: 0, cacheWrite1hTokens: 0, webSearches: 0 })
      : null;
  if (usd === null) return `one request of about ${(Math.round(inputTokens / 1_000) * 1_000).toLocaleString("en-US")} tokens on ${modelLabel(ai.model)}. The app does not know its price.`;
  return `roughly ${usd < 0.05 ? "under 5 cents" : `$${usd.toFixed(2)}`} on ${modelLabel(ai.model)}, at list prices.`;
}
