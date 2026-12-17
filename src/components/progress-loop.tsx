import { Repeat } from "lucide-react";
import { LOOK } from "@/components/home-loop";
import type { LoopRow } from "@/lib/services/progress-loop";

/** Progress, "By the loop": a row per P with its headline, weekly bars and one number. */
export function ProgressLoop({ rows, weeks }: { rows: readonly LoopRow[]; weeks: number }) {
  return (
    <section className="card mb-6 overflow-hidden rounded-xl border border-line bg-surface">
      <div className="card-bar flex items-center gap-2.5 border-b border-line px-5 py-3">
        <Repeat className="size-5 text-accent-text" aria-hidden />
        <h2 className="text-lg font-extrabold">By the loop</h2>
        <span className="text-sm text-muted">Last {weeks} weeks</span>
      </div>
      <ul className="divide-y divide-line">
        {rows.map((r) => {
          const look = LOOK[r.key];
          const max = Math.max(...r.bars.map((b) => b ?? 0), 1);
          return (
            <li key={r.key} className="grid grid-cols-[7rem_minmax(0,1fr)] items-center gap-x-5 gap-y-2 px-5 py-4 md:grid-cols-[9rem_minmax(0,1fr)_12rem_4rem]">
              <span className={`text-sm font-extrabold tracking-widest uppercase ${look.ink}`}>{look.name}</span>
              <div>
                <div className="font-bold text-ink">{r.headline}</div>
                <div className="text-[13px] text-muted">{r.sub}</div>
              </div>
              <div className="col-start-2 flex h-10 items-end gap-1.5 md:col-start-auto" aria-hidden>
                {r.bars.map((b, i) => (
                  <span
                    key={i}
                    className={`w-full rounded-sm ${b ? look.button : "bg-line"}`}
                    style={{ height: `${b ? Math.max(8, (b / max) * 100) : 6}%`, opacity: b ? 0.45 + ((i + 1) / r.bars.length) * 0.55 : 1 }}
                  />
                ))}
              </div>
              <span className={`hidden text-right text-2xl font-extrabold md:block ${look.ink}`}>{r.stat}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
