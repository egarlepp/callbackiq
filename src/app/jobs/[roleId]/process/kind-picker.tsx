"use client";

import { Search, Star } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { RoundKindIcon } from "@/components/round-kind-icon";
import { inputClass } from "@/components/ui";
import { ROUND_GROUP_BLURBS, ROUND_GROUP_LABELS, ROUND_GROUPS, ROUND_KINDS, roundKind, type RoundGroup } from "@/lib/jobs/round-catalog";

type Tab = RoundGroup | "se";

/**
 * Picks a kind of round from the catalog: groups down the side, the kinds as
 * tiles, a search across all of them, and an "SE favorites" view. Posts
 * `kind` (a catalog key, or empty for a kind the user names) and `name` (the
 * name shown on the job page, which follows the kind until the user edits it).
 */
export function KindPicker({ initialKind, initialName }: { initialKind?: string | null; initialName?: string }) {
  const id = useId();
  const start = roundKind(initialKind);
  const [kind, setKind] = useState<string>(start?.key ?? "");
  const [name, setName] = useState(initialName ?? start?.label ?? "");
  const [tab, setTab] = useState<Tab>(start?.group ?? "work");
  const [query, setQuery] = useState("");

  const q = query.trim().toLowerCase();
  const shown = useMemo(() => {
    if (q) return ROUND_KINDS.filter((k) => `${k.label} ${k.description} ${(k.aliases ?? []).join(" ")}`.toLowerCase().includes(q));
    return tab === "se" ? ROUND_KINDS.filter((k) => k.se) : ROUND_KINDS.filter((k) => k.group === tab);
  }, [q, tab]);

  const pick = (key: string) => {
    const prev = roundKind(kind)?.label ?? "";
    const next = roundKind(key);
    setKind(key);
    if (next && (!name.trim() || name === prev)) setName(next.label);
  };
  const tabs: { id: Tab; label: string; count: number }[] = [
    ...ROUND_GROUPS.map((g) => ({ id: g as Tab, label: ROUND_GROUP_LABELS[g], count: ROUND_KINDS.filter((k) => k.group === g).length })),
    { id: "se", label: "SE favorites", count: ROUND_KINDS.filter((k) => k.se).length },
  ];
  const picked = roundKind(kind);

  return (
    <div className="space-y-3">
      <input type="hidden" name="kind" value={kind} />
      <label className="flex items-center gap-2 rounded-md border border-line-2 bg-field px-3">
        <Search className="size-4 text-muted" aria-hidden />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={`Search ${ROUND_KINDS.length} kinds of round`}
          aria-label="Search kinds of round"
          className="min-h-10 flex-1 bg-transparent text-sm text-ink placeholder:text-muted focus:outline-none"
        />
      </label>
      <div className="grid gap-3 md:grid-cols-[180px_minmax(0,1fr)]">
        <div role="tablist" aria-label="Groups of rounds" className="flex flex-wrap gap-1 md:flex-col">
          {tabs.map((t) => (
            <button title={`Show ${t.label} kinds`}
              key={t.id}
              type="button"
              role="tab"
              aria-selected={!q && tab === t.id}
              onClick={() => {
                setTab(t.id);
                setQuery("");
              }}
              className={`flex min-h-10 items-center gap-2 rounded-md px-2.5 text-left text-sm font-semibold ${
                !q && tab === t.id ? "bg-surface-2 text-accent-text" : "text-ink hover:bg-surface-2"
              }`}
            >
              {t.id === "se" ? <Star className="size-4" aria-hidden /> : null}
              <span className="flex-1">{t.label}</span>
              <span className="text-xs text-muted">{t.count}</span>
            </button>
          ))}
        </div>
        <div>
          <p className="mb-2 text-xs text-muted">{q ? `${shown.length} found` : tab === "se" ? "Kinds that come up most in solutions engineering and SE leader processes." : ROUND_GROUP_BLURBS[tab]}</p>
          <div role="radiogroup" aria-label="Kind of round" className="grid gap-2 sm:grid-cols-2">
            {shown.map((k) => {
              const on = k.key === kind;
              return (
                <button title={`Use ${k.label} as this round's kind`}
                  key={k.key}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => pick(k.key)}
                  className={`flex items-start gap-2.5 rounded-lg border p-2.5 text-left ${on ? "border-accent bg-surface-2 ring-1 ring-accent" : "border-line bg-surface hover:bg-surface-2"}`}
                >
                  <span className={`grid size-8 shrink-0 place-items-center rounded-md ${on ? "bg-accent text-on-accent" : "bg-surface-2 text-accent-text"}`}>
                    <RoundKindIcon icon={k.icon} className="size-4" />
                  </span>
                  <span className="min-w-0">
                    <span className="flex items-center gap-1.5 text-sm font-bold text-ink">
                      {k.label}
                      {k.se ? <span className="rounded-full bg-product-soft px-1.5 text-[10px] font-extrabold text-product">SE</span> : null}
                    </span>
                    <span className="block text-xs text-muted">{k.description}</span>
                  </span>
                </button>
              );
            })}
            {q && !shown.length ? (
              <button title="Use what you typed as this round's kind"
                type="button"
                onClick={() => {
                  setKind("");
                  setName(query.trim().slice(0, 80));
                }}
                className="rounded-lg border border-dashed border-line-2 p-3 text-left text-sm font-semibold text-accent-text hover:bg-surface-2"
              >
                Use “{query.trim().slice(0, 80)}” as your own kind
              </button>
            ) : null}
          </div>
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <label className="block text-sm" htmlFor={`${id}-name`}>
          <span className="font-bold text-ink">Name on the job page</span>
          <input id={`${id}-name`} name="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required className={`${inputClass} mt-1.5`} />
        </label>
        <div className="text-sm">
          <span className="font-bold text-ink">Kind</span>
          <p className="mt-1.5 text-muted">
            {picked ? (
              <>
                <span className="font-semibold text-ink">{picked.label}</span> · {ROUND_GROUP_LABELS[picked.group]}. Usually tests: {picked.tests}
              </>
            ) : (
              "Your own kind: pick one above if it fits, so prep and question tags can follow it."
            )}
          </p>
        </div>
      </div>
    </div>
  );
}
