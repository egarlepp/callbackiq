import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import https from "node:https";
import { BlockList, isIP } from "node:net";
import type { Readable } from "node:stream";
import zlib from "node:zlib";

/*
 * Fetches a calendar feed straight from this computer to Google or Microsoft.
 *
 * The feed link works like a password, so it is never logged and never put in
 * an error message. Only https is fetched (webcal:// links are read as
 * https://). Every address the host name resolves to must be a public one,
 * checked at connect time so a DNS answer cannot be swapped in between the
 * check and the connection; redirects are followed by hand, at most three,
 * and each hop is checked the same way. The body is capped in size and the
 * whole request in time.
 */

export const MAX_FEED_BYTES = 10 * 1024 * 1024;
export const FEED_TIMEOUT_MS = 20_000;
const MAX_REDIRECTS = 3;
const MAX_URL_LENGTH = 2048;

export type FeedErrorCode =
  | "INVALID_URL"
  | "NOT_HTTPS"
  | "PRIVATE_ADDRESS"
  | "NOT_FOUND"
  | "FORBIDDEN"
  | "HTTP_ERROR"
  | "TOO_LARGE"
  | "TIMEOUT"
  | "NETWORK"
  | "TOO_MANY_REDIRECTS"
  | "NOT_A_CALENDAR"
  | "PARSE_FAILED";

export const FEED_ERROR_MESSAGES: Record<FeedErrorCode, string> = {
  INVALID_URL: "That is not a calendar link. Copy the whole link that ends in .ics.",
  NOT_HTTPS: "Use the https:// (or webcal://) link. Plain http links are not accepted because the link works like a password.",
  PRIVATE_ADDRESS: "That link points at this computer or a private network, so it was not opened.",
  NOT_FOUND: "The calendar says that link does not exist. It may have been reset or unpublished: copy it again.",
  FORBIDDEN: "The calendar refused the link. It may have been reset, or your organization may block publishing.",
  HTTP_ERROR: "The calendar service returned an error. Try Refresh again later.",
  TOO_LARGE: "That calendar is over 10 MB. Publish a smaller calendar, or a shorter date range in Outlook.",
  TIMEOUT: "The calendar took too long to answer. Try Refresh again later.",
  NETWORK: "Could not reach the calendar service. Check your connection.",
  TOO_MANY_REDIRECTS: "The link redirected too many times.",
  NOT_A_CALENDAR: "That link did not return a calendar. Check you copied the ICS link, not the HTML one.",
  PARSE_FAILED: "The calendar could not be read.",
};

export class FeedError extends Error {
  constructor(readonly code: FeedErrorCode) {
    super(FEED_ERROR_MESSAGES[code]);
    this.name = "FeedError";
  }
}

/**
 * Checks and normalizes a pasted feed link. webcal:// becomes https://;
 * anything else that is not https, carries a user name or password, or names
 * an IP address directly is refused.
 */
export function normalizeFeedUrl(raw: string): URL {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH) throw new FeedError("INVALID_URL");
  const withScheme = trimmed.replace(/^webcals?:\/\//i, "https://");
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    throw new FeedError("INVALID_URL");
  }
  if (url.protocol !== "https:") throw new FeedError(url.protocol === "http:" ? "NOT_HTTPS" : "INVALID_URL");
  if (url.username || url.password) throw new FeedError("INVALID_URL");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host)) {
    if (!isPublicAddress(host)) throw new FeedError("PRIVATE_ADDRESS");
  } else if (!host.includes(".") || host.endsWith(".local") || host.endsWith(".localhost") || host === "localhost") {
    throw new FeedError("PRIVATE_ADDRESS");
  }
  if (url.port && url.port !== "443") throw new FeedError("INVALID_URL");
  url.hash = "";
  return url;
}

const blocked = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  blocked.addSubnet(net, prefix, "ipv4");
}
for (const [net, prefix] of [
  ["::", 128],
  ["::1", 128],
  ["64:ff9b::", 96],
  ["64:ff9b:1::", 48],
  ["100::", 64],
  ["2001::", 23],
  ["2001:db8::", 32],
  ["fc00::", 7],
  ["fe80::", 10],
  ["fec0::", 10],
  ["ff00::", 8],
] as const) {
  blocked.addSubnet(net, prefix, "ipv6");
}

