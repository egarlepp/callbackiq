import http from "node:http";
import type { AddressInfo } from "node:net";
import type Anthropic from "@anthropic-ai/sdk";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { AiError, ClaudeClient, supportsServerFallback, type UsageEvent } from "@/lib/ai/client";
import { AI_FEATURE_IDS } from "@/lib/ai/features";
import {
  baseUrlProblem,
  compatListModels,
  compatStructured,
  extractJson,
  isStrictCompatible,
  jsonSchemaFor,
  type FetchLike,
} from "@/lib/ai/openai-compatible";
import {
  claudeRef,
  connectionRef,
  GROUPED_FEATURES,
  parseRouting,
  parseTargetRef,
  resolveTarget,
  type RouteConnection,
} from "@/lib/ai/providers";
import { aiConnectionSchema, claudeSettingsSchema, CLAUDE_MODELS, publicConnection } from "@/lib/settings/claude-settings";

const OLLAMA: RouteConnection = { id: "conn-ollama-1", name: "Ollama", baseUrl: "http://127.0.0.1:11434/v1", apiKey: null, local: true };
const OPENAI: RouteConnection = { id: "conn-openai-1", name: "OpenAI", baseUrl: "https://api.example.test/v1", apiKey: "sk-synthetic", local: false };

const schema = z.object({ questions: z.array(z.string()), note: z.string().optional() });

