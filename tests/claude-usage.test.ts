import type Anthropic from "@anthropic-ai/sdk";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { AiError, ClaudeClient, tokensFromUsage, type UsageEvent } from "@/lib/ai/client";
import { AI_FEATURE_IDS, featureLabel } from "@/lib/ai/features";
import { estimateRequestCost, MODEL_PRICES, modelLabel, PRICE_TABLE_VERSION, priceKey } from "@/lib/ai/pricing";
import { AppRuntime } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { claudeUsage, companies, roles } from "@/lib/db/schema";
import { CLAUDE_MODELS } from "@/lib/settings/claude-settings";
import {
  listUsage,
  monthKey,
  parseUsageFilter,
  parseUsageSort,
  recordClaudeUsage,
  usageByFeature,
  usageCsv,
  usageMonths,
  usageTotals,
} from "@/lib/services/claude-usage";
import { getMonthlyUsageLimit, setMonthlyUsageLimit } from "@/lib/services/settings";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

const zero = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWrite5mTokens: 0, cacheWrite1hTokens: 0, webSearches: 0 };

describe("price table", () => {
  it("prices every model offered in Settings", () => {
    for (const m of CLAUDE_MODELS) expect(priceKey(m.id), m.id).not.toBeNull();
  });

  it("works out Claude Opus 5.5 from each kind of token", () => {
    // 10k input at $4, 2k output at $20, 50k cache reads at $0.20, 8k 5-minute writes at $5, 3 searches at $0.01.
    const cost = estimateRequestCost("claude-opus-5-5", {
      ...zero,
      inputTokens: 10_000,
      outputTokens: 2_000,
      cacheReadTokens: 50_000,
      cacheWrite5mTokens: 8_000,
      webSearches: 3,
    });
    expect(cost).toBeCloseTo(0.04 + 0.04 + 0.01 + 0.04 + 0.03, 10);
  });

  it("uses Claude Haiku 5.5's higher prices for a prompt over 100,000 tokens", () => {
    const short = estimateRequestCost("claude-haiku-5-5", { ...zero, inputTokens: 100_000, outputTokens: 1_000_000 });
    const long = estimateRequestCost("claude-haiku-5-5", { ...zero, inputTokens: 60_000, cacheReadTokens: 40_001, outputTokens: 1_000_000 });
    expect(short).toBeCloseTo(0.01 + 0.5, 10);
    expect(long).toBeCloseTo(0.03 + 40_001 * 0.05e-6 + 2.5, 10);
  });

  it("returns null for a model it has no price for, and reads dated ids", () => {
    expect(estimateRequestCost("claude-mystery-9", { ...zero, inputTokens: 5 })).toBeNull();
    expect(priceKey("claude-haiku-4-5-20251001")).toBe("claude-haiku-4-5");
    expect(modelLabel("claude-sonnet-5-5")).toBe("Claude Sonnet 5.5");
    expect(modelLabel("toString")).toBe("toString");
  });

  it("keeps cache writes at 1.25x and 2x the input price", () => {
    for (const [id, p] of Object.entries(MODEL_PRICES)) {
      expect(p.cacheWrite5m, id).toBeCloseTo(p.input * 1.25, 6);
      expect(p.cacheWrite1h, id).toBeCloseTo(p.input * 2, 6);
    }
  });
});

