"use client";

import { CircleX, Copy, GitCompareArrows, Square, Trophy } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { Banner, Button, Chip, inputClass, selectClass, tableClass, tableWrapClass, tdClass, thClass } from "@/components/ui";
import type { CompareResult } from "@/lib/speech/compare";

export interface CompareChoice {
  path: string;
  label: string;
  familyLabel: string;
}

const TIMING_LABELS = { word: "Per word", segment: "Per sentence", none: "None" } as const;

const fileInputClass =
  "text-sm file:mr-3 file:min-h-11 file:rounded-md file:border-0 file:bg-accent file:px-4 file:font-bold file:text-on-accent";

type Phase = { kind: "idle" } | { kind: "running"; done: number; total: number } | { kind: "done" } | { kind: "error"; message: string };

const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
const secs = (n: number) => (n >= 60 ? `${Math.floor(n / 60)} min ${Math.round(n % 60)} s` : `${n.toFixed(1)} s`);

/** Settings > Speech > Compare models: one clip of your recording through several models, side by side. */
export function SpeechCompare({
  choices,
  maxModels,
  clipOptions,
  defaultClip,
}: {
  choices: readonly CompareChoice[];
  maxModels: number;
  clipOptions: readonly number[];
  defaultClip: number;
}) {
  const [ticked, setTicked] = useState<string[]>(() => choices.slice(0, Math.min(2, maxModels)).map((c) => c.path));
  const [results, setResults] = useState<CompareResult[]>([]);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [hadReference, setHadReference] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);

  if (choices.length === 0) {
    return <p className="text-sm text-muted">No speech models found on this computer yet. Download one or two in Handy, reload this page, then compare them here.</p>;
  }

  const toggle = (path: string) =>
    setTicked((cur) => (cur.includes(path) ? cur.filter((p) => p !== path) : cur.length >= maxModels ? cur : [...cur, path]));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    form.delete("model");
    for (const p of ticked) form.append("model", p);
    setResults([]);
    setHadReference(typeof form.get("reference") === "string" && String(form.get("reference")).trim() !== "");
    setPhase({ kind: "running", done: 0, total: ticked.length });
    const controller = new AbortController();
    abort.current = controller;
    try {
      const res = await fetch("/api/speech/compare", { method: "POST", body: form, signal: controller.signal });
      if (!res.ok || !res.body) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setPhase({ kind: "error", message: body.error ?? "The comparison could not start." });
        return;
      }
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      let done = 0;
      for (;;) {
        const { value, done: finished } = await reader.read();
        if (finished) break;
        buffer += value;
        let nl = buffer.indexOf("\n");
        while (nl >= 0) {
          const line = buffer.slice(0, nl).trim();
          buffer = buffer.slice(nl + 1);
          nl = buffer.indexOf("\n");
          if (!line) continue;
          const msg = JSON.parse(line) as { result?: CompareResult; error?: string; done?: boolean };
          if (msg.result) {
            done += 1;
            const r = msg.result;
            setResults((cur) => [...cur, r]);
            setPhase({ kind: "running", done, total: ticked.length });
          }
          if (msg.error) {
            setPhase({ kind: "error", message: msg.error });
            return;
          }
          if (msg.done) setPhase({ kind: "done" });
        }
      }
      setPhase((p) => (p.kind === "running" ? { kind: "done" } : p));
    } catch (err) {
      setPhase(
        controller.signal.aborted
          ? { kind: "error", message: "Stopped. The model that was running finishes on its own; no others start." }
          : { kind: "error", message: err instanceof Error ? err.message : "The comparison failed." },
      );
    } finally {
      abort.current = null;
    }
  }

  const ok = results.filter((r): r is Extract<CompareResult, { ok: true }> => r.ok);
  const best = hadReference && ok.length > 1 ? ok.reduce((a, b) => ((b.wordErrorRate ?? 9) < (a.wordErrorRate ?? 9) ? b : a)) : null;
  const fastest = ok.length > 1 ? ok.reduce((a, b) => ((b.speed ?? 0) > (a.speed ?? 0) ? b : a)) : null;
  const running = phase.kind === "running";

  return (
    <div className="space-y-4">
      <form onSubmit={submit} className="space-y-4">
        <div>
          <div className="mb-1 text-sm font-bold text-ink">1. A recording of you</div>
          <input name="audio" type="file" required accept="audio/*,video/*,.m4a,.mp3,.wav,.webm,.ogg,.flac,.mp4" className={fileInputClass} disabled={running} />
          <label className="mt-2 flex items-center gap-2 text-sm text-text">
            Use the first
            <select name="clipSeconds" defaultValue={String(defaultClip)} className={selectClass} disabled={running}>
              {clipOptions.map((s) => (
                <option key={s} value={s}>
                  {s / 60} min
                </option>
              ))}
            </select>
            of it. Each model runs on the same clip.
          </label>
        </div>

        <fieldset>
          <legend className="mb-1 text-sm font-bold text-ink">
            2. Models to compare <span className="font-normal text-muted">(up to {maxModels})</span>
          </legend>
          <div className="grid gap-2 md:grid-cols-2">
            {choices.map((c) => {
              const on = ticked.includes(c.path);
              const full = !on && ticked.length >= maxModels;
              return (
                <label
                  key={c.path}
                  title={full ? `Untick one first: at most ${maxModels} models at a time` : c.path}
                  className={`flex items-start gap-3 rounded-lg border p-3 text-sm ${on ? "border-accent bg-surface-2" : "border-line-2"} ${full ? "opacity-60" : "cursor-pointer"}`}
                >
                  <input type="checkbox" checked={on} disabled={full || running} onChange={() => toggle(c.path)} className="mt-1" />
                  <span>
                    <span className="font-bold text-ink">{c.label}</span>
                    <span className="block text-xs text-muted">{c.familyLabel}</span>
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>

        <div>
          <label htmlFor="compare-reference" className="mb-1 block text-sm font-bold text-ink">
            3. What was said <span className="font-normal text-muted">(optional)</span>
          </label>
          <textarea
            id="compare-reference"
            name="reference"
            rows={4}
            className={inputClass}
            disabled={running}
            placeholder="Paste or type exactly what is said in that clip. Each model then gets a word error rate: the share of words it got wrong, left out or added. Lower is better."
          />
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="submit"
            title="Transcribe the clip with each ticked model, one after another, on this computer"
            icon={<GitCompareArrows />}
            disabled={running || ticked.length === 0}
          >
            {running ? `Running model ${Math.min(phase.done + 1, phase.total)} of ${phase.total}…` : "Compare"}
          </Button>
          {running ? (
            <Button type="button" variant="secondary" title="Stop after the model that is running now" icon={<Square />} onClick={() => abort.current?.abort()}>
              Stop
            </Button>
          ) : null}
          <span className="text-xs text-muted">Runs on this computer only. Loading each model can take a minute; only the run log keeps a line per model.</span>
        </div>
      </form>

      {phase.kind === "error" ? <Banner tone="error">{phase.message}</Banner> : null}

      {results.length > 0 ? (
        <>
          <div className={tableWrapClass}>
            <table className={tableClass}>
              <thead>
                <tr>
                  <th className={thClass}>Model</th>
                  {hadReference ? <th className={thClass} title="Share of words wrong, missing or added compared with what you pasted. Lower is better.">Word error rate</th> : null}
                  <th className={thClass}>Words</th>
                  <th className={thClass} title="Time to load the model, then to transcribe the clip">Load · transcribe</th>
                  <th className={thClass} title="Seconds of audio per second of work. Above 1x is faster than real time.">Speed</th>
                  <th className={thClass} title="Fillers it kept (um, uh, like, you know). Some models drop them.">Fillers</th>
                  <th className={thClass} title="Timing detail it gives. Per word measures pauses in practice.">Timings</th>
                </tr>
              </thead>
              <tbody>
                {results.map((r) =>
                  r.ok ? (
                    <tr key={r.path}>
                      <td className={tdClass}>
                        <div className="font-bold text-ink">{r.label}</div>
                        <div className="text-xs text-muted">{r.familyLabel}</div>
                        <div className="mt-1 flex flex-wrap gap-1">
                          {best?.path === r.path ? (
                            <Chip tone="people">
                              <Trophy className="mr-1 inline size-3" aria-hidden />
                              Most accurate
                            </Chip>
                          ) : null}
                          {fastest?.path === r.path ? <Chip tone="process">Fastest</Chip> : null}
                        </div>
                      </td>
                      {hadReference ? <td className={`${tdClass} font-bold text-ink`}>{r.wordErrorRate === null ? "–" : pct(r.wordErrorRate)}</td> : null}
                      <td className={tdClass}>{r.wordCount.toLocaleString()}</td>
                      <td className={`${tdClass} whitespace-nowrap`}>
                        {r.loadSeconds === null ? "–" : r.loadSeconds === 0 ? "loaded" : secs(r.loadSeconds)} · {secs(r.transcribeSeconds)}
                      </td>
                      <td className={tdClass}>{r.speed === null ? "–" : `${r.speed.toFixed(1)}x`}</td>
                      <td className={tdClass}>{r.fillers ?? "–"}</td>
                      <td className={tdClass}>{TIMING_LABELS[r.timing]}</td>
                    </tr>
                  ) : (
                    <tr key={r.path}>
                      <td className={tdClass}>
                        <div className="font-bold text-ink">{r.label}</div>
                        <div className="text-xs text-muted">{r.familyLabel}</div>
                      </td>
                      <td className={`${tdClass} text-danger`} colSpan={hadReference ? 6 : 5}>
                        <CircleX className="mr-1 inline size-4" aria-hidden />
                        Failed: <span className="break-words whitespace-pre-wrap">{r.error}</span>
                      </td>
                    </tr>
                  ),
                )}
              </tbody>
            </table>
          </div>

          <div className="grid gap-3 lg:grid-cols-2">
            {ok.map((r) => (
              <div key={r.path} className="rounded-lg border border-line p-4">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-sm font-bold text-ink">{r.label}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    title="Copy this model's transcript of the clip"
                    icon={<Copy />}
                    onClick={() => {
                      void navigator.clipboard.writeText(r.text).then(() => setCopied(r.path));
                    }}
                  >
                    {copied === r.path ? "Copied" : "Copy"}
                  </Button>
                </div>
                <p className="max-h-64 overflow-y-auto text-sm whitespace-pre-wrap text-text">{r.text || <span className="text-muted">Nothing heard.</span>}</p>
              </div>
            ))}
          </div>
          {phase.kind === "done" ? (
            <p className="text-sm text-muted">
              Found the one you like? Pick it above for the uses it suits, in its column under <a href="#uses" className="font-semibold text-accent-text underline">Models and where each is used</a>.
            </p>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
