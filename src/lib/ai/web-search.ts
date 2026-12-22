import { z } from "zod";
import { CompatError, endpoint, headers, send, statusError, type CompatTarget, type CompatUsage, type FetchLike } from "./openai-compatible";

/*
 * Web search on the user's online connections. Each service has its own way in:
 *
 *   OpenAI       POST /responses with the web_search tool
 *   xAI          POST /responses with the web_search tool
 *   OpenRouter   POST /responses with its openrouter:web_search tool, for any model
 *   Groq         POST /chat/completions with browser_search, on the gpt-oss models only
 *   Gemini       POST /v1beta/interactions with google_search (its OpenAI-style address has no search)
 *   Any other    tried the OpenAI way; a server without it says so and the user is told
 *
 * The services also differ in how they report sources: some mark which words
 * each page backs, some only list the pages. So the prompt asks for a
 * [source: address] marker on every line as well, and a page counts as a
 * source only when the service itself reported it. An address the model made
 * up is dropped.
 *
 * Nothing here logs or puts prompt or response text in an error message.
 */

export type SearchApi = "openai" | "xai" | "openrouter" | "groq" | "gemini";

function hostOf(baseUrl: string): string {
  try {
    return new URL(baseUrl).hostname.toLowerCase();
  } catch {
    return "";
  }
}

/** Which web search a connection speaks, from its address, so connections added by hand count too. */
export function searchApiFor(baseUrl: string): SearchApi {
  switch (hostOf(baseUrl)) {
    case "generativelanguage.googleapis.com":
      return "gemini";
    case "api.groq.com":
      return "groq";
    case "openrouter.ai":
      return "openrouter";
    case "api.x.ai":
    case "api.grok.com":
      return "xai";
    default:
      return "openai";
  }
}

/**
 * Whether a model can be offered for tasks that search the web. Models on
 * this computer have no search, and Groq has it on its gpt-oss models only.
 * An unknown online server is offered: only a run can tell.
 */
export function canSearchWeb(connection: { baseUrl: string; local: boolean }, model: string): boolean {
  if (connection.local) return false;
  return searchApiFor(connection.baseUrl) !== "groq" || /^openai\/gpt-oss-/i.test(model);
}

export interface CompatSearchRequest {
  system: string;
  input: string;
  /** Most searches the model may run. A hard limit where the service has one, and always asked for in the prompt. */
  maxSearches: number;
  maxTokens: number;
  timeoutMs: number;
}

export interface CompatSearchResult {
  /** The answer without source markers. */
  text: string;
  cited: { title: string; url: string }[];
  found: { title: string; url: string }[];
  segments: { text: string; urls: string[] }[];
  searchCount: number;
  model: string;
  usage: CompatUsage;
}

interface Citation {
  url: string;
  title: string;
  /** Where in the text the page is cited; absent when the service does not say. */
  range: { start: number; end: number } | null;
}

/** One service's reply, in the shape the rest of this file works on. */
interface RawAnswer {
  text: string;
  citations: Citation[];
  /** Pages the service reports having found. */
  pages: { title: string; url: string }[];
  searchCount: number;
  model: string;
  usage: CompatUsage;
}

/** What every service is told on top of the task's own instructions. */
export function searchInstructions(maxSearches: number, today: Date): string {
  return `Today's date is ${today.toISOString().slice(0, 10)}. Run at most ${maxSearches} web searches.
Show where each fact comes from: end every line that states a fact with the address of the page it came from, written exactly as [source: https://example.com/page], or [source: address, address] for more than one. Copy addresses from your search results and never write one from memory. Leave the marker off headings and off lines without a source. Put one statement on each line, and do not add a list of sources at the end.`;
}

// ── Reading sources out of the text ─────────────────────────────────────────

function parseWebUrl(raw: string): URL | null {
  try {
    const url = new URL(raw.trim());
    return url.protocol === "https:" || url.protocol === "http:" ? url : null;
  } catch {
    return null;
  }
}

/** The address without tracking parameters (OpenAI adds utm_source to every link). */
function cleanUrl(raw: string): string | null {
  const url = parseWebUrl(raw);
  if (!url) return null;
  for (const key of [...url.searchParams.keys()]) if (key.toLowerCase().startsWith("utm_")) url.searchParams.delete(key);
  return url.toString();
}

