import { describe, expect, it } from "vitest";
import { ClaudeClient, type UsageEvent } from "@/lib/ai/client";
import { researchForSheet } from "@/lib/ai/cheat-sheet";
import type { FetchLike } from "@/lib/ai/openai-compatible";
import { claudeRef, connectionRef, resolveTarget, WEB_SEARCH_FEATURES, type RouteConnection } from "@/lib/ai/providers";
import { researchCompany, researchDetails } from "@/lib/ai/research-company";
import { byteToCharIndex, canSearchWeb, readSearchAnswer, searchApiFor } from "@/lib/ai/web-search";
import { friendlyError } from "@/lib/app/server";

/*
 * Web search on online connections, against replies in each service's
 * documented shape. Everything is made up: the company, pages and figures.
 */

const conn = (name: string, baseUrl: string, local = false): RouteConnection => ({ id: `conn-${name.toLowerCase()}-1`, name, baseUrl, apiKey: local ? null : "key-synthetic", local });
const OPENAI = conn("OpenAI", "https://api.openai.com/v1");
const XAI = conn("Grok", "https://api.x.ai/v1");
const OPENROUTER = conn("OpenRouter", "https://openrouter.ai/api/v1");
const GROQ = conn("Groq", "https://api.groq.com/openai/v1");
const GEMINI = conn("Gemini", "https://generativelanguage.googleapis.com/v1beta/openai");
const CUSTOM = conn("Gateway", "https://ai.example.test/v1");
const OLLAMA = conn("Ollama", "http://127.0.0.1:11434/v1", true);

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

interface Sent {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

function clientFor(connection: RouteConnection, model: string, answer: () => Response) {
  const sent: Sent[] = [];
  const usage: UsageEvent[] = [];
  const fetch: FetchLike = async (url, init) => {
    sent.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) as Record<string, unknown> });
    return answer();
  };
  const client = new ClaudeClient({ route: () => ({ kind: "conn", connection, model }), fetch, onUsage: (e) => usage.push(e) });
  return { client, sent, usage };
}

const ask = (client: ClaudeClient) => client.generateWithWebSearch({ feature: "research-company", system: "Research.", input: "Company: Fernbrook Health", maxSearches: 5 });

/** An annotation over the first place `words` appears in `text`. */
const cite = (text: string, words: string, url: string, title = "") => ({ type: "url_citation", url, title, start_index: text.indexOf(words), end_index: text.indexOf(words) + words.length });

describe("which models can search", () => {
  it("knows each service by its address, whatever the connection is called", () => {
    expect([OPENAI, XAI, OPENROUTER, GROQ, GEMINI, CUSTOM].map((c) => searchApiFor(c.baseUrl))).toEqual(["openai", "xai", "openrouter", "groq", "gemini", "openai"]);
    expect(searchApiFor("not an address")).toBe("openai");
  });

  it("offers every online model but Groq's without search, and no local one", () => {
    expect(canSearchWeb(OPENAI, "any-model")).toBe(true);
    expect(canSearchWeb(CUSTOM, "any-model")).toBe(true);
    expect(canSearchWeb(GROQ, "openai/gpt-oss-120b")).toBe(true);
    expect(canSearchWeb(GROQ, "llama-3.3-70b-versatile")).toBe(false);
    expect(canSearchWeb(OLLAMA, "gpt-oss:20b")).toBe(false);
  });

  it("sends web tasks to an online choice, and past one that can't search", () => {
    const all = [OPENAI, GROQ, OLLAMA];
    const online = connectionRef(OPENAI.id, "model-a");
    for (const feature of WEB_SEARCH_FEATURES) {
      expect(resolveTarget({ default: online, features: {} }, feature, "claude-opus-5-5", all)).toMatchObject({ kind: "conn", model: "model-a" });
      expect(resolveTarget({ default: null, features: { [feature]: online } }, feature, "claude-opus-5-5", all)).toMatchObject({ kind: "conn", model: "model-a" });
      expect(resolveTarget({ default: online, features: { [feature]: claudeRef("claude-fable-5-2") } }, feature, "claude-opus-5-5", all)).toEqual({ kind: "claude", model: "claude-fable-5-2" });
      expect(resolveTarget({ default: connectionRef(OLLAMA.id, "qwen3:14b"), features: {} }, feature, "claude-opus-5-5", all)).toEqual({ kind: "claude", model: "claude-opus-5-5" });
      expect(resolveTarget({ default: connectionRef(GROQ.id, "llama-3.3-70b-versatile"), features: {} }, feature, "claude-opus-5-5", all)).toEqual({ kind: "claude", model: "claude-opus-5-5" });
    }
  });
});