describe("client usage reporting", () => {
  const schema = z.object({ ok: z.boolean() });
  const usage = {
    input_tokens: 1_000,
    output_tokens: 500,
    cache_read_input_tokens: 2_000,
    cache_creation_input_tokens: 300,
    cache_creation: { ephemeral_5m_input_tokens: 300, ephemeral_1h_input_tokens: 0 },
  };

  function clientWith(parse: () => Promise<unknown>, events: UsageEvent[]): ClaudeClient {
    const sdk = { beta: { messages: { parse } } } as unknown as Anthropic;
    return new ClaudeClient({ sdk, model: "claude-opus-5-5", onUsage: (e) => events.push(e) });
  }

  it("reports one run with tokens, cost and the feature", async () => {
    const events: UsageEvent[] = [];
    const client = clientWith(async () => ({ stop_reason: "end_turn", parsed_output: { ok: true }, model: "claude-opus-5-5", usage }), events);
    await client.generateStructured({ feature: "score-answer", system: "s", input: "i", schema });
    expect(events).toHaveLength(1);
    const [e] = events;
    expect(e).toMatchObject({ feature: "score-answer", model: "claude-opus-5-5", servedModel: "claude-opus-5-5", status: "ok", requests: 1, priceVersion: PRICE_TABLE_VERSION });
    expect(e?.tokens).toEqual({ inputTokens: 1_000, outputTokens: 500, cacheReadTokens: 2_000, cacheWrite5mTokens: 300, cacheWrite1hTokens: 0, webSearches: 0 });
    expect(e?.costUsd).toBeCloseTo((1_000 * 4 + 500 * 20 + 2_000 * 0.2 + 300 * 5) / 1e6, 10);
    // Nothing from the prompt or the answer travels with the event.
    expect(JSON.stringify(e)).not.toMatch(/"s"|"i"|ok":true/);
  });

  it("prices a fallback by the model that answered", async () => {
    const events: UsageEvent[] = [];
    const client = clientWith(async () => ({ stop_reason: "end_turn", parsed_output: { ok: true }, model: "claude-opus-4-8", usage: { input_tokens: 1_000_000, output_tokens: 0 } }), events);
    await client.generateStructured({ feature: "score-answer", system: "s", input: "i", schema });
    expect(events[0]).toMatchObject({ model: "claude-opus-5-5", servedModel: "claude-opus-4-8" });
    expect(events[0]?.costUsd).toBeCloseTo(5, 10);
  });

  it("still records a refused or truncated run, which is billed", async () => {
    const events: UsageEvent[] = [];
    const client = clientWith(async () => ({ stop_reason: "max_tokens", parsed_output: null, model: "claude-opus-5-5", usage }), events);
    await expect(client.generateStructured({ feature: "extract-questions", system: "s", input: "i", schema })).rejects.toBeInstanceOf(AiError);
    expect(events[0]).toMatchObject({ status: "TRUNCATED", requests: 1 });
    expect(events[0]?.costUsd).toBeGreaterThan(0);
  });

  it("records a request that never got a response at no cost", async () => {
    const events: UsageEvent[] = [];
    const client = clientWith(async () => {
      throw new Error("socket closed");
    }, events);
    await expect(client.generateStructured({ feature: "thank-you", system: "s", input: "i", schema })).rejects.toBeInstanceOf(AiError);
    expect(events[0]).toMatchObject({ status: "API_ERROR", requests: 1, costUsd: 0, servedModel: null });
  });

  it("never lets a broken usage sink break the call", async () => {
    const sdk = { beta: { messages: { parse: async () => ({ stop_reason: "end_turn", parsed_output: { ok: true }, model: "m", usage }) } } } as unknown as Anthropic;
    const client = new ClaudeClient({
      sdk,
      onUsage: () => {
        throw new Error("disk full");
      },
    });
    await expect(client.generateStructured({ feature: "score-answer", system: "s", input: "i", schema })).resolves.toMatchObject({ data: { ok: true } });
  });

  it("adds up every request of a paused web search, searches included", async () => {
    const events: UsageEvent[] = [];
    const replies = [
      { stop_reason: "pause_turn", content: [], model: "claude-opus-5-5", usage: { input_tokens: 2_000, output_tokens: 100, server_tool_use: { web_search_requests: 3 } } },
      { stop_reason: "end_turn", content: [{ type: "text", text: "Done." }], model: "claude-opus-5-5", usage: { input_tokens: 3_000, output_tokens: 400, server_tool_use: { web_search_requests: 2 } } },
    ];
    const sdk = { beta: { messages: { create: async () => replies.shift() } } } as unknown as Anthropic;
    const client = new ClaudeClient({ sdk, model: "claude-opus-5-5", onUsage: (e) => events.push(e) });
    await client.generateWithWebSearch({ feature: "sheet-research", system: "s", input: "i", maxSearches: 5 });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ feature: "sheet-research", requests: 2, tokens: { inputTokens: 5_000, outputTokens: 500, webSearches: 5 } });
    expect(events[0]?.costUsd).toBeCloseTo((5_000 * 4 + 500 * 20) / 1e6 + 0.05, 10);
  });

  it("treats cache writes without a TTL breakdown as 5-minute writes", () => {
    expect(tokensFromUsage({ input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 70 } as Anthropic.Beta.BetaUsage)).toMatchObject({
      cacheWrite5mTokens: 70,
      cacheWrite1hTokens: 0,
    });
  });

  it("names a feature for every Claude call in the app", () => {
    const dir = path.join(process.cwd(), "src/lib/ai");
    const used = new Set<string>();
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".ts") && n !== "client.ts")) {
      const src = readFileSync(path.join(dir, f), "utf8");
      const calls = src.match(/client\.generate(?:Structured|WithWebSearch)\(/g) ?? [];
      const named = [...src.matchAll(/feature: "([a-z-]+)"/g)].map((m) => m[1] ?? "");
      expect(named.length, f).toBe(calls.length);
      named.forEach((n) => used.add(n));
    }
    expect([...used].sort()).toEqual([...AI_FEATURE_IDS].sort());
  });
});

