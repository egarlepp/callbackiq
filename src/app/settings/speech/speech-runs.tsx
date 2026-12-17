import { ChevronLeft, ChevronRight, Filter, History } from "lucide-react";
import Link from "next/link";
import { SortableTable, type TableColumn, type TableRow } from "@/components/sortable-table";
import { Button, buttonClass, Card, Field, MetricCard, selectClass, tableClass, tableWrapClass, tdClass, thClass } from "@/components/ui";
import type { AppDatabase } from "@/lib/db/client";
import { monthLabel } from "@/lib/services/claude-usage";
import {
  listSpeechRuns,
  SPEECH_RUNS_PAGE_SIZE,
  speechRunMonths,
  speechRunsByModel,
  speechRunTotals,
  type SpeechRunFilter,
} from "@/lib/services/speech-runs";
import { SPEECH_RUN_KIND_LABELS, SPEECH_RUN_KINDS } from "@/lib/speech/run-log";

const BASE = "/settings/speech";

const n = (v: number) => v.toLocaleString("en-US");

/** A length of time: "850 ms", "12.4 s", "3 min 05 s", "1 h 02 min". */
export function formatDuration(seconds: number): string {
  if (!(seconds > 0)) return "0 s";
  if (seconds < 1) return `${Math.round(seconds * 1000)} ms`;
  if (seconds < 60) return `${seconds.toFixed(1)} s`;
  const total = Math.round(seconds);
  if (total < 3600) return `${Math.floor(total / 60)} min ${String(total % 60).padStart(2, "0")} s`;
  return `${Math.floor(total / 3600)} h ${String(Math.floor((total % 3600) / 60)).padStart(2, "0")} min`;
}

/** Seconds of audio per second of work, as "12.5× real time". */
const speedText = (speed: number | null) => (speed === null ? "—" : `${speed >= 10 ? speed.toFixed(0) : speed.toFixed(1)}× real time`);

const when = (d: Date) => d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

function hrefFor(filter: SpeechRunFilter, page: number, thisMonth: string): string {
  const q = new URLSearchParams();
  if (filter.month !== thisMonth) q.set("runsMonth", filter.month ?? "all");
  if (filter.kind) q.set("runsKind", filter.kind);
  if (page > 1) q.set("runsPage", String(page));
  const qs = q.toString();
  return `${BASE}${qs ? `?${qs}` : ""}#runs`;
}

const MODEL_COLUMNS: TableColumn[] = [
  { key: "model", label: "Model" },
  { key: "uses", label: "Used for", sortable: false },
  { key: "runs", label: "Runs", tdClassName: "text-right tabular-nums", thClassName: "text-right" },
  { key: "audio", label: "Audio heard", tdClassName: "text-right tabular-nums", thClassName: "text-right" },
  { key: "work", label: "Time working", tdClassName: "text-right tabular-nums", thClassName: "text-right" },
  { key: "speed", label: "Speed", tdClassName: "text-right tabular-nums", thClassName: "text-right" },
  { key: "failed", label: "Failed", tdClassName: "text-right tabular-nums", thClassName: "text-right" },
];

const RUN_HEADERS: { label: string; numeric?: boolean }[] = [
  { label: "When" },
  { label: "Used for" },
  { label: "Model" },
  { label: "Audio", numeric: true },
  { label: "Took", numeric: true },
  { label: "Speed", numeric: true },
  { label: "Result" },
];

