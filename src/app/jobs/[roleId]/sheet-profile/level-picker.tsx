"use client";

import { useState } from "react";
import { inputClass } from "@/components/ui";
import { LEVELS, storySplit, type LevelKey } from "@/lib/cheatsheet/role-profile";

/**
 * Step 3 of the role profile builder: the level, with example titles, and
 * the hands-on share. Picking a level moves the share to that level's usual
 * value; the slider and the number box then set it freely, for any level.
 * Posts `level` and `handsOn`.
 */
export function LevelPicker({ level: initialLevel, handsOn: initialShare }: { level: LevelKey; handsOn: number }) {
  const [level, setLevel] = useState<LevelKey>(initialLevel);
  const [share, setShare] = useState<number>(initialShare);
  const split = storySplit(share);
  const set = (v: string) => {
    const n = Number(v);
    if (Number.isFinite(n)) setShare(Math.min(100, Math.max(0, Math.round(n))));
  };
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <fieldset className="space-y-2">
        <legend className="mb-1 text-xs font-bold tracking-wide text-muted uppercase">Level</legend>
        {LEVELS.map((l) => (
          <label key={l.key} title={`${l.label}: ${l.blurb}`} className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${level === l.key ? "border-accent bg-surface-2" : "border-line"}`}>
            <input
              type="radio"
              name="level"
              value={l.key}
              checked={level === l.key}
              onChange={() => {
                setLevel(l.key);
                setShare(l.handsOn);
              }}
              className="mt-1 size-4 accent-[var(--accent)]"
            />
            <span>
              <span className="block font-bold text-ink">{l.label}</span>
              <span className="block text-sm text-muted">{l.blurb}</span>
              <span className="block text-xs text-muted">Titles: {l.titles}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="space-y-3">
        <label className="block">
          <span className="mb-1 block text-xs font-bold tracking-wide text-muted uppercase">Hands-on share, for any level</span>
          <input type="range" min={0} max={100} step={5} value={share} onChange={(e) => set(e.target.value)} className="w-full accent-[var(--accent)]" aria-label="Hands-on share in percent" title="How much of the job is doing the work yourself" />
        </label>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
          {LEVELS.map((l) => (
            <button key={l.key} type="button" title={`Set the hands-on share to the usual one for ${l.label}`} onClick={() => setShare(l.handsOn)} className="rounded-full border border-line px-2 py-0.5 hover:bg-surface-2">
              {l.label} {l.handsOn}%
            </button>
          ))}
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input name="handsOn" type="number" min={0} max={100} step={5} value={share} onChange={(e) => set(e.target.value)} className={`${inputClass} w-24`} aria-label="Hands-on share" />
          <span>% hands-on</span>
        </label>
        <p className="text-sm text-muted">
          Titles are examples only. A Director who still carries deals can pick Player coach, and a hands-on VP can stay Executive and set 40%.
        </p>
        <p className="text-sm text-ink">
          At {share}%: of five story cards, {split.own} about your own work and {split.team} about leading people.
          {share >= 30 ? " Technical sections start on." : " Technical sections start off."}
        </p>
      </div>
    </div>
  );
}
