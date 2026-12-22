import type { lookup as dnsLookup } from "node:dns";
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import { createGunzip, createInflate, createBrotliDecompress } from "node:zlib";
import type { Readable } from "node:stream";
import { isPublicAddress, publicOnlyLookup } from "../calendar/fetch-feed";

/*
 * Fetching a public web page the user named (their portfolio, GitHub's public API).
 * The address comes from the user, but the page and any redirect come from the
 * internet, so every hop is checked:
 *  - http and https only, default or common web ports, no user name or password in the URL;
 *  - every address the host name resolves to must be public: no loopback, private,
 *    link-local (cloud metadata), carrier-grade NAT, multicast or reserved ranges.
 *    The check is the calendar feed reader's (src/lib/calendar/fetch-feed.ts) and
 *    runs inside the socket's own DNS lookup, so the address checked is the
 *    address connected to (no DNS rebinding window);
 *  - at most 3 redirects, each checked the same way; 15 s timeout; 2 MB cap.
 */

export class SafeFetchError extends Error {
  constructor(
    readonly code: "BAD_URL" | "BLOCKED_ADDRESS" | "TOO_MANY_REDIRECTS" | "TOO_LARGE" | "TIMEOUT" | "HTTP_STATUS" | "NOT_TEXT" | "NETWORK",
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

export interface SafeResponse {
  url: string;
  status: number;
  contentType: string;
  body: string;
}

export interface SafeFetchOptions {
  headers?: Record<string, string>;
  /** Bytes after decompression. Default 2 MB. */
  maxBytes?: number;
  /** For the whole request, redirects included. Default 15 s. */
  timeoutMs?: number;
}

const MAX_REDIRECTS = 3;
const ALLOWED_PORTS = new Set(["", "80", "443", "8080", "8443"]);

/** Checks the URL's shape; the host's addresses are checked when the socket connects. */
export function checkUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new SafeFetchError("BAD_URL", "That is not a web address");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new SafeFetchError("BAD_URL", "Only http and https addresses can be read");
  if (url.username || url.password) throw new SafeFetchError("BAD_URL", "The address must not contain a user name or password");
  if (!ALLOWED_PORTS.has(url.port)) throw new SafeFetchError("BAD_URL", "That port is not allowed");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    throw new SafeFetchError("BLOCKED_ADDRESS", "Only public web addresses can be read");
  }
  if (isIP(host) && !isPublicAddress(host)) throw new SafeFetchError("BLOCKED_ADDRESS", "Only public web addresses can be read");
  return url;
}

function decoded(res: http.IncomingMessage): Readable {
  const enc = String(res.headers["content-encoding"] ?? "").toLowerCase();
  if (enc === "gzip" || enc === "x-gzip") return res.pipe(createGunzip());
  if (enc === "deflate") return res.pipe(createInflate());
  if (enc === "br") return res.pipe(createBrotliDecompress());
  return res;
}

function once(url: URL, opts: SafeFetchOptions, deadline: number): Promise<{ res: http.IncomingMessage; req: http.ClientRequest }> {
  const mod = url.protocol === "https:" ? https : http;
  return new Promise((resolve, reject) => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) return reject(new SafeFetchError("TIMEOUT", "The site took too long to answer"));
    const req = mod.request(
      url,
      {
        method: "GET",
        headers: { "user-agent": "CallbackIQ (profile import)", accept: "text/html,application/json,text/plain;q=0.9,*/*;q=0.1", "accept-encoding": "gzip, deflate, br", ...opts.headers },
        lookup: publicOnlyLookup as unknown as typeof dnsLookup,
        agent: false,
      },
      (res) => resolve({ res, req }),
    );
    const timer = setTimeout(() => req.destroy(new SafeFetchError("TIMEOUT", "The site took too long to answer")), remaining);
    req.on("close", () => clearTimeout(timer));
    req.on("error", (err: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      if (err instanceof SafeFetchError) return reject(err);
      if (err.code === "EPRIVATE") return reject(new SafeFetchError("BLOCKED_ADDRESS", "Only public web addresses can be read"));
      reject(new SafeFetchError("NETWORK", `Could not reach ${url.hostname}`));
    });
    req.end();
  });
}