function reply(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function completion(content: string, finish = "stop") {
  return { model: "qwen3:14b", choices: [{ finish_reason: finish, message: { content } }], usage: { prompt_tokens: 120, completion_tokens: 30 } };
}

describe("model choices", () => {
  it("parses Claude and connection references, keeping colons in model names", () => {
    expect(parseTargetRef(claudeRef("claude-fable-5-2"))).toEqual({ kind: "claude", model: "claude-fable-5-2" });
    expect(parseTargetRef(connectionRef("conn-ollama-1", "llama3.1:8b"))).toEqual({ kind: "conn", connectionId: "conn-ollama-1", model: "llama3.1:8b" });
    expect(parseTargetRef("conn:nomodel")).toBeNull();
    expect(parseTargetRef("gpt-4")).toBeNull();
  });

  it("lists Claude Fable 5.2 among the Claude models", () => {
    expect(CLAUDE_MODELS.map((m) => m.id)).toContain("claude-fable-5-2");
  });

  it("puts every task in exactly one picker group", () => {
    expect([...GROUPED_FEATURES].sort()).toEqual([...AI_FEATURE_IDS].sort());
  });

  it("uses a task's own choice, then the default, then the Claude model", () => {
    const routing = parseRouting(
      JSON.stringify({ default: connectionRef(OLLAMA.id, "qwen3:14b"), features: { "score-answer": claudeRef("claude-fable-5-2") } }),
    );
    expect(resolveTarget(routing, "score-answer", "claude-opus-5-5", [OLLAMA])).toEqual({ kind: "claude", model: "claude-fable-5-2" });
    expect(resolveTarget(routing, "label-speakers", "claude-opus-5-5", [OLLAMA])).toEqual({ kind: "conn", connection: OLLAMA, model: "qwen3:14b" });
    expect(resolveTarget(routing, "label-speakers", "claude-opus-5-5", [])).toEqual({ kind: "claude", model: "claude-opus-5-5" });
  });

  it("keeps web-search tasks on Claude when a model on this computer is picked", () => {
    const routing = parseRouting(JSON.stringify({ default: connectionRef(OLLAMA.id, "qwen3:14b"), features: { "research-company": connectionRef(OLLAMA.id, "qwen3:14b") } }));
    expect(resolveTarget(routing, "research-company", "claude-opus-5-5", [OLLAMA])).toEqual({ kind: "claude", model: "claude-opus-5-5" });
    expect(resolveTarget(routing, "sheet-research", "claude-opus-5-5", [OLLAMA])).toEqual({ kind: "claude", model: "claude-opus-5-5" });
  });

  it("drops unknown tasks and broken records when reading the stored choices", () => {
    expect(parseRouting("{not json")).toEqual({ default: null, features: {} });
    expect(parseRouting(JSON.stringify({ default: null, features: { "no-such-task": claudeRef("x"), "thank-you": claudeRef("claude-haiku-5-5") } }))).toEqual({
      default: null,
      features: { "thank-you": "claude:claude-haiku-5-5" },
    });
  });
});

describe("connection settings", () => {
  it("reads settings files written before connections existed", () => {
    expect(claudeSettingsSchema.parse({ apiKey: null, model: null })).toEqual({ apiKey: null, model: null, connections: [] });
  });

  it("never hands the key itself to a page", () => {
    const c = aiConnectionSchema.parse({ ...OPENAI, preset: "openai", models: ["gpt-x"], apiKey: "sk-synthetic-abcd1234" });
    const shown = publicConnection(c);
    expect(JSON.stringify(shown)).not.toContain("sk-synthetic-abcd1234");
    expect(shown.maskedKey).toBe("…1234");
  });

  it("sends a key only over https or to this computer", () => {
    expect(baseUrlProblem("https://api.example.test/v1", true)).toBeNull();
    expect(baseUrlProblem("http://127.0.0.1:11434/v1", true)).toBeNull();
    expect(baseUrlProblem("http://localhost:1234/v1", false)).toBeNull();
    expect(baseUrlProblem("http://192.168.1.20:11434/v1", false)).toBeNull();
    expect(baseUrlProblem("http://192.168.1.20:11434/v1", true)).toMatch(/https/);
    expect(baseUrlProblem("ftp://x", false)).toMatch(/http/);
    expect(baseUrlProblem("https://user:pw@api.example.test/v1", false)).toMatch(/key field/);
  });
});

describe("OpenAI-compatible replies", () => {
  it("finds the JSON in replies with reasoning or code fences", () => {
    expect(extractJson('<think>hmm {"a":0}</think>\n```json\n{"a": 1}\n```')).toEqual({ a: 1 });
    expect(extractJson('Sure! {"a": 2} hope that helps')).toEqual({ a: 2 });
    expect(() => extractJson("no json here")).toThrow();
  });

  it("asks for strict mode only when every property is required", () => {
    expect(isStrictCompatible(jsonSchemaFor(z.object({ a: z.string() })))).toBe(true);
    expect(isStrictCompatible(jsonSchemaFor(schema))).toBe(false);
  });

  it("falls back to JSON mode when the server refuses json_schema", async () => {
    const formats: string[] = [];
    const fetchImpl: FetchLike = async (_url, init) => {
      const body = JSON.parse(String(init.body)) as { response_format: { type: string } };
      formats.push(body.response_format.type);
      return body.response_format.type === "json_schema" ? reply({ error: "unsupported" }, 400) : reply(completion('{"questions":["Why us?"]}'));
    };
    const result = await compatStructured({ name: "Local", baseUrl: OLLAMA.baseUrl, apiKey: null, model: "qwen3:14b" }, { system: "s", input: "i", schema, timeoutMs: 5000 }, fetchImpl);
    expect(formats).toEqual(["json_schema", "json_object"]);
    expect(result.json).toEqual({ questions: ["Why us?"] });
    expect(result.usage).toEqual({ inputTokens: 120, outputTokens: 30, cacheReadTokens: 0 });
  });

  it.each([
    [401, "NO_API_KEY"],
    [429, "RATE_LIMITED"],
    [500, "API_ERROR"],
  ])("maps status %i to %s", async (status, code) => {
    const fetchImpl: FetchLike = async () => reply({}, status);
    await expect(
      compatStructured({ name: "X", baseUrl: OPENAI.baseUrl, apiKey: "k", model: "m" }, { system: "s", input: "i", schema, timeoutMs: 5000 }, fetchImpl),
    ).rejects.toMatchObject({ code });
  });
});

describe("ClaudeClient with other services", () => {
  function routedClient(fetchImpl: FetchLike, events: UsageEvent[], connection: RouteConnection = OLLAMA) {
    return new ClaudeClient({
      model: "claude-opus-5-5",
      onUsage: (e) => events.push(e),
      fetch: fetchImpl,
      route: (feature) => (feature === "label-speakers" ? { kind: "conn", connection, model: "qwen3:14b" } : { kind: "claude", model: "claude-opus-5-5" }),
    });
  }

  it("sends a routed task to the connection and logs it at $0 when local", async () => {
    const events: UsageEvent[] = [];
    const client = routedClient(async () => reply(completion('{"questions":["Tell me about a conflict."]}')), events);
    const result = await client.generateStructured({ feature: "label-speakers", system: "s", input: "i", schema });
    expect(result.data.questions).toEqual(["Tell me about a conflict."]);
    expect(client.modelFor("label-speakers")).toBe("Ollama · qwen3:14b");
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ feature: "label-speakers", model: "Ollama · qwen3:14b", status: "ok", costUsd: 0, requests: 1 });
  });

  it("asks once more when the reply has the wrong shape, then gives up", async () => {
    let calls = 0;
    const events: UsageEvent[] = [];
    const client = routedClient(async () => {
      calls += 1;
      return reply(completion(calls === 1 ? '{"questions":"nope"}' : '{"questions":["ok"]}'));
    }, events);
    await expect(client.generateStructured({ feature: "label-speakers", system: "s", input: "i", schema })).resolves.toMatchObject({ data: { questions: ["ok"] } });
    expect(calls).toBe(2);

    const failing = routedClient(async () => reply(completion("not json at all")), events);
    await expect(failing.generateStructured({ feature: "label-speakers", system: "s", input: "i", schema })).rejects.toSatisfy(
      (e: unknown) => e instanceof AiError && e.code === "INVALID_OUTPUT" && e.provider === "Ollama",
    );
  });

  it("leaves the cost unknown for an online service without a price", async () => {
    const events: UsageEvent[] = [];
    const client = routedClient(async () => reply(completion('{"questions":[]}')), events, OPENAI);
    await client.generateStructured({ feature: "label-speakers", system: "s", input: "i", schema });
    expect(events[0]?.costUsd).toBeNull();
  });

  it("reports a missing Claude key only for tasks that run on Claude", async () => {
    const client = routedClient(async () => reply(completion('{"questions":[]}')), []);
    await expect(client.generateStructured({ feature: "extract-questions", system: "s", input: "i", schema })).rejects.toSatisfy(
      (e: unknown) => e instanceof AiError && e.code === "NO_API_KEY" && e.provider === undefined,
    );
  });

  it("asks for the server-side fallback only on models that take it", async () => {
    const seen: Record<string, unknown>[] = [];
    const sdk = {
      beta: {
        messages: {
          parse: async (params: Record<string, unknown>) => {
            seen.push(params);
            return { stop_reason: "end_turn", parsed_output: { questions: [] }, model: params.model, usage: { input_tokens: 1, output_tokens: 1 } };
          },
        },
      },
    } as unknown as Anthropic;
    for (const model of ["claude-fable-5-2", "claude-haiku-5-5"]) {
      await new ClaudeClient({ sdk, model }).generateStructured({ feature: "extract-questions", system: "s", input: "i", schema });
    }
    expect(seen[0]).toMatchObject({ model: "claude-fable-5-2", fallbacks: "default" });
    expect(seen[1]).not.toHaveProperty("fallbacks");
    expect(supportsServerFallback("claude-opus-5-5")).toBe(true);
    expect(supportsServerFallback("claude-haiku-5-5")).toBe(false);
  });
});

