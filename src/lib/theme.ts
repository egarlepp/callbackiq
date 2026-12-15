/*
 * Light/dark theme preference. Kept in a cookie so the server renders the
 * right theme on the first paint, with no inline script. Light is the default.
 */

export const THEME_COOKIE = "callbackiq-theme";

export type Theme = "light" | "dark";

export function parseTheme(value: string | undefined): Theme {
  return value === "dark" ? "dark" : "light";
}

/** One year; the cookie holds no personal data, only "light" or "dark". */
export function themeCookie(theme: Theme): string {
  return `${THEME_COOKIE}=${theme}; Path=/; Max-Age=31536000; SameSite=Lax`;
}
