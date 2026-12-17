"use client";

import { Check, PanelTop, Rows3 } from "lucide-react";
import { useSyncExternalStore } from "react";
import { BRAND_PRESETS, brandCookie, cardBarsCookie, parseBrand, parseCardBars, type BrandPreset, type CardBars } from "@/lib/brand-colors";

function subscribe(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-brand", "data-card-bars"] });
  return () => observer.disconnect();
}

function useHtmlData<T extends string>(read: () => T, server: T): T {
  return useSyncExternalStore(subscribe, read, () => server);
}

/** A small picture of the preset: header, a card with its title bar, in light and in dark mode. */
function Swatch({ preset }: { preset: BrandPreset }) {
  const p = preset.palette;
  return (
    <span className="grid grid-cols-2 gap-1.5" aria-hidden>
      {[
        { page: "#f5f4f0", card: "#ffffff", bar: p.brand2, line: "#e1e4e8", body: "#cbd3dc" },
        { page: p.dark.bg, card: p.dark.surface, bar: p.dark.bar, line: p.dark.line, body: p.dark.line2 },
      ].map((m, i) => (
        <span key={i} className="block overflow-hidden rounded-md border border-line" style={{ background: m.page }}>
          <span className="flex h-3 items-center gap-1 px-1.5" style={{ background: p.brand }}>
            <span className="h-1 w-4 rounded-full bg-white/80" />
            <span className="h-1 w-2 rounded-full" style={{ background: "#6cc3d5" }} />
          </span>
          <span className="m-1.5 block overflow-hidden rounded-sm border" style={{ background: m.card, borderColor: m.line }}>
            <span className="flex h-3 items-center px-1" style={{ background: m.bar }}>
              <span className="h-1 w-6 rounded-full bg-white" />
            </span>
            <span className="block space-y-1 p-1">
              <span className="block h-1 w-9 rounded-full" style={{ background: m.body }} />
              <span className="block h-1 w-6 rounded-full" style={{ background: m.body }} />
            </span>
          </span>
        </span>
      ))}
    </span>
  );
}

export function ColorPresets({ initial }: { initial: string }) {
  const current = useHtmlData(() => parseBrand(document.documentElement.dataset.brand), initial);
  const choose = (id: string) => {
    document.documentElement.dataset.brand = id;
    // Read by the root layout on the next request, so every page renders in the chosen colors.
    document.cookie = brandCookie(id);
  };
  return (
    <div role="radiogroup" aria-label="Theme color" className="grid grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] gap-3">
      {BRAND_PRESETS.map((preset) => {
        const on = preset.id === current;
        return (
          <button
            key={preset.id}
            type="button"
            role="radio"
            aria-checked={on}
            title={on ? `${preset.label} is in use` : `Use ${preset.label} for the header, the Home banner and card bars`}
            onClick={() => choose(preset.id)}
            className={`flex flex-col gap-2.5 rounded-lg border p-3 text-left transition-colors hover:bg-surface-2 ${
              on ? "border-accent ring-2 ring-accent" : "border-line"
            }`}
          >
            <Swatch preset={preset} />
            <span className="flex items-center gap-2">
              <span className="size-4 shrink-0 rounded-full border border-line-2" style={{ background: preset.palette.brand }} aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-bold text-ink">
                  {preset.label}
                  {preset.id === "navy" ? <span className="font-semibold text-muted"> · default</span> : null}
                </span>
                <span className="block text-xs text-muted">{preset.hint}</span>
              </span>
              {on ? <Check className="size-4 shrink-0 text-accent-text" aria-hidden /> : null}
            </span>
          </button>
        );
      })}
    </div>
  );
}

const BAR_CHOICES: { value: CardBars; label: string; hint: string; icon: typeof PanelTop }[] = [
  { value: "dark", label: "Dark bars", hint: "Each card's title row is a bar in the theme color", icon: PanelTop },
  { value: "plain", label: "Plain titles", hint: "Titles sit on the card itself, with a thin line under them", icon: Rows3 },
];

export function CardBarChoice({ initial }: { initial: CardBars }) {
  const current = useHtmlData(() => parseCardBars(document.documentElement.dataset.cardBars), initial);
  const choose = (value: CardBars) => {
    document.documentElement.dataset.cardBars = value;
    document.cookie = cardBarsCookie(value);
  };
  return (
    <div role="radiogroup" aria-label="Card title bars" className="grid gap-3 sm:grid-cols-2">
      {BAR_CHOICES.map((c) => {
        const on = c.value === current;
        const Icon = c.icon;
        return (
          <button
            key={c.value}
            type="button"
            role="radio"
            aria-checked={on}
            title={on ? `${c.label} are in use` : `Use ${c.label.toLowerCase()} on cards`}
            onClick={() => choose(c.value)}
            className={`flex items-start gap-3 rounded-lg border p-3 text-left transition-colors hover:bg-surface-2 ${
              on ? "border-accent ring-2 ring-accent" : "border-line"
            }`}
          >
            <Icon className="mt-0.5 size-5 shrink-0 text-accent-text" aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-bold text-ink">{c.label}</span>
              <span className="block text-xs text-muted">{c.hint}</span>
            </span>
            {on ? <Check className="size-4 shrink-0 text-accent-text" aria-hidden /> : null}
          </button>
        );
      })}
    </div>
  );
}