describe("a real local server", () => {
  let server: http.Server;
  let baseUrl = "";
  const bodies: Record<string, unknown>[] = [];

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      let data = "";
      req.on("data", (c: Buffer) => (data += c.toString()));
      req.on("end", () => {
        res.setHeader("content-type", "application/json");
        if (req.url === "/v1/models") {
          res.end(JSON.stringify({ object: "list", data: [{ id: "qwen3:14b" }, { id: "llama3.1:8b" }] }));
          return;
        }
        if (req.url === "/v1/chat/completions" && req.method === "POST") {
          bodies.push(JSON.parse(data) as Record<string, unknown>);
          res.end(JSON.stringify(completion('<think>planning</think>{"questions":["Why this company?"]}')));
          return;
        }
        res.statusCode = 404;
        res.end("{}");
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  });

  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  it("lists models and answers a structured task over HTTP", async () => {
    expect(await compatListModels({ name: "Local", baseUrl, apiKey: null })).toEqual(["llama3.1:8b", "qwen3:14b"]);
    const client = new ClaudeClient({ route: () => ({ kind: "conn", connection: { ...OLLAMA, baseUrl }, model: "qwen3:14b" }) });
    const result = await client.generateStructured({ feature: "extract-questions", system: "Extract questions.", input: "transcript", schema });
    expect(result.data.questions).toEqual(["Why this company?"]);
    const sent = bodies[0] as { model: string; messages: { role: string; content: string }[]; response_format: { type: string } };
    expect(sent.model).toBe("qwen3:14b");
    expect(sent.response_format.type).toBe("json_schema");
    expect(sent.messages[0]?.content).toContain("JSON schema");
  });
});