function readBody(res: http.IncomingMessage, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const stream = decoded(res);
    stream.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
        res.destroy();
        stream.destroy();
        reject(new SafeFetchError("TOO_LARGE", "That page is too large to read"));
        return;
      }
      chunks.push(chunk);
    });
    stream.on("end", () => resolve(Buffer.concat(chunks)));
    stream.on("error", () => reject(new SafeFetchError("NETWORK", "The page could not be read")));
  });
}

const TEXT_TYPES = /^(text\/|application\/(json|xhtml\+xml|vnd\.github))/;

/** GET a public address, following up to 3 checked redirects. `accepts` refuses a content type before its body is read. */
async function get(raw: string, opts: SafeFetchOptions, accepts: (contentType: string) => boolean): Promise<SafeDownload> {
  const deadline = Date.now() + (opts.timeoutMs ?? 15_000);
  let url = checkUrl(raw);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const { res } = await once(url, opts, deadline);
    const status = res.statusCode ?? 0;
    if (status >= 300 && status < 400 && res.headers.location) {
      res.resume();
      if (hop === MAX_REDIRECTS) throw new SafeFetchError("TOO_MANY_REDIRECTS", "The site redirected too many times");
      url = checkUrl(new URL(res.headers.location, url).toString());
      continue;
    }
    if (status < 200 || status >= 300) {
      res.resume();
      throw new SafeFetchError("HTTP_STATUS", `${url.hostname} answered ${status}`, status);
    }
    const contentType = String(res.headers["content-type"] ?? "").toLowerCase();
    if (contentType && !accepts(contentType)) {
      res.destroy();
      throw new SafeFetchError("NOT_TEXT", "That address is not a web page");
    }
    const max = opts.maxBytes ?? 2 * 1024 * 1024;
    if (Number(res.headers["content-length"] ?? 0) > max) {
      res.destroy();
      throw new SafeFetchError("TOO_LARGE", "That page is too large to read");
    }
    return { url: url.toString(), status, contentType, frameable: allowsFraming(res.headers), body: await readBody(res, max) };
  }
  throw new SafeFetchError("TOO_MANY_REDIRECTS", "The site redirected too many times");
}

/**
 * Whether a page's headers let this app show it in a frame. The app runs on
 * http://127.0.0.1, so only a frame-ancestors that allows every site (or every
 * http site) lets it in, and any X-Frame-Options keeps it out.
 */
export function allowsFraming(headers: http.IncomingHttpHeaders): boolean {
  const policies = String(headers["content-security-policy"] ?? "")
    .toLowerCase()
    .split(/[;,]/)
    .map((d) => d.trim().split(/\s+/))
    .filter((d) => d[0] === "frame-ancestors");
  // When a page sends both, browsers follow frame-ancestors.
  if (policies.length) return policies.every((d) => d.slice(1).some((s) => s === "*" || s === "http:"));
  return !headers["x-frame-options"];
}

/** GET a public text page (HTML, JSON or plain text), following up to 3 checked redirects. */
export async function safeGet(raw: string, opts: SafeFetchOptions = {}): Promise<SafeResponse> {
  const { url, status, contentType, body } = await get(raw, opts, (t) => TEXT_TYPES.test(t));
  return { url, status, contentType, body: body.toString("utf8") };
}

export interface SafeDownload {
  url: string;
  status: number;
  contentType: string;
  /** Whether the site lets this app show the page in a frame. */
  frameable: boolean;
  body: Buffer;
}

/** GET a public page or document (a PDF, a picture) as bytes, checked the same way. */
export async function safeDownload(raw: string, opts: SafeFetchOptions = {}): Promise<SafeDownload> {
  return get(raw, opts, (t) => TEXT_TYPES.test(t) || /^(application\/(pdf|octet-stream)|image\/(png|jpeg|webp|gif))/.test(t));
}

/** What the importers use to fetch; tests pass their own. */
export type WebFetcher = (url: string, opts?: SafeFetchOptions) => Promise<SafeResponse>;
export const defaultWebFetcher: WebFetcher = (url, opts) => safeGet(url, opts);
