import path from "node:path";

/*
 * What a stored file may do when it is shown inside the page. Uploaded HTML
 * is someone else's page, so it only opens under a sandboxing
 * Content-Security-Policy: no scripts, no forms, no network except web fonts
 * and inline styles. The type comes from the file's name, never from the
 * type the upload claimed.
 */

export const HTML_POLICY = [
  "sandbox",
  "default-src 'none'",
  "style-src 'unsafe-inline' https://fonts.googleapis.com",
  "font-src https://fonts.gstatic.com data:",
  "img-src data:",
].join("; ");

/**
 * For an HTML file the user opens in a browser tab of its own, where its
 * scripts may run. The sandbox has no allow-same-origin, so the page counts as
 * a stranger to this app: it cannot read the app's pages, storage or cookies.
 * default-src 'none' covers connect-src, so scripts cannot fetch from the app
 * or anywhere else, and no form, pop-up or frame is allowed. Never add
 * allow-same-origin here, and never use this policy for a view inside the app.
 */
export const HTML_TAB_POLICY = [
  "sandbox allow-scripts",
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline' https://fonts.googleapis.com",
  "font-src https://fonts.gstatic.com data:",
  "img-src data:",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

export type InlineView = "pdf" | "image" | "html";

const INLINE: Record<string, { view: InlineView; contentType: string }> = {
  ".pdf": { view: "pdf", contentType: "application/pdf" },
  ".png": { view: "image", contentType: "image/png" },
  ".jpg": { view: "image", contentType: "image/jpeg" },
  ".jpeg": { view: "image", contentType: "image/jpeg" },
  ".webp": { view: "image", contentType: "image/webp" },
  ".gif": { view: "image", contentType: "image/gif" },
  ".html": { view: "html", contentType: "text/html; charset=utf-8" },
  ".htm": { view: "html", contentType: "text/html; charset=utf-8" },
};

/** How the browser may show this file in the page, or null when it can only be downloaded. */
export function inlineFile(fileName: string): { view: InlineView; contentType: string } | null {
  return INLINE[path.extname(fileName).toLowerCase()] ?? null;
}