/** True for an address on the public internet; false for loopback, private, link-local and reserved ranges. */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !blocked.check(address, "ipv4");
  if (family === 6) {
    const lower = address.toLowerCase();
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
    if (mapped?.[1]) return isPublicAddress(mapped[1]);
    if (/^::ffff:/.test(lower)) return false;
    return !blocked.check(address, "ipv6");
  }
  return false;
}

type LookupCallback = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

/** A DNS lookup that refuses names resolving to any non-public address. */
export function publicOnlyLookup(hostname: string, options: { all?: boolean } | number | undefined, callback: LookupCallback): void {
  dnsLookup(hostname, { all: true }, (err, addresses) => {
    if (err) return callback(err, []);
    if (!addresses.length || addresses.some((a) => !isPublicAddress(a.address))) {
      const refused: NodeJS.ErrnoException = new Error("Address not allowed");
      refused.code = "EPRIVATE";
      return callback(refused, []);
    }
    if (typeof options === "object" && options?.all) return callback(null, addresses);
    const [first] = addresses;
    if (first) callback(null, first.address, first.family);
  });
}

interface HopResult {
  redirect?: string;
  body?: string;
}

function requestOnce(url: URL, deadline: number): Promise<HopResult> {
  return new Promise((resolve, reject) => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) return reject(new FeedError("TIMEOUT"));
    const req = https.request(
      url,
      {
        method: "GET",
        lookup: publicOnlyLookup as unknown as typeof dnsLookup,
        headers: { accept: "text/calendar, text/plain;q=0.5, */*;q=0.1", "accept-encoding": "gzip, deflate, br", "user-agent": "CallbackIQ calendar feed reader" },
        agent: false,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          return resolve({ redirect: res.headers.location });
        }
        if (status === 404 || status === 410) {
          res.resume();
          return reject(new FeedError("NOT_FOUND"));
        }
        if (status === 401 || status === 403) {
          res.resume();
          return reject(new FeedError("FORBIDDEN"));
        }
        if (status < 200 || status >= 300) {
          res.resume();
          return reject(new FeedError("HTTP_ERROR"));
        }
        const encoding = String(res.headers["content-encoding"] ?? "identity").toLowerCase();
        const decoders: Record<string, () => Readable> = {
          gzip: () => res.pipe(zlib.createGunzip()),
          "x-gzip": () => res.pipe(zlib.createGunzip()),
          deflate: () => res.pipe(zlib.createInflate()),
          br: () => res.pipe(zlib.createBrotliDecompress()),
        };
        if (encoding !== "identity" && !decoders[encoding]) {
          res.resume();
          return reject(new FeedError("NOT_A_CALENDAR"));
        }
        const declared = Number(res.headers["content-length"] ?? 0);
        if (declared > MAX_FEED_BYTES) {
          res.destroy();
          return reject(new FeedError("TOO_LARGE"));
        }
        const decode = decoders[encoding];
        const stream: Readable = decode ? decode() : res;
        const chunks: Buffer[] = [];
        let size = 0;
        stream.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_FEED_BYTES) {
            res.destroy();
            stream.destroy();
            reject(new FeedError("TOO_LARGE"));
            return;
          }
          chunks.push(chunk);
        });
        stream.on("end", () => resolve({ body: Buffer.concat(chunks).toString("utf8") }));
        stream.on("error", () => reject(new FeedError("NETWORK")));
        res.on("error", () => reject(new FeedError("NETWORK")));
      },
    );
    const timer = setTimeout(() => {
      req.destroy();
      reject(new FeedError("TIMEOUT"));
    }, remaining);
    req.on("close", () => clearTimeout(timer));
    req.on("error", (err: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      reject(new FeedError(err.code === "EPRIVATE" ? "PRIVATE_ADDRESS" : "NETWORK"));
    });
    req.end();
  });
}

/** Downloads a feed's text. Throws FeedError; the message never contains the link. */
export async function fetchFeedText(url: URL, timeoutMs = FEED_TIMEOUT_MS): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  let current = normalizeFeedUrl(url.toString());
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const result = await requestOnce(current, deadline);
    if (result.body !== undefined) return result.body;
    let next: URL;
    try {
      next = new URL(result.redirect ?? "", current);
    } catch {
      throw new FeedError("INVALID_URL");
    }
    current = normalizeFeedUrl(next.toString());
  }
  throw new FeedError("TOO_MANY_REDIRECTS");
}

/** The fetcher the app uses; tests pass their own. */
export type FeedFetcher = (url: URL) => Promise<string>;
export const defaultFeedFetcher: FeedFetcher = (url) => fetchFeedText(url);
