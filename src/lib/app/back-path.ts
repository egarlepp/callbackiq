/*
 * "Where to go back to" paths passed to server actions. Only paths inside
 * this app are accepted, so an action can never redirect off-site.
 */

const FALLBACK = "/";

/** The path if it is a plain in-app path ("/jobs/x?y#z"), otherwise "/". */
export function safeBack(path: string): string {
  return path.startsWith("/") &&
    !path.startsWith("//") &&
    !path.includes("\\") &&
    !/[\r\n]/.test(path)
    ? path
    : FALLBACK;
}

/** Adds (or replaces) one query parameter, keeping any #anchor at the end. */
export function withParam(path: string, key: string, value: string): string {
  const safe = safeBack(path);
  const hashAt = safe.indexOf("#");
  const hash = hashAt >= 0 ? safe.slice(hashAt) : "";
  const base = hashAt >= 0 ? safe.slice(0, hashAt) : safe;
  const qAt = base.indexOf("?");
  const pathname = qAt >= 0 ? base.slice(0, qAt) : base;
  const params = new URLSearchParams(qAt >= 0 ? base.slice(qAt + 1) : "");
  params.set(key, value);
  return `${pathname}?${params.toString()}${hash}`;
}