describe("OpenAI", () => {
  const text = "Headquarters: Portland, Oregon ([fernbrook.example](https://fernbrook.example/about?utm_source=openai))\nFounded: 2014\n\n## Recent news\n- Opened a second clinic in May 2026. [source: https://news.example/clinic]\n- Plans to double. [source: https://madeup.example/x]";
  const body = {
    model: "gpt-synthetic",
    status: "completed",
    output: [
      { type: "message", content: [{ type: "output_text", text: "Let me look that up.", annotations: [] }] },
      { type: "web_search_call", action: { type: "search", sources: [{ type: "url", url: "https://news.example/clinic" }, { type: "url", url: "https://other.example/" }] } },
      { type: "web_search_call", action: { type: "open_page", url: "https://news.example/clinic" } },
      { type: "message", content: [{ type: "output_text", text, annotations: [cite(text, "([fernbrook.example]", "https://fernbrook.example/about?utm_source=openai", "About Fernbrook")] }] },
    ],
    usage: { input_tokens: 1000, input_tokens_details: { cached_tokens: 200 }, output_tokens: 300 },
  };

  it("asks for a search and turns the reply into a sourced brief", async () => {
    const { client, sent, usage } = clientFor(OPENAI, "gpt-synthetic", () => reply(body));
    const brief = await researchCompany(client, { company: "Fernbrook Health", roleTitle: null });

    expect(sent[0]?.url).toBe("https://api.openai.com/v1/responses");
    expect(sent[0]?.headers.authorization).toBe("Bearer key-synthetic");
    expect(sent[0]?.body).toMatchObject({ model: "gpt-synthetic", store: false, tools: [{ type: "web_search" }], tool_choice: "required" });
    expect(String(sent[0]?.body.instructions)).toContain("at most 5 web searches");

    expect(brief.details).toMatchObject({ hq: "Portland, Oregon", founded: "2014" });
    expect(brief.markdown).toBe("## Recent news\n- Opened a second clinic in May 2026.\n- Plans to double.");
    // The made-up address is nowhere; the page found but not cited is listed as such.
    expect(brief.sources).toEqual([
      { title: "About Fernbrook", url: "https://fernbrook.example/about", cited: true },
      { title: "news.example", url: "https://news.example/clinic", cited: true },
      { title: "other.example", url: "https://other.example/", cited: false },
    ]);
    expect(brief.model).toBe("OpenAI · gpt-synthetic");
    expect(usage).toHaveLength(1);
    expect(usage[0]).toMatchObject({ status: "ok", costUsd: null, tokens: { inputTokens: 800, cacheReadTokens: 200, outputTokens: 300, webSearches: 1 } });
  });

  it("reports a cut-off, a decline and a failed run as such, with the tokens spent", async () => {
    const cases = [
      [{ ...body, status: "incomplete", incomplete_details: { reason: "max_output_tokens" } }, "TRUNCATED"],
      [{ ...body, output: [{ type: "message", content: [{ type: "refusal", refusal: "no" }] }] }, "REFUSED"],
      [{ ...body, status: "failed" }, "API_ERROR"],
    ] as const;
    for (const [answer, code] of cases) {
      const { client, usage } = clientFor(OPENAI, "gpt-synthetic", () => reply(answer));
      await expect(ask(client)).rejects.toMatchObject({ code, provider: "OpenAI" });
      expect(usage[0]).toMatchObject({ status: code, tokens: { outputTokens: 300 } });
    }
  });

  it("refuses an answer that names no page", async () => {
    const { client } = clientFor(OPENAI, "gpt-synthetic", () => reply({ output: [{ type: "message", content: [{ type: "output_text", text: "Founded in 2014. [source: https://madeup.example/x]" }] }] }));
    await expect(ask(client)).rejects.toMatchObject({ code: "NO_WEB_SEARCH" });
  });
});