/** What makes two addresses the same page: no scheme, "www.", fragment, tracking or trailing slash. */
function pageKey(clean: string): string {
  const url = new URL(clean);
  const path = url.pathname.endsWith("/") ? url.pathname.slice(0, -1) : url.pathname;
  return `${url.hostname.replace(/^www\./, "")}${path}${url.search}`;
}

/** A readable title: some services send only a number, or nothing. */
function pageTitle(title: string, clean: string): string {
  const t = title.trim();
  return t && !/^\d+$/.test(t) ? t : new URL(clean).hostname.replace(/^www\./, "");
}

const URL_IN_TEXT = /https?:\/\/[^\s\],;<>"|]+/g;
/** [source: https://…] or (source: https://…), the marker the prompt asks for. */
const SOURCE_MARKER = /\[sources?:([^[\]]{1,2000})\]|\(sources?:([^()[\]]{1,2000})\)/gi;
/** [words](https://…), with the address allowed one pair of brackets, as Wikipedia uses. */
const MARKDOWN_LINK = /\[(\[?[^[\]]{0,300}\]?)\]\((https?:\/\/[^\s()]{1,2000}(?:\([^\s()]{0,200}\)[^\s()]{0,500})?)(?: "[^"]{0,300}")?\)/g;
/** 【2†L6-L10】, how gpt-oss models point into their own search results. */
const HARMONY_MARKER = /【[^【】]{0,200}】/g;
const DOMAIN_ONLY = /^(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;

/** Takes the source markers out of one line, returning the plain line and the addresses it named. */
function readLine(line: string): { text: string; urls: string[] } {
  const urls: string[] = [];
  const collect = (part: string) => {
    for (const m of part.matchAll(URL_IN_TEXT)) {
      // A closing bracket belongs to the sentence unless the address opened one.
      urls.push(m[0].includes("(") ? m[0] : m[0].replace(/[).]{1,3}$/, ""));
    }
    return "";
  };
  const text = line
    .replace(MARKDOWN_LINK, (_all, label: string, url: string, at: number, whole: string) => {
      urls.push(url);
      const words = label.replace(/^\[|\]$/g, "").trim();
      const before = whole.slice(0, at).trimEnd();
      // A numbered mark, or a bare site name in brackets or after a finished sentence, is a citation and goes; other links keep their words.
      const isMark = /^\d*$/.test(words) || (DOMAIN_ONLY.test(words) && /[([.!?,;]$|\bsources?:$/i.test(before));
      return isMark ? "" : words;
    })
    .replace(SOURCE_MARKER, (_all, square: string | undefined, round: string | undefined) => collect(square ?? round ?? ""))
    .replace(HARMONY_MARKER, "")
    // What is left of a citation once its links are gone: "()", "[source: ]", "(, )".
    .replace(/[([](?:sources?:)?[\s,;]{0,20}[)\]]/gi, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/ ([.,;:!?])(?=\s|$)/g, "$1")
    .trimEnd();
  return { text, urls };
}

/** Drops a closing "Sources" list, which some models add whatever they are asked. */
function withoutSourceList(text: string): string {
  const lines = text.split("\n");
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = (lines[i] ?? "").trim();
    if (!line) continue;
    if (/^[#*\s]{0,8}(?:sources|references|citations)[*:\s]{0,6}$/i.test(line)) return i < lines.length - 1 ? lines.slice(0, i).join("\n") : text;
    if (!/https?:\/\//.test(line)) return text;
  }
  return text;
}

/** Turns a service's reply into the app's shape: plain text, and for each line the pages that back it. */
export function readSearchAnswer(raw: Pick<RawAnswer, "text" | "citations" | "pages">): Pick<CompatSearchResult, "text" | "cited" | "found" | "segments"> {
  const pages = new Map<string, { title: string; url: string }>();
  const addPage = (p: { title: string; url: string }): string | null => {
    const url = cleanUrl(p.url);
    if (!url) return null;
    const key = pageKey(url);
    const title = pageTitle(p.title, url);
    const known = pages.get(key);
    if (!known) pages.set(key, { title, url });
    // Prefer a real title over the site name another report of the same page had.
    else if (known.title === pageTitle("", known.url)) known.title = title;
    return key;
  };
  const marks: { key: string; range: Citation["range"] }[] = [];
  for (const c of raw.citations) {
    const key = addPage(c);
    if (key) marks.push({ key, range: c.range && c.range.end > c.range.start ? c.range : null });
  }
  for (const p of raw.pages) addPage(p);

  const cited = new Set<string>();
  const lines: { text: string; keys: Set<string> }[] = [];
  let at = 0;
  for (const line of withoutSourceList(raw.text).split("\n")) {
    const start = at;
    const end = at + line.length;
    at = end + 1;
    const { text, urls } = readLine(line);
    const keys = new Set<string>();
    for (const u of urls) {
      const url = cleanUrl(u);
      const key = url ? pageKey(url) : null;
      if (key && pages.has(key)) keys.add(key);
    }
    for (const m of marks) if (m.range && m.range.start < end && m.range.end > start) keys.add(m.key);
    for (const k of keys) cited.add(k);
    if (line.trim() && !text.trim()) {
      // A line of nothing but sources belongs to the statement above it.
      const above = lines.findLast((l) => l.text.trim());
      if (above) for (const k of keys) above.keys.add(k);
      continue;
    }
    lines.push({ text, keys });
  }
  // Cited, though the service did not say where.
  for (const m of marks) cited.add(m.key);

  const page = (key: string) => pages.get(key) as { title: string; url: string };
  return {
    text: lines
      .map((l) => l.text)
      .join("\n")
      .trim(),
    cited: [...cited].map((k) => ({ ...page(k) })),
    found: [...pages.values()].map((p) => ({ ...p })),
    segments: lines
      .filter((l) => l.keys.size && l.text.trim() && !/^\s*#/.test(l.text))
      .map((l) => ({ text: l.text.trim(), urls: [...l.keys].map((k) => page(k).url) })),
  };
}

// ── Services ────────────────────────────────────────────────────────────────

function noSearch(target: CompatTarget): CompatError {
  if (searchApiFor(target.baseUrl) === "groq") {
    return new CompatError("NO_WEB_SEARCH", `On ${target.name}, only the openai/gpt-oss models can search the web. Pick one of them, or another service, for this task in Settings, AI models.`);
  }
  return new CompatError("NO_WEB_SEARCH", `${target.name} could not run a web search with ${target.model}. Pick another model or service for this task in Settings, AI models.`);
}

function unsourced(target: CompatTarget): CompatError {
  return new CompatError("NO_WEB_SEARCH", `${target.name} answered without searching the web or naming its sources, so nothing was saved. Try again, or pick another model or service for this task in Settings, AI models.`, true);
}

async function post<S extends z.ZodType>(target: CompatTarget, url: string, init: { headers: Record<string, string>; body: unknown; timeoutMs: number }, schema: S, fetchImpl: FetchLike): Promise<z.output<S>> {
  const response = await send(fetchImpl, target, url, {
    method: "POST",
    headers: init.headers,
    body: JSON.stringify(init.body),
    signal: AbortSignal.timeout(init.timeoutMs),
  });
  if (!response.ok) {
    // Gemini answers a wrong key with 400, so the reason is read (and never shown or logged).
    const badKey = response.status === 400 && /API_KEY_INVALID|API key not valid/i.test(await response.text().catch(() => ""));
    if (!response.bodyUsed) await response.body?.cancel();
    if (badKey) throw statusError(target.name, 401);
    // "No such address", "unknown tool" and "not with this model" all mean the same to the user.
    if ([400, 404, 405, 422, 501].includes(response.status)) throw noSearch(target);
    throw statusError(target.name, response.status);
  }
  let json: unknown;
  try {
    json = await response.json();
  } catch (cause) {
    if (cause instanceof Error && (cause.name === "TimeoutError" || cause.name === "AbortError")) {
      throw new CompatError("NETWORK", `${target.name} did not answer in time`, true, { cause });
    }
    throw new CompatError("INVALID_OUTPUT", `${target.name} sent a reply the app could not read`, true, { cause });
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) throw new CompatError("INVALID_OUTPUT", `${target.name} sent a reply the app could not read`, true);
  return parsed.data;
}

function fail(code: "REFUSED" | "TRUNCATED" | "API_ERROR", target: CompatTarget, usage: CompatUsage, model: string): CompatError {
  const message = {
    REFUSED: `${target.name} declined this request`,
    TRUNCATED: `${target.name} stopped before finishing its answer`,
    API_ERROR: `${target.name} could not finish the web search`,
  }[code];
  return Object.assign(new CompatError(code, message, code !== "REFUSED"), { usage, model });
}

const optionalString = z.string().nullish();
const optionalNumber = z.number().nullish();
const optionalPages = z.array(z.object({ url: optionalString, title: optionalString })).nullish();

const annotationSchema = z.object({
  type: optionalString,
  url: optionalString,
  title: optionalString,
  start_index: optionalNumber,
  end_index: optionalNumber,
  uncited: z.boolean().nullish(),
});

/** The parts of an answer in order, joined, with each citation's place moved to the joined text. */
class Joined {
  text = "";
  readonly citations: Citation[] = [];
  readonly uncited: { title: string; url: string }[] = [];

  add(part: string, annotations: readonly z.infer<typeof annotationSchema>[], separator: string, position: (n: number) => number = (n) => n): void {
    if (this.text && part) this.text += separator;
    const base = this.text.length;
    this.text += part;
    for (const a of annotations) {
      if (!a.url || (a.type && a.type !== "url_citation")) continue;
      const title = a.title ?? "";
      if (a.uncited) {
        this.uncited.push({ url: a.url, title });
        continue;
      }
      const range = typeof a.end_index === "number" ? { start: base + position(a.start_index ?? 0), end: base + position(a.end_index) } : null;
      this.citations.push({ url: a.url, title, range });
    }
  }
}

const responsesSchema = z.object({
  model: optionalString,
  status: optionalString,
  incomplete_details: z.object({ reason: optionalString }).nullish(),
  output: z.array(
    z.object({
      type: optionalString,
      action: z.object({ type: optionalString, url: optionalString, sources: optionalPages }).nullish(),
      content: z.array(z.object({ type: optionalString, text: optionalString, annotations: z.array(annotationSchema).nullish() })).nullish(),
    }),
  ),
  usage: z
    .object({
      input_tokens: optionalNumber,
      output_tokens: optionalNumber,
      input_tokens_details: z.object({ cached_tokens: optionalNumber }).nullish(),
    })
    .nullish(),
});

/** OpenAI, xAI, OpenRouter and any server that copies OpenAI's Responses API. */
async function searchWithResponses(target: CompatTarget, api: "openai" | "xai" | "openrouter", system: string, req: CompatSearchRequest, fetchImpl: FetchLike): Promise<RawAnswer> {
  const base = { model: target.model, instructions: system, input: req.input, max_output_tokens: req.maxTokens, store: false };
  const reportPages = { include: ["web_search_call.action.sources"] };
  // Opening a page counts as a tool call too, so the limit leaves room for reading what a search found.
  const calls = req.maxSearches * 2;
  const body = {
    openai: {
      ...base,
      ...reportPages,
      tools: [{ type: "web_search" }],
      max_tool_calls: calls,
      ...(hostOf(target.baseUrl) === "api.openai.com" ? { tool_choice: "required" } : {}),
    },
    xai: { ...base, ...reportPages, tools: [{ type: "web_search" }], max_turns: calls },
    openrouter: { ...base, tools: [{ type: "openrouter:web_search", parameters: { max_uses: req.maxSearches } }], max_tool_calls: calls },
  }[api];
  const reply = await post(target, endpoint(target.baseUrl, "/responses"), { headers: headers(target.apiKey), body, timeoutMs: req.timeoutMs }, responsesSchema, fetchImpl);

  const cached = reply.usage?.input_tokens_details?.cached_tokens ?? 0;
  const usage: CompatUsage = { inputTokens: Math.max(0, (reply.usage?.input_tokens ?? 0) - cached), outputTokens: reply.usage?.output_tokens ?? 0, cacheReadTokens: cached };
  const model = reply.model ?? target.model;
  const isSearch = (type: string | null | undefined) => type === "web_search_call" || type === "openrouter:web_search";
  const messages = reply.output.filter((o) => o.type === "message");
  if (reply.incomplete_details?.reason === "content_filter" || messages.some((m) => m.content?.some((c) => c.type === "refusal"))) {
    throw fail("REFUSED", target, usage, model);
  }
  if (reply.status === "incomplete") throw fail("TRUNCATED", target, usage, model);
  if (reply.status === "failed" || reply.status === "cancelled") throw fail("API_ERROR", target, usage, model);

  const pages: { title: string; url: string }[] = [];
  let searchCount = 0;
  for (const item of reply.output) {
    if (!isSearch(item.type)) continue;
    if (!item.action?.type || item.action.type === "search") searchCount += 1;
    if (item.action?.url) pages.push({ url: item.action.url, title: "" });
    for (const s of item.action?.sources ?? []) if (s.url) pages.push({ url: s.url, title: s.title ?? "" });
  }
  // What is said before the last search ("I'll look that up") is not the answer.
  const lastSearch = reply.output.findLastIndex((o) => isSearch(o.type));
  const answer = reply.output.slice(lastSearch + 1).filter((o) => o.type === "message");
  const joined = new Joined();
  for (const m of answer.length ? answer : messages) {
    for (const c of m.content ?? []) if (c.type === "output_text" && c.text) joined.add(c.text, c.annotations ?? [], "\n\n");
  }
  return { text: joined.text, citations: joined.citations, pages: [...pages, ...joined.uncited], searchCount, model, usage };
}

const groqSchema = z.object({
  model: optionalString,
  choices: z
    .array(
      z.object({
        finish_reason: optionalString,
        message: z.object({
          content: optionalString,
          executed_tools: z
            .array(z.object({ type: optionalString, name: optionalString, output: optionalString, browser_results: optionalPages, search_results: z.object({ results: optionalPages }).nullish() }))
            .nullish(),
        }),
      }),
    )
    .min(1),
  usage: z
    .object({ prompt_tokens: optionalNumber, completion_tokens: optionalNumber, prompt_tokens_details: z.object({ cached_tokens: optionalNumber }).nullish() })
    .nullish(),
});

async function searchWithGroq(target: CompatTarget, system: string, req: CompatSearchRequest, fetchImpl: FetchLike): Promise<RawAnswer> {
  const body = {
    model: target.model,
    messages: [
      { role: "system", content: system },
      { role: "user", content: req.input },
    ],
    tools: [{ type: "browser_search" }],
    tool_choice: "required",
    // Groq's own advice for browser search: more effort spends the context on browsing.
    reasoning_effort: "low",
    max_completion_tokens: req.maxTokens,
    stream: false,
  };
  const reply = await post(target, endpoint(target.baseUrl, "/chat/completions"), { headers: headers(target.apiKey), body, timeoutMs: req.timeoutMs }, groqSchema, fetchImpl);
  const cached = reply.usage?.prompt_tokens_details?.cached_tokens ?? 0;
  const usage: CompatUsage = { inputTokens: Math.max(0, (reply.usage?.prompt_tokens ?? 0) - cached), outputTokens: reply.usage?.completion_tokens ?? 0, cacheReadTokens: cached };
  const model = reply.model ?? target.model;
  const choice = reply.choices[0];
  if (choice?.finish_reason === "length") throw fail("TRUNCATED", target, usage, model);
  const tools = choice?.message.executed_tools ?? [];
  const listed = tools
    .flatMap((t) => [...(t.browser_results ?? []), ...(t.search_results?.results ?? [])])
    .flatMap((p) => (p.url ? [{ url: p.url, title: p.title ?? "" }] : []));
  // Without a list of results, the addresses in what the browser returned are the pages it saw.
  const pages = listed.length ? listed : tools.flatMap((t) => (t.output ?? "").match(URL_IN_TEXT) ?? []).slice(0, 100).map((url) => ({ url, title: "" }));
  // Opening a page and finding text in it are listed too; only searches are counted.
  const searchCount = tools.filter((t) => !/open|find/i.test(t.name ?? "")).length;
  return { text: choice?.message.content ?? "", citations: [], pages, searchCount, model, usage };
}

const geminiSchema = z.object({
  model: optionalString,
  status: optionalString,
  steps: z
    .array(
      z.object({
        type: optionalString,
        content: z.array(z.object({ type: optionalString, text: optionalString, annotations: z.array(annotationSchema).nullish() })).nullish(),
      }),
    )
    .nullish(),
  usage: z
    .object({
      total_input_tokens: optionalNumber,
      total_cached_tokens: optionalNumber,
      total_output_tokens: optionalNumber,
      total_thought_tokens: optionalNumber,
      total_tool_use_tokens: optionalNumber,
      grounding_tool_count: z.array(z.object({ type: optionalString, count: optionalNumber })).nullish(),
    })
    .nullish(),
});

/** Gemini counts positions in UTF-8 bytes; the app counts in JavaScript characters. */
export function byteToCharIndex(text: string): (byte: number) => number {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length === text.length) return (n) => Math.min(n, text.length);
  const decoder = new TextDecoder();
  return (n) => decoder.decode(bytes.subarray(0, n)).length;
}

async function searchWithGemini(target: CompatTarget, system: string, req: CompatSearchRequest, fetchImpl: FetchLike): Promise<RawAnswer> {
  const body = {
    model: target.model.replace(/^models\//, ""),
    system_instruction: system,
    input: req.input,
    tools: [{ type: "google_search" }],
    generation_config: { max_output_tokens: req.maxTokens },
    store: false,
  };
  const h: Record<string, string> = { "content-type": "application/json", accept: "application/json" };
  if (target.apiKey) h["x-goog-api-key"] = target.apiKey;
  const url = `${new URL(target.baseUrl).origin}/v1beta/interactions`;
  const reply = await post(target, url, { headers: h, body, timeoutMs: req.timeoutMs }, geminiSchema, fetchImpl);
  const u = reply.usage;
  const cached = u?.total_cached_tokens ?? 0;
  const usage: CompatUsage = {
    inputTokens: Math.max(0, (u?.total_input_tokens ?? 0) - cached) + (u?.total_tool_use_tokens ?? 0),
    outputTokens: (u?.total_output_tokens ?? 0) + (u?.total_thought_tokens ?? 0),
    cacheReadTokens: cached,
  };
  const model = reply.model ?? target.model;
  if (reply.status === "incomplete" || reply.status === "budget_exceeded") throw fail("TRUNCATED", target, usage, model);
  if (reply.status && reply.status !== "completed") throw fail("API_ERROR", target, usage, model);

  const steps = reply.steps ?? [];
  const isSearch = (type: string | null | undefined) => type === "google_search_call" || type === "google_search_result";
  const lastSearch = steps.findLastIndex((s) => isSearch(s.type));
  const outputs = steps.filter((s) => s.type === "model_output");
  const after = steps.slice(lastSearch + 1).filter((s) => s.type === "model_output");
  const joined = new Joined();
  for (const s of after.length ? after : outputs) {
    // Gemini can split one sentence over several parts, so they are joined as they are.
    for (const c of s.content ?? []) if (c.type === "text" && c.text) joined.add(c.text, c.annotations ?? [], "", byteToCharIndex(c.text));
  }
  const billed = (u?.grounding_tool_count ?? []).filter((g) => g.type === "google_search").reduce((n, g) => n + (g.count ?? 0), 0);
  const searchCount = billed || steps.filter((s) => s.type === "google_search_call").length;
  return { text: joined.text, citations: joined.citations, pages: joined.uncited, searchCount, model, usage };
}

/** One answer from a web search on a connection, or a CompatError. An answer that names no page it found is refused. */
export async function compatWebSearch(target: CompatTarget, req: CompatSearchRequest, fetchImpl: FetchLike = fetch): Promise<CompatSearchResult> {
  const api = searchApiFor(target.baseUrl);
  if (!canSearchWeb({ baseUrl: target.baseUrl, local: false }, target.model)) throw noSearch(target);
  const system = `${req.system}\n\n${searchInstructions(req.maxSearches, new Date())}`;
  const raw =
    api === "gemini"
      ? await searchWithGemini(target, system, req, fetchImpl)
      : api === "groq"
        ? await searchWithGroq(target, system, req, fetchImpl)
        : await searchWithResponses(target, api, system, req, fetchImpl);
  const spent = { usage: raw.usage, model: raw.model };
  if (!raw.text.trim()) throw Object.assign(new CompatError("INVALID_OUTPUT", `${target.name} sent no answer`, true), spent);
  const answer = readSearchAnswer(raw);
  if (answer.found.length === 0) throw Object.assign(unsourced(target), spent);
  return { ...answer, searchCount: raw.searchCount, model: raw.model, usage: raw.usage };
}
