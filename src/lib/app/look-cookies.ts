import { BRAND_COOKIE, BRAND_PRESETS, CARD_BAR_STYLES, CARD_BARS_COOKIE } from "../brand-colors";
import type { Look } from "../services/settings";
import { THEME_COOKIE } from "../theme";

/*
 * The look (theme, color preset, card bars) lives in cookies so pages paint
 * right before unlock, and in the vault so a backup carries it. These two
 * helpers move it between the two.
 */

const YEAR_SECONDS = 31_536_000;

/** The look as this browser's cookies hold it; a missing or unknown value is left out. */
export function lookFromCookies(get: (name: string) => string | undefined): Look {
  const look: Look = {};
  const theme = get(THEME_COOKIE);
  if (theme === "light" || theme === "dark") look.theme = theme;
  const brand = get(BRAND_COOKIE);
  if (brand && BRAND_PRESETS.some((p) => p.id === brand)) look.brand = brand;
  const bars = CARD_BAR_STYLES.find((v) => v === get(CARD_BARS_COOKIE));
  if (bars) look.cardBars = bars;
  return look;
}

/** Cookies that set a saved look in this browser. A preset this version doesn't know is skipped. */
export function lookToCookies(look: Look): { name: string; value: string; maxAge: number; path: string; sameSite: "lax" }[] {
  const out: { name: string; value: string }[] = [];
  if (look.theme) out.push({ name: THEME_COOKIE, value: look.theme });
  if (look.brand && BRAND_PRESETS.some((p) => p.id === look.brand)) out.push({ name: BRAND_COOKIE, value: look.brand });
  if (look.cardBars) out.push({ name: CARD_BARS_COOKIE, value: look.cardBars });
  return out.map((c) => ({ ...c, maxAge: YEAR_SECONDS, path: "/", sameSite: "lax" }));
}