describe("usage log", () => {
  let cleanup: () => void;
  let runtime: AppRuntime;
  const event = (over: Partial<UsageEvent> & { at: Date; cost: number | null; input?: number }): UsageEvent => ({
    feature: over.feature ?? "score-answer",
    model: "claude-opus-5-5",
    servedModel: over.servedModel === undefined ? "claude-opus-5-5" : over.servedModel,
    status: over.status ?? "ok",
    requests: 1,
    tokens: { ...zero, inputTokens: over.input ?? 100, outputTokens: 50, cacheReadTokens: 10, cacheWrite5mTokens: 5, cacheWrite1hTokens: 1 },
    costUsd: over.cost,
    priceVersion: PRICE_TABLE_VERSION,
    startedAt: over.at,
    durationMs: 1234.6,
  });

  beforeEach(async () => {
    let dir: string;
    ({ dir, cleanup } = makeTempDir());
    runtime = new AppRuntime(loadConfig({ CALLBACKIQ_DATA_DIR: dir }));
    await runtime.setup(PASSPHRASE, FAST_KDF);
  });
  afterEach(() => {
    runtime.lock();
    cleanup();
  });

  it("stores metadata, filters by month and feature, and totals", () => {
    const db = runtime.require().database.db;
    const co = db.insert(companies).values({ name: "Fictional Robotics" }).returning().get();
    const role = db.insert(roles).values({ companyId: co.id, title: "Product Lead" }).returning().get();
    recordClaudeUsage(db, event({ at: new Date(2026, 10, 30, 23, 0), cost: 0.5 }));
    recordClaudeUsage(db, event({ at: new Date(2026, 11, 1, 0, 30), cost: 0.25, feature: "sheet-research" }), role.id);
    recordClaudeUsage(db, event({ at: new Date(2026, 11, 2), cost: null, servedModel: "claude-mystery-9" }));
    recordClaudeUsage(db, event({ at: new Date(2026, 11, 3), cost: 0, status: "RATE_LIMITED", servedModel: null }));

    const stored = db.select().from(claudeUsage).all();
    expect(stored[0]).toMatchObject({ cacheWriteTokens: 6, durationMs: 1235 });
    expect(Object.keys(stored[0] ?? {})).not.toContain("prompt");

    const dec = parseUsageFilter({ month: "2026-12" });
    expect(usageTotals(db, dec)).toMatchObject({ runs: 3, failed: 1, unpriced: 1, inputTokens: 300 });
    expect(usageTotals(db, dec).costUsd).toBeCloseTo(0.25, 10);
    expect(usageTotals(db, { month: null, feature: null }).costUsd).toBeCloseTo(0.75, 10);
    expect(usageTotals(db, { month: "2026-12", feature: "sheet-research" }).runs).toBe(1);

    const byFeature = usageByFeature(db, { month: "2026-12", feature: "sheet-research" });
    expect(byFeature.map((f) => f.label)).toEqual([featureLabel("sheet-research"), featureLabel("score-answer")]);

    const page = listUsage(db, { month: null, feature: null }, parseUsageSort(undefined, undefined), 1);
    expect(page.total).toBe(4);
    expect(page.rows[0]?.createdAt.getDate()).toBe(3);
    const research = page.rows.find((r) => r.feature === "sheet-research");
    expect(research).toMatchObject({ jobTitle: "Product Lead", companyName: "Fictional Robotics", modelLabel: "Claude Opus 5.5" });
  });

  it("keeps the row when its job is deleted", () => {
    const db = runtime.require().database.db;
    const role = db.insert(roles).values({ title: "Temp" }).returning().get();
    recordClaudeUsage(db, event({ at: new Date(), cost: 1 }), role.id);
    db.delete(roles).run();
    expect(db.select().from(claudeUsage).all()).toMatchObject([{ roleId: null, costUsd: 1 }]);
  });

  it("pages ten at a time after sorting every matching run", () => {
    const db = runtime.require().database.db;
    for (let i = 0; i < 23; i += 1) recordClaudeUsage(db, event({ at: new Date(2026, 11, 1, 0, i), cost: i / 100, input: 1000 - i }));
    const all = { month: null, feature: null };
    const byCost = listUsage(db, all, { key: "cost", dir: "desc" }, 1);
    expect(byCost).toMatchObject({ page: 1, pageCount: 3, total: 23 });
    expect(byCost.rows).toHaveLength(10);
    expect(byCost.rows[0]?.costUsd).toBeCloseTo(0.22, 10);
    const last = listUsage(db, all, { key: "cost", dir: "desc" }, 99);
    expect(last.page).toBe(3);
    expect(last.rows).toHaveLength(3);
    expect(last.rows.at(-1)?.costUsd).toBe(0);
    expect(listUsage(db, all, { key: "input", dir: "asc" }, 1).rows[0]?.inputTokens).toBe(978);
    expect(listUsage(db, all, { key: "feature", dir: "asc" }, 1).rows).toHaveLength(10);
    expect(listUsage(db, all, { key: "cost", dir: "desc" }, 1, 25)).toMatchObject({ pageCount: 1, size: 25 });
    expect(listUsage(db, all, { key: "cost", dir: "desc" }, 1, 25).rows).toHaveLength(23);
  });

  it("lists months back to the first run and reads filters safely", () => {
    const db = runtime.require().database.db;
    const now = new Date(2027, 1, 10);
    expect(usageMonths(db, now)).toEqual(["2027-02"]);
    recordClaudeUsage(db, event({ at: new Date(2026, 10, 5), cost: 1 }));
    expect(usageMonths(db, now)).toEqual(["2027-02", "2027-01", "2026-12", "2026-11"]);
    expect(parseUsageFilter({}, now)).toEqual({ month: monthKey(now), feature: null });
    expect(parseUsageFilter({ month: "all", feature: "thank-you" }, now)).toEqual({ month: null, feature: "thank-you" });
    expect(parseUsageFilter({ month: "2026-13", feature: "drop table" }, now)).toEqual({ month: "2027-02", feature: null });
    expect(parseUsageSort("cost", "asc")).toEqual({ key: "cost", dir: "asc" });
    expect(parseUsageSort("nope", "asc")).toEqual({ key: "date", dir: "desc" });
  });

  it("exports the filtered runs as CSV without content", () => {
    const db = runtime.require().database.db;
    recordClaudeUsage(db, event({ at: new Date(Date.UTC(2026, 11, 4, 12)), cost: 0.123456789 }));
    recordClaudeUsage(db, event({ at: new Date(Date.UTC(2026, 11, 5, 12)), cost: null, feature: "thank-you" }));
    const csv = usageCsv(db, { month: null, feature: "score-answer" }, { key: "date", dir: "desc" });
    const lines = csv.replace(/^\uFEFF/, "").trim().split("\r\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^Date \(UTC\),Feature,/);
    expect(lines[1]).toContain("2026-12-04T12:00:00.000Z,Answer scoring,score-answer,claude-opus-5-5");
    expect(lines[1]).toContain("0.123457");
  });

  it("saves and clears the monthly warning level", () => {
    const db = runtime.require().database.db;
    expect(getMonthlyUsageLimit(db)).toBeNull();
    expect(setMonthlyUsageLimit(db, 25.555)).toBe(25.56);
    expect(getMonthlyUsageLimit(db)).toBe(25.56);
    expect(() => setMonthlyUsageLimit(db, -1)).toThrow(RangeError);
    setMonthlyUsageLimit(db, null);
    expect(getMonthlyUsageLimit(db)).toBeNull();
  });
});
