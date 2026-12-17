import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  BRAND_PRESETS,
  brandPresetCss,
  contrast,
  DARK_MUTED,
  DARK_TEXT,
  DEFAULT_BRAND,
  LIGHT_BG,
  LIGHT_INK,
  LIGHT_SURFACE_2,
  ON_BAR,
  parseBrand,
  parseCardBars,
} from "@/lib/brand-colors";

const root = join(import.meta.dirname, "..");

/** WCAG AA for normal text. */
const AA = 4.5;

describe("theme color presets", () => {
  it("offers fourteen presets with unique ids, Navy first and the default", () => {
    expect(BRAND_PRESETS).toHaveLength(14);
    expect(new Set(BRAND_PRESETS.map((p) => p.id)).size).toBe(14);
    expect(BRAND_PRESETS[0]?.id).toBe("navy");
    expect(DEFAULT_BRAND).toBe("navy");
    for (const id of ["charcoal", "graphite", "violet", "dark-red", "dark-orange"]) {
      expect(BRAND_PRESETS.some((p) => p.id === id)).toBe(true);
    }
  });

  it("falls back to Navy and dark bars for unknown cookie values", () => {
    expect(parseBrand(undefined)).toBe("navy");
    expect(parseBrand("hot-pink")).toBe("navy");
    expect(parseBrand("plum")).toBe("plum");
    expect(parseCardBars(undefined)).toBe("dark");
    expect(parseCardBars("plain")).toBe("plain");
    expect(parseCardBars("subtle")).toBe("subtle");
    expect(parseCardBars("light")).toBe("light");
    expect(parseCardBars("loud")).toBe("dark");
  });

  for (const { id, palette: p } of BRAND_PRESETS) {
    describe(id, () => {
      it("keeps white, body and secondary text readable on the header and bars in light mode", () => {
        for (const bg of [p.brand, p.brand2]) {
          expect(contrast(ON_BAR, bg)).toBeGreaterThanOrEqual(AA);
          expect(contrast(p.onBrand, bg)).toBeGreaterThanOrEqual(AA);
          expect(contrast(p.onBrandMuted, bg)).toBeGreaterThanOrEqual(AA);
          expect(contrast(p.brandAccent, bg)).toBeGreaterThanOrEqual(AA);
        }
        expect(contrast(p.onBrandMuted, p.pill)).toBeGreaterThanOrEqual(AA);
        // Accent buttons on dark surfaces carry the theme color as their text.
        expect(contrast(p.brand, p.brandAccent)).toBeGreaterThanOrEqual(AA);
      });

      it("keeps subtle bars readable with white text and light bars with dark text", () => {
        expect(contrast(ON_BAR, p.barSubtle)).toBeGreaterThanOrEqual(AA);
        expect(contrast(p.brandAccent, p.barSubtle)).toBeGreaterThanOrEqual(3);
        expect(contrast(LIGHT_INK, p.barLight)).toBeGreaterThanOrEqual(AA);
        expect(contrast(p.accentText, p.barLight)).toBeGreaterThanOrEqual(AA);
        // A subtle bar must look lighter than the dark bar.
        expect(contrast(p.barSubtle, p.brand2)).toBeGreaterThanOrEqual(1.3);
      });

      it("keeps the light-mode accent readable: white on buttons, links and icons on the page", () => {
        expect(contrast(ON_BAR, p.accent)).toBeGreaterThanOrEqual(AA);
        for (const bg of ["#ffffff", LIGHT_BG, LIGHT_SURFACE_2]) {
          expect(contrast(p.accentText, bg)).toBeGreaterThanOrEqual(AA);
        }
      });

      it("keeps text readable on dark-mode pages, cards and bars", () => {
        for (const bg of [p.dark.bg, p.dark.surface, p.dark.surface2, p.dark.bar]) {
          expect(contrast(ON_BAR, bg)).toBeGreaterThanOrEqual(AA);
          expect(contrast(DARK_TEXT, bg)).toBeGreaterThanOrEqual(AA);
          expect(contrast(DARK_MUTED, bg)).toBeGreaterThanOrEqual(AA);
          expect(contrast(p.brandAccent, bg)).toBeGreaterThanOrEqual(AA);
        }
        expect(contrast(DARK_TEXT, p.dark.barSoft)).toBeGreaterThanOrEqual(AA);
        // Dark-mode buttons are the accent with the page color as text.
        expect(contrast(p.dark.bg, p.brandAccent)).toBeGreaterThanOrEqual(AA);
      });

      it("keeps a dark-mode bar visibly lighter than the card under it", () => {
        expect(contrast(p.dark.bar, p.dark.surface)).toBeGreaterThanOrEqual(1.15);
      });
    });
  }

  it("matches globals.css for the default, and writes CSS for every other preset", () => {
    const css = readFileSync(join(root, "src/app/globals.css"), "utf8").toLowerCase();
    const navy = BRAND_PRESETS[0]!.palette;
    for (const [name, value] of [
      ["--brand", navy.brand],
      ["--brand-2", navy.brand2],
      ["--brand-line", navy.line],
      ["--brand-trace", navy.trace],
      ["--brand-pill", navy.pill],
      ["--on-brand", navy.onBrand],
      ["--on-brand-muted", navy.onBrandMuted],
      ["--bar", navy.dark.bar],
      ["--bar-subtle", navy.barSubtle],
      ["--bar-light", navy.barLight],
      ["--brand-accent", navy.brandAccent],
      ["--accent", navy.accent],
      ["--accent-text", navy.accentText],
    ] as const) {
      expect(css).toContain(`${name}: ${value}`);
    }
    const generated = brandPresetCss();
    for (const p of BRAND_PRESETS.slice(1)) {
      expect(generated).toContain(`[data-brand="${p.id}"]{`);
      expect(generated).toContain(`[data-theme="dark"][data-brand="${p.id}"]{`);
    }
    expect(generated).not.toContain(`[data-brand="navy"]`);
  });

  it("has no hard-coded navy text or pill colors left in components", () => {
    const hits = execSync(`grep -rliE "\\[#(c9d6e3|9fb2c6|1f3a55|6cc3d5|2f7f94)\\]" src/components src/app --include=*.tsx || true`, { cwd: root })
      .toString()
      .trim();
    expect(hits).toBe("");
  });
});
