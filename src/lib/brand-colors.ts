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

export const CARD_BAR_STYLES = ["dark", "subtle", "light", "plain"] as const;
export type CardBars = (typeof CARD_BAR_STYLES)[number];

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
  /** Accent on the brand color and in dark mode: wordmark "IQ", menu icons, active tab, countdowns, dark-mode links. */
  brandAccent: string;
  /** Light mode: primary buttons, focus rings, checkboxes (white text on it). */
  accent: string;
  /** Light mode: links and card icons on white. */
  accentText: string;
  /** "Subtle" card bars in light mode: a few shades lighter than the dark bar, still white text. */
  barSubtle: string;
  /** "Light" card bars in light mode: a pale tint with dark text. */
  barLight: string;
  dark: {
    bg: string;
    surface: string;
    surface2: string;
    line: string;
    line2: string;
    /** Card title bars in dark mode: a step lighter than the cards, so the bar still reads as a bar. */
    bar: string;
    /** "Subtle" and "Light" bars in dark mode, which can't be light: a faint tint of the card. */
    barSoft: string;
  };
};

export type BrandPreset = { id: string; label: string; hint: string; palette: BrandPalette };

/** White text and icons on the bars. */
export const ON_BAR = "#ffffff";
/** Dark-mode body and secondary text; they stay the same on every preset. */
export const DARK_TEXT = "#c9d6e3";
export const DARK_MUTED = "#9fb2c6";
/** Light-mode page and card backgrounds, for contrast checks. */
export const LIGHT_BG = "#f5f4f0";
export const LIGHT_SURFACE_2 = "#f7f8fa";
/** Light-mode heading color, used for text on "Light" bars. */
export const LIGHT_INK = "#0e2137";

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

type Tuning = {
  /** Raises the bars above the header (charcoal-like presets that need a visible step). */
  lift?: number;
  /** Lightness of the header; 10 matches the original navy. */
  brandL?: number;
  /** Accent hue and saturation, when they differ from the brand (gray presets keep the teal accent). */
  accentHue?: number;
  accentSat?: number;
  /** Lightness of the light-mode accent; warm hues need it lower to keep white text readable. */
  accentL?: number;
};

/**
 * A palette from one hue and saturation, at the same lightness steps as the
 * original navy, so every preset sits at the same darkness.
 */