describe("other services", () => {
  it("reads xAI's numbered citations when it gives no positions", async () => {
    const text = "Raised $40 million in March 2026.[[1]](https://news.example/round)\nHas 300 employees.";
    const { client, sent } = clientFor(XAI, "grok-synthetic", () =>
      reply({
        output: [
          { type: "web_search_call", action: { type: "search" } },
          { type: "message", content: [{ type: "output_text", text, annotations: [{ type: "url_citation", url: "https://news.example/round", title: "1", start_index: 0, end_index: 0 }] }] },
        ],
      }),
    );
    const r = await ask(client);
    expect(sent[0]).toMatchObject({ url: "https://api.x.ai/v1/responses", body: { tools: [{ type: "web_search" }], max_turns: 10 } });
    expect(sent[0]?.body).not.toHaveProperty("max_tool_calls");
    expect(r.text).toBe("Raised $40 million in March 2026.\nHas 300 employees.");
    expect(r.segments).toEqual([{ text: "Raised $40 million in March 2026.", urls: ["https://news.example/round"] }]);
    expect(r.cited).toEqual([{ title: "news.example", url: "https://news.example/round" }]);
  });

  it("uses OpenRouter's own search tool, and keeps uncited pages apart", async () => {
    const text = "Sells scheduling software to clinics.";
    const { client, sent } = clientFor(OPENROUTER, "vendor/model", () =>
      reply({
        status: "completed",
        output: [
          { type: "openrouter:web_search", action: { type: "search", query: "q" } },
          { type: "message", content: [{ type: "output_text", text, annotations: [cite(text, text, "https://fernbrook.example/", "Fernbrook"), { type: "url_citation", url: "https://other.example/", title: "Other", uncited: true, start_index: 0, end_index: 0 }] }] },
        ],
      }),
    );
    const r = await ask(client);
    expect(sent[0]).toMatchObject({ url: "https://openrouter.ai/api/v1/responses", body: { tools: [{ type: "openrouter:web_search", parameters: { max_uses: 5 } }] } });
    expect(r.cited).toEqual([{ title: "Fernbrook", url: "https://fernbrook.example/" }]);
    expect(r.found.map((f) => f.title)).toEqual(["Fernbrook", "Other"]);
    expect(r.searchCount).toBe(1);
  });

  it("uses Groq's browser search and strips its own markers", async () => {
    const { client, sent } = clientFor(GROQ, "openai/gpt-oss-120b", () =>
      reply({
        model: "openai/gpt-oss-120b",
        choices: [
          {
            finish_reason: "stop",
            message: {
              content: "Founded: 2014【2†L6-L10】 [source: https://fernbrook.example/about/]\nCEO: Dana Okafor【3†L1-L2】",
              executed_tools: [
                { type: "browser_search", name: "browser.search", browser_results: [{ title: "About Fernbrook", url: "https://www.fernbrook.example/about", content: "…" }] },
                { type: "browser_search", name: "browser.open", browser_results: [] },
              ],
            },
          },
        ],
        usage: { prompt_tokens: 50, completion_tokens: 20 },
      }),
    );
    const r = await researchDetails(client, "Fernbrook Health");
    expect(sent[0]).toMatchObject({ url: "https://api.groq.com/openai/v1/chat/completions", body: { tools: [{ type: "browser_search" }], tool_choice: "required" } });
    expect(r.details).toMatchObject({ founded: "2014", ceo: "Dana Okafor" });
    expect(r.searchCount).toBe(1);
    const full = await ask(client);
    expect(full.cited).toEqual([{ title: "About Fernbrook", url: "https://www.fernbrook.example/about" }]);
  });

  it("tells which Groq models can search, without calling Groq", async () => {
    const { client, sent } = clientFor(GROQ, "llama-3.3-70b-versatile", () => reply({}));
    const err = await ask(client).catch((e: unknown) => e);
    expect(friendlyError(err)).toContain("only the openai/gpt-oss models can search");
    expect(sent).toHaveLength(0);
  });

  it("uses Gemini's own address and key header, and reads byte positions", async () => {
    const first = "Café chain Fernbrook opened in Zürich in 2014.";
    const second = "It has 300 employees.";
    const text = `${first}\n${second}`;
    const bytes = (s: string) => new TextEncoder().encode(s).length;
    const { client, sent } = clientFor(GEMINI, "models/gemini-synthetic", () =>
      reply({
        model: "gemini-synthetic",
        status: "completed",
        steps: [
          { type: "google_search_call", arguments: { queries: ["fernbrook"] } },
          { type: "google_search_result", result: [{}] },
          {
            type: "model_output",
            content: [
              {
                type: "text",
                text,
                annotations: [
                  { type: "url_citation", url: "https://a.example/", title: "A", start_index: 0, end_index: bytes(first) },
                  { type: "url_citation", url: "https://b.example/", title: "B", start_index: bytes(`${first}\n`), end_index: bytes(text) },
                ],
              },
            ],
          },
        ],
        usage: { total_input_tokens: 10, total_output_tokens: 20, total_thought_tokens: 5, grounding_tool_count: [{ type: "google_search", count: 2 }] },
      }),
    );
    const r = await ask(client);
    expect(sent[0]?.url).toBe("https://generativelanguage.googleapis.com/v1beta/interactions");
    expect(sent[0]?.headers).toMatchObject({ "x-goog-api-key": "key-synthetic" });
    expect(sent[0]?.headers).not.toHaveProperty("authorization");
    expect(sent[0]?.body).toMatchObject({ model: "gemini-synthetic", tools: [{ type: "google_search" }], store: false });
    expect(r.segments).toEqual([
      { text: first, urls: ["https://a.example/"] },
      { text: second, urls: ["https://b.example/"] },
    ]);
    expect(r.searchCount).toBe(2);
  });

  it("says plainly that a server has no web search, and tells a wrong key apart", async () => {
    for (const status of [400, 404, 422]) {
      const { client } = clientFor(CUSTOM, "house-model", () => reply({ error: "secret detail" }, status));
      const err = await ask(client).catch((e: unknown) => e);
      expect(err).toMatchObject({ code: "NO_WEB_SEARCH", provider: "Gateway" });
      expect(friendlyError(err)).toBe("Gateway could not run a web search with house-model. Pick another model or service for this task in Settings, AI models.");
    }
    const wrongKey = clientFor(GEMINI, "gemini-synthetic", () => reply({ error: { message: "API key not valid. Please pass a valid API key." } }, 400));
    await expect(ask(wrongKey.client)).rejects.toMatchObject({ code: "NO_API_KEY" });
    const limited = clientFor(OPENAI, "gpt-synthetic", () => reply({}, 429));
    await expect(ask(limited.client)).rejects.toMatchObject({ code: "RATE_LIMITED" });
  });

  it("gives the cheat sheet one cited statement per line, with its lead-ins", async () => {
    const text = [
      "## Basics",
      "- Founded in 2014 in Portland. [source: https://fernbrook.example/about]",
      "- Interviewer's org: owns onboarding for new clinics.",
      "[source: https://fernbrook.example/jobs]",
      "- Posted pay range: $120,000 to $140,000 [source: https://fernbrook.example/jobs]",
      "- About Dana Okafor: spoke about onboarding in 2025. [source: https://talks.example/dana]",
      "- Nobody backs this line.",
      "",
      "Sources:",
      "- https://fernbrook.example/about",
    ].join("\n");
    const sources = ["https://fernbrook.example/about", "https://fernbrook.example/jobs", "https://talks.example/dana"].map((url) => ({ type: "url", url }));
    const { client } = clientFor(CUSTOM, "house-model", () => reply({ output: [{ type: "web_search_call", action: { type: "search", sources } }, { type: "message", content: [{ type: "output_text", text }] }] }));
    const r = await researchForSheet(client, { company: "Fernbrook Health", roleTitle: "Onboarding Lead", roundName: "Hiring manager", people: [{ name: "Dana Okafor", title: "Director", role: null, currentRole: null }] });
    expect(r.items).toEqual([
      { text: "Founded in 2014 in Portland.", urls: ["https://fernbrook.example/about"] },
      { text: "owns onboarding for new clinics.", urls: ["https://fernbrook.example/jobs"], scope: "org" },
      { text: "$120,000 to $140,000", urls: ["https://fernbrook.example/jobs"], scope: "pay" },
      { text: "About Dana Okafor: spoke about onboarding in 2025.", urls: ["https://talks.example/dana"], scope: "person", person: "Dana Okafor" },
    ]);
  });
});

