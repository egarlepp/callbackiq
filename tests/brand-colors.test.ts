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
  ON_BAR,
  parseBrand,
  parseCardBars,
  TEAL,
} from "@/lib/brand-colors";

const root = join(import.meta.dirname, "..");

/** WCAG AA for normal text. */
const AA = 4.5;

describe("theme color presets", () => {
  it("offers ten presets with unique ids, Navy first and the default", () => {
    expect(BRAND_PRESETS).toHaveLength(10);
    expect(new Set(BRAND_PRESETS.map((p) => p.id)).size).toBe(10);
    expect(BRAND_PRESETS[0]?.id).toBe("navy");
    expect(DEFAULT_BRAND).toBe("navy");
    expect(BRAND_PRESETS.some((p) => p.id === "charcoal")).toBe(true);
  });

  it("falls back to Navy and dark bars for unknown cookie values", () => {
    expect(parseBrand(undefined)).toBe("navy");
    expect(parseBrand("hot-pink")).toBe("navy");
    expect(parseBrand("plum")).toBe("plum");
    expect(parseCardBars(undefined)).toBe("dark");
    expect(parseCardBars("plain")).toBe("plain");
  });

  for (const { id, palette: p } of BRAND_PRESETS) {
    describe(id, () => {
      it("keeps white, body and secondary text readable on the header and bars in light mode", () => {
        for (const bg of [p.brand, p.brand2]) {
          expect(contrast(ON_BAR, bg)).toBeGreaterThanOrEqual(AA);
          expect(contrast(p.onBrand, bg)).toBeGreaterThanOrEqual(AA);
          expect(contrast(p.onBrandMuted, bg)).toBeGreaterThanOrEqual(AA);
          expect(contrast(TEAL, bg)).toBeGreaterThanOrEqual(AA);
        }
        expect(contrast(p.onBrandMuted, p.pill)).toBeGreaterThanOrEqual(AA);
        // Teal buttons carry the theme color as their text.
        expect(contrast(p.brand, TEAL)).toBeGreaterThanOrEqual(AA);
      });

      it("keeps text readable on dark-mode pages, cards and bars", () => {
        for (const bg of [p.dark.bg, p.dark.surface, p.dark.surface2, p.dark.bar]) {
          expect(contrast(ON_BAR, bg)).toBeGreaterThanOrEqual(AA);
          expect(contrast(DARK_TEXT, bg)).toBeGreaterThanOrEqual(AA);
          expect(contrast(DARK_MUTED, bg)).toBeGreaterThanOrEqual(AA);
          expect(contrast(TEAL, bg)).toBeGreaterThanOrEqual(AA);
        }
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
    const hits = execSync(`grep -rliE "#c9d6e3|#9fb2c6|#1f3a55" src --include=*.tsx || true`, { cwd: root })
      .toString()
      .trim();
    expect(hits).toBe("");
  });
});
