/*
 * Theme colors: the brand color that paints the header, the Home banner and
 * every card's title bar. Only dark presets are offered, because the bars
 * carry white text, light icons, teal accents and pills; each preset is
 * checked for contrast in light and dark mode (tests/brand-colors.test.ts).
 *
 * Kept in a cookie like the light/dark choice, so the server paints the
 * right colors on the first render. The card bar style (dark or plain) is a
 * second cookie.
 */

export const BRAND_COOKIE = "callbackiq-brand";
export const CARD_BARS_COOKIE = "callbackiq-card-bars";

export type CardBars = "dark" | "plain";

/** The values one preset sets. Light-mode values apply in both modes; `dark` replaces the workspace in dark mode. */
export type BrandPalette = {
  /** Header, Home banner, the darkest panels. */
  brand: string;
  /** Card title bars and dark panels (light mode), table header rows. */
  brand2: string;
  /** Borders and hover fills on the brand color. */
  line: string;
  /** Faint traces and dashed borders on the brand color. */
  trace: string;
  /** Count pills that sit on a bar. */
  pill: string;
  /** Body text on the brand color. */
  onBrand: string;
  /** Secondary text on the brand color. */
  onBrandMuted: string;
  dark: {
    bg: string;
    surface: string;
    surface2: string;
    line: string;
    line2: string;
    /** Card title bars in dark mode: a step lighter than the cards, so the bar still reads as a bar. */
    bar: string;
  };
};

export type BrandPreset = { id: string; label: string; hint: string; palette: BrandPalette };

/** White text and icons on the bars. */
export const ON_BAR = "#ffffff";
/** The teal accent (wordmark "IQ", active tab, countdowns); the same on every preset. */
export const TEAL = "#6cc3d5";
/** Dark-mode body and secondary text; they stay the same on every preset. */
export const DARK_TEXT = "#c9d6e3";
export const DARK_MUTED = "#9fb2c6";

function hsl(h: number, s: number, l: number): string {
  const sat = s / 100;
  const light = l / 100;
  const a = sat * Math.min(light, 1 - light);
  const channel = (n: number) => {
    const k = (n + h / 30) % 12;
    const c = light - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(c * 255)
      .toString(16)
      .padStart(2, "0");
  };
  return `#${channel(0)}${channel(8)}${channel(4)}`;
}

/**
 * A palette from one hue and saturation, at the same lightness steps as the
 * original navy, so every preset sits at the same darkness. `lift` raises the
 * bars for presets (charcoal) that need more step between header and bars.
 */
function generated(hue: number, sat: number, lift = 0): BrandPalette {
  const textSat = Math.min(sat, 30);
  return {
    brand: hsl(hue, sat, 10),
    brand2: hsl(hue, sat, 13.5 + lift),
    line: hsl(hue, sat * 0.8, 20 + lift),
    trace: hsl(hue, sat * 0.65, 27 + lift),
    pill: hsl(hue, sat * 0.8, 23 + lift),
    onBrand: hsl(hue, textSat, 84),
    onBrandMuted: hsl(hue, textSat, 72),
    dark: {
      bg: hsl(hue, sat, 10),
      surface: hsl(hue, sat, 13.5),
      surface2: hsl(hue, sat, 16.5),
      line: hsl(hue, sat * 0.8, 20),
      line2: hsl(hue, sat * 0.65, 27),
      bar: hsl(hue, sat, 20 + lift),
    },
  };
}

/** The original navy, exactly as globals.css sets it. */
const NAVY: BrandPalette = {
  brand: "#0b1828",
  brand2: "#0e2137",
  line: "#1c3149",
  trace: "#2c4560",
  pill: "#1f3a55",
  onBrand: "#c9d6e3",
  onBrandMuted: "#9fb2c6",
  dark: {
    bg: "#0b1828",
    surface: "#0e2137",
    surface2: "#102a44",
    line: "#1c3149",
    line2: "#2c4560",
    bar: "#163252",
  },
};

/** Near-black header with dark gray bars, and a gray (not navy) dark mode. */
const CHARCOAL: BrandPalette = {
  brand: "#121315",
  brand2: "#26282c",
  line: "#36393e",
  trace: "#4a4e54",
  pill: "#3a3d42",
  onBrand: "#d6d8dc",
  onBrandMuted: "#a9adb4",
  dark: {
    bg: "#121315",
    surface: "#1b1d20",
    surface2: "#222428",
    line: "#2e3135",
    line2: "#43474d",
    bar: "#2d3034",
  },
};