describe("reading sources out of the text", () => {
  const page = (url: string) => ({ url, title: "" });
  const read = (text: string, urls: string[]) => readSearchAnswer({ text, citations: [], pages: urls.map(page) });

  it("handles the ways models write a source", () => {
    const urls = ["https://a.example/x", "https://en.example/wiki/Fern_(plant)"];
    for (const line of [
      "It grew. [source: https://a.example/x]",
      "It grew. [Sources: https://a.example/x, https://a.example/x#part]",
      "It grew. (source: https://a.example/x)",
      "It grew. [source: [a.example](https://a.example/x)]",
      "It grew. ([a.example](https://a.example/x))",
      "It grew. [a.example](https://a.example/x)",
      "It grew. [1](https://a.example/x)",
    ]) {
      expect(read(line, urls).segments, line).toEqual([{ text: "It grew.", urls: ["https://a.example/x"] }]);
      expect(read(line, urls).text, line).toBe("It grew.");
    }
    expect(read("See [the plant](https://en.example/wiki/Fern_(plant)) for more.", urls).segments).toEqual([{ text: "See the plant for more.", urls: ["https://en.example/wiki/Fern_(plant)"] }]);
    expect(read("Leaf. [source: https://en.example/wiki/Fern_(plant)]", urls).cited).toHaveLength(1);
    expect(read("Website: https://a.example/x", urls).text).toBe("Website: https://a.example/x");
    expect(read("Website: [a.example](https://a.example/x)", urls).text).toBe("Website: a.example");
  });

  it("never returns anything but web addresses", () => {
    const r = readSearchAnswer({ text: "x", citations: [{ url: "javascript:alert(1)", title: "bad", range: null }], pages: [page("file:///etc/hosts"), page("nonsense")] });
    expect(r.found).toEqual([]);
    expect(r.cited).toEqual([]);
  });

  it("stays quick on hostile text", () => {
    const start = Date.now();
    for (const s of ["[", "(source:", "[source: ", "[a](https://", "【", "https://a.b/(", "( , "]) read(s.repeat(20_000), ["https://a.example/x"]);
    expect(Date.now() - start).toBeLessThan(4000);
  });

  it("converts byte positions to characters", () => {
    const at = byteToCharIndex("é😀z");
    expect([at(0), at(2), at(6), at(7), at(99)]).toEqual([0, 1, 3, 4, 4]);
  });
});
