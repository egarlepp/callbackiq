/*
 * CallbackIQ is a single-user desktop app that binds to 127.0.0.1. Only a
 * request addressed to this computer is served. A request whose Host names a
 * public domain means another site in the same browser has pointed its own
 * name at this machine to reach the vault through the browser (DNS rebinding);
 * it is refused.
 *
 * If you ever bind the app to a LAN address or a real hostname on purpose, add
 * that host here.
 */
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/**
 * The host part of a Host header, without its port. Only a numeric port is taken off: anything else after the host
 * stays, so a malformed header never reads as a local one. Keeps a bracketed IPv6 literal whole.
 */
export function hostName(hostHeader: string): string {
  const host = hostHeader.trim().toLowerCase();
  return /^(\[[^\]]*\]|[^:]*)(:[0-9]+)?$/.exec(host)?.[1] ?? host;
}

/** True when the Host header names this computer (any port), so the request may be served. */
export function hostIsLocal(hostHeader: string | null | undefined): boolean {
  if (!hostHeader) return false;
  return LOCAL_HOSTS.has(hostName(hostHeader));
}