function generated(hue: number, sat: number, t: Tuning = {}): BrandPalette {
  const lift = t.lift ?? 0;
  const b = t.brandL ?? 10;
  const textSat = Math.min(sat, 30);
  const ah = t.accentHue ?? hue;
  const as = t.accentSat ?? Math.max(sat, 45);
  const al = t.accentL ?? 34;
  return {
    brand: hsl(hue, sat, b),
    brand2: hsl(hue, sat, b + 3.5 + lift),
    line: hsl(hue, sat * 0.8, b + 10 + lift),
    trace: hsl(hue, sat * 0.65, b + 17 + lift),
    pill: hsl(hue, sat * 0.8, b + 13 + lift),
    onBrand: hsl(hue, textSat, 84),
    onBrandMuted: hsl(hue, textSat, 72),
    brandAccent: hsl(ah, Math.min(as + 10, 70), 72),
    accent: hsl(ah, as, al),
    accentText: hsl(ah, as, al - 3),
    barSubtle: hsl(hue, sat * 0.85, Math.max(27, b + 12.5 + lift)),
    barLight: hsl(hue, Math.min(sat, 45), 95),
    dark: {
      bg: hsl(hue, sat, 10),
      surface: hsl(hue, sat, 13.5),
      surface2: hsl(hue, sat, 16.5),
      line: hsl(hue, sat * 0.8, 20),
      line2: hsl(hue, sat * 0.65, 27),
      bar: hsl(hue, sat, 20.5 + lift),
      barSoft: hsl(hue, sat, 17),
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
  brandAccent: "#6cc3d5",
  accent: "#2f7f94",
  accentText: "#2a7488",
  barSubtle: "#2a4a6e",
  barLight: "#ecf1f8",
  dark: {
    bg: "#0b1828",
    surface: "#0e2137",
    surface2: "#102a44",
    line: "#1c3149",
    line2: "#2c4560",
    bar: "#163252",
    barSoft: "#132b46",
  },
};

/** Near-black header with dark gray bars, a gray (not navy) dark mode, and the teal accent. */
const CHARCOAL: BrandPalette = {
  brand: "#121315",
  brand2: "#26282c",
  line: "#36393e",
  trace: "#4a4e54",
  pill: "#3a3d42",
  onBrand: "#d6d8dc",
  onBrandMuted: "#a9adb4",
  brandAccent: "#6cc3d5",
  accent: "#2f7f94",
  accentText: "#2a7488",
  barSubtle: "#45484e",
  barLight: "#f1f2f4",
  dark: {
    bg: "#121315",
    surface: "#1b1d20",
    surface2: "#222428",
    line: "#2e3135",
    line2: "#43474d",
    bar: "#2d3034",
    barSoft: "#25272b",
  },
};

export const DEFAULT_BRAND = "navy";

export const BRAND_PRESETS: readonly BrandPreset[] = [
  { id: "navy", label: "Navy", hint: "The original CallbackIQ blue", palette: NAVY },
  { id: "charcoal", label: "Charcoal", hint: "Near-black header, dark gray bars", palette: CHARCOAL },
  { id: "graphite", label: "Graphite", hint: "Medium-dark neutral gray", palette: generated(220, 6, { brandL: 14, lift: 1, accentHue: 191, accentSat: 52 }) },
  { id: "slate", label: "Slate", hint: "Cool blue-gray", palette: generated(215, 22, { accentHue: 208, accentSat: 45 }) },
  { id: "indigo", label: "Indigo", hint: "Deep blue-violet", palette: generated(234, 42) },
  { id: "violet", label: "Violet", hint: "Rich royal purple", palette: generated(262, 52) },
  { id: "plum", label: "Plum", hint: "Dark purple", palette: generated(285, 34) },
  { id: "burgundy", label: "Burgundy", hint: "Dark wine red", palette: generated(348, 46) },
  { id: "dark-red", label: "Dark red", hint: "Deep true red", palette: generated(2, 62, { accentL: 38 }) },
  { id: "dark-orange", label: "Dark orange", hint: "Burnt orange", palette: generated(20, 72, { brandL: 11, lift: 2, accentL: 30 }) },
  { id: "espresso", label: "Espresso", hint: "Dark warm brown", palette: generated(24, 34, { accentL: 30 }) },
  { id: "olive", label: "Olive", hint: "Dark olive green", palette: generated(70, 30, { accentL: 26 }) },
  { id: "forest", label: "Forest", hint: "Deep green", palette: generated(152, 40, { accentL: 28 }) },
  { id: "deep-teal", label: "Deep teal", hint: "Dark blue-green", palette: generated(188, 55, { accentL: 30 }) },
];

export function parseBrand(value: string | undefined): string {
  return BRAND_PRESETS.some((p) => p.id === value) ? (value as string) : DEFAULT_BRAND;
}

export function parseCardBars(value: string | undefined): CardBars {
  return CARD_BAR_STYLES.find((v) => v === value) ?? "dark";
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
    `--bar-subtle:${p.barSubtle}`,
    `--bar-light:${p.barLight}`,
    `--brand-accent:${p.brandAccent}`,
    `--accent:${p.accent}`,
    `--accent-text:${p.accentText}`,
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
    `--accent:${p.brandAccent}`,
    `--accent-text:${p.brandAccent}`,
    `--bar:${d.bar}`,
    `--bar-subtle:${d.barSoft}`,
    `--bar-light:${d.barSoft}`,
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