/** Settings > Speech model > Speech runs: every transcription, which model ran it and how long it took. */
export function SpeechRunsCard({
  db,
  filter,
  page: requestedPage,
  thisMonth,
}: {
  db: AppDatabase;
  filter: SpeechRunFilter;
  page: number;
  thisMonth: string;
}) {
  const totals = speechRunTotals(db, filter);
  const byModel = speechRunsByModel(db, filter);
  const page = listSpeechRuns(db, filter, requestedPage);
  const months = speechRunMonths(db);
  const scope = `${filter.month ? monthLabel(filter.month) : "all time"}${filter.kind ? `, ${SPEECH_RUN_KIND_LABELS[filter.kind]}` : ""}`;

  const modelRows: TableRow[] = byModel.map((m) => ({
    key: m.engine,
    cells: {
      model: (
        <span className="block" title={m.engine}>
          <span className="font-semibold text-ink">{m.model}</span>
          <span className="block text-xs text-muted">{m.engine}</span>
        </span>
      ),
      uses: <span className="text-xs text-muted">{m.kinds.join(", ")}</span>,
      runs: n(m.runs),
      audio: formatDuration(m.audioSeconds),
      work: formatDuration(m.durationMs / 1000),
      speed: <span className="whitespace-nowrap">{speedText(m.speed)}</span>,
      failed: m.failed ? <span className="font-semibold text-danger">{n(m.failed)}</span> : <span className="text-muted">0</span>,
    },
    sort: { model: m.model, runs: m.runs, audio: m.audioSeconds, work: m.durationMs, speed: m.speed, failed: m.failed },
  }));

  return (
    <Card
      id="runs"
      title="Speech runs"
      icon={<History />}
      actions={<span className="text-sm text-muted">{scope}</span>}
    >
      <p className="mb-4 text-sm text-text">
        Every time a speech model turns audio into text: what it was for, which model ran, how much audio it heard and
        how long it took, loading the model included. Only these facts are kept, never the audio or the words.
      </p>

      <form method="get" action={`${BASE}#runs`} className="mb-4 flex flex-wrap items-end gap-3">
        <Field label="Month">
          <select name="runsMonth" defaultValue={filter.month ?? "all"} className={selectClass}>
            {months.map((m) => (
              <option key={m} value={m}>
                {monthLabel(m)}
              </option>
            ))}
            <option value="all">All time</option>
          </select>
        </Field>
        <Field label="Used for">
          <select name="runsKind" defaultValue={filter.kind ?? ""} className={selectClass}>
            <option value="">Everything</option>
            {SPEECH_RUN_KINDS.map((k) => (
              <option key={k} value={k}>
                {SPEECH_RUN_KIND_LABELS[k]}
              </option>
            ))}
          </select>
        </Field>
        <Button title="Show the speech runs for this month and use" type="submit" variant="secondary" icon={<Filter aria-hidden />}>
          Apply
        </Button>
      </form>

      <div className="mb-5 grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-3">
        <MetricCard label="Runs" value={n(totals.runs)} detail={totals.failed ? `${n(totals.failed)} failed` : "None failed"} />
        <MetricCard label="Audio heard" value={formatDuration(totals.audioSeconds)} detail="By runs that finished" />
        <MetricCard label="Time working" value={formatDuration(totals.durationMs / 1000)} detail="All runs" />
        <MetricCard label="Speed" value={speedText(totals.speed)} detail="Audio per second of work" />
      </div>

      <h3 className="mb-2 text-sm font-bold text-ink">By model</h3>
      <SortableTable
        id="sm"
        columns={MODEL_COLUMNS}
        rows={modelRows}
        caption="Speech runs by model"
        wrapClassName="relative mb-5 overflow-x-auto"
        empty={<p className="px-4 py-6 text-sm text-muted">No speech runs in this period.</p>}
      />

      <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-sm font-bold text-ink">Each run, newest first</h3>
        <span className="text-sm text-muted">
          {page.total
            ? `${n((page.page - 1) * SPEECH_RUNS_PAGE_SIZE + 1)}-${n(Math.min(page.page * SPEECH_RUNS_PAGE_SIZE, page.total))} of ${n(page.total)}`
            : "None yet"}
        </span>
      </div>
      <div className={`${tableWrapClass} relative`}>
        <table className={tableClass}>
          <caption className="sr-only">Speech runs, {SPEECH_RUNS_PAGE_SIZE} a page, newest first</caption>
          <thead>
            <tr>
              {RUN_HEADERS.map((h) => (
                <th key={h.label} scope="col" className={`${thClass} px-3 ${h.numeric ? "text-right" : ""}`}>
                  {h.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {page.rows.map((r) => {
              const speed = r.status === "ok" && r.audioSeconds && r.durationMs > 0 ? r.audioSeconds / (r.durationMs / 1000) : null;
              return (
                <tr key={r.id}>
                  <td className={`${tdClass} px-3 whitespace-nowrap`}>{when(r.createdAt)}</td>
                  <td className={`${tdClass} px-3 whitespace-nowrap`}>{r.kindLabel}</td>
                  <td className={`${tdClass} px-3`}>
                    <span className="whitespace-nowrap" title={r.engine}>
                      {r.model}
                    </span>
                  </td>
                  <td className={`${tdClass} px-3 text-right tabular-nums whitespace-nowrap`}>
                    {r.audioSeconds !== null ? formatDuration(r.audioSeconds) : <span className="text-muted">—</span>}
                  </td>
                  <td className={`${tdClass} px-3 text-right tabular-nums whitespace-nowrap`}>{formatDuration(r.durationMs / 1000)}</td>
                  <td className={`${tdClass} px-3 text-right tabular-nums whitespace-nowrap`}>{speedText(speed)}</td>
                  <td className={`${tdClass} px-3`}>
                    {r.status === "ok" ? (
                      "Done"
                    ) : (
                      <span className="font-semibold text-danger" title={r.error ?? undefined}>
                        Failed
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
            {page.rows.length === 0 ? (
              <tr>
                <td colSpan={RUN_HEADERS.length} className="px-4 py-6 text-sm text-muted">
                  No speech runs match. Runs are logged from version 1.25.0 on; earlier ones were not recorded.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      {page.pages > 1 ? (
        <nav aria-label="Pages of speech runs" className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm">
          {page.page > 1 ? (
            <Link title="Show the previous page of speech runs" href={hrefFor(filter, page.page - 1, thisMonth)} scroll={false} className={buttonClass("secondary")}>
              <ChevronLeft aria-hidden />
              Previous
            </Link>
          ) : (
            <span />
          )}
          <span className="text-muted">
            Page {page.page} of {page.pages}
          </span>
          {page.page < page.pages ? (
            <Link title="Show the next page of speech runs" href={hrefFor(filter, page.page + 1, thisMonth)} scroll={false} className={buttonClass("secondary")}>
              Next
              <ChevronRight aria-hidden />
            </Link>
          ) : (
            <span />
          )}
        </nav>
      ) : null}
    </Card>
  );
}
