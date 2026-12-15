/**
 * Refuses cross-site requests to the upload route handlers. The app binds to
 * 127.0.0.1 only; this stops another site in the same browser from posting.
 */
export function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return request.headers.get("sec-fetch-site") !== "cross-site";
  try {
    return new URL(origin).host === new URL(request.url).host || new URL(origin).host === request.headers.get("host");
  } catch {
    return false;
  }
}