export const DEFAULT_BRAND = "navy";

export const BRAND_PRESETS: readonly BrandPreset[] = [
  { id: "navy", label: "Navy", hint: "The original CallbackIQ blue", palette: NAVY },
  { id: "charcoal", label: "Charcoal", hint: "Near-black header, dark gray bars", palette: CHARCOAL },
  { id: "slate", label: "Slate", hint: "Cool blue-gray", palette: generated(215, 22) },
  { id: "indigo", label: "Indigo", hint: "Deep blue-violet", palette: generated(234, 42) },
  { id: "plum", label: "Plum", hint: "Dark purple", palette: generated(285, 34) },
  { id: "burgundy", label: "Burgundy", hint: "Dark wine red", palette: generated(348, 46) },
  { id: "espresso", label: "Espresso", hint: "Dark warm brown", palette: generated(24, 34) },
  { id: "olive", label: "Olive", hint: "Dark olive green", palette: generated(70, 30) },
  { id: "forest", label: "Forest", hint: "Deep green", palette: generated(152, 40) },
  { id: "deep-teal", label: "Deep teal", hint: "Dark blue-green", palette: generated(188, 55) },
];

export function parseBrand(value: string | undefined): string {
  return BRAND_PRESETS.some((p) => p.id === value) ? (value as string) : DEFAULT_BRAND;
}

export function parseCardBars(value: string | undefined): CardBars {
  return value === "plain" ? "plain" : "dark";
}

export function brandPreset(id: string): BrandPreset {
  return BRAND_PRESETS.find((p) => p.id === id) ?? (BRAND_PRESETS[0] as BrandPreset);
}

/** One year; the cookies hold no personal data, only a preset name or "dark"/"plain". */
export function brandCookie(id: string): string {
  return `${BRAND_COOKIE}=${parseBrand(id)}; Path=/; Max-Age=31536000; SameSite=Lax`;
}

export function cardBarsCookie(value: CardBars): string {
  return `${CARD_BARS_COOKIE}=${value}; Path=/; Max-Age=31536000; SameSite=Lax`;
}

function lightVars(p: BrandPalette): string {
  return [
    `--brand:${p.brand}`,
    `--brand-2:${p.brand2}`,
    `--brand-line:${p.line}`,
    `--brand-trace:${p.trace}`,
    `--brand-pill:${p.pill}`,
    `--on-brand:${p.onBrand}`,
    `--on-brand-muted:${p.onBrandMuted}`,
    `--bar:${p.brand2}`,
    `--thead:${p.brand2}`,
  ].join(";");
}

function darkVars(p: BrandPalette): string {
  const d = p.dark;
  return [
    `--bg:${d.bg}`,
    `--surface:${d.surface}`,
    `--surface-2:${d.surface2}`,
    `--line:${d.line}`,
    `--line-2:${d.line2}`,
    `--field:${d.bg}`,
    `--thead:${d.line}`,
    `--chip:${d.line}`,
    `--on-accent:${d.bg}`,
    `--bar:${d.bar}`,
  ].join(";");
}

/**
 * CSS for every preset except the default, whose values live in globals.css.
 * Rendered once in the root layout; switching presets only changes
 * <html data-brand>, so the change shows at once without a reload.
 */
export function brandPresetCss(): string {
  return BRAND_PRESETS.filter((p) => p.id !== DEFAULT_BRAND)
    .map(
      (p) =>
        `[data-brand="${p.id}"]{${lightVars(p.palette)}}` +
        `[data-theme="dark"][data-brand="${p.id}"]{${darkVars(p.palette)}}`,
    )
    .join("\n");
}

/* ---- Contrast (WCAG 2.1) ---- */

function channel(hex: string, offset: number): number {
  const v = parseInt(hex.slice(1 + offset, 3 + offset), 16) / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

export function luminance(hex: string): number {
  return 0.2126 * channel(hex, 0) + 0.7152 * channel(hex, 2) + 0.0722 * channel(hex, 4);
}

export function contrast(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
