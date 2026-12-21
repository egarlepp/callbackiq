import { and, count, desc, eq, gte, lt, min, sql, sum, type SQL } from "drizzle-orm";
import type { AppDatabase, DbExecutor } from "../db/client";
import { speechRuns } from "../db/schema";
import { isSpeechRunKind, speechRunKindLabel, type SpeechRunEvent, type SpeechRunKind } from "../speech/run-log";
import { monthKey, monthRange } from "./claude-usage";

/*
 * The speech run log (Settings > Speech model > Speech runs): one row per
 * transcription, written by the run sink in src/lib/app/server.ts. Months are
 * local calendar months, the same as the AI usage log.
 */

export const SPEECH_RUNS_PAGE_SIZE = 10;

/** Writes one run. Called from the run sink, which catches anything thrown. */
export function recordSpeechRun(db: DbExecutor, event: SpeechRunEvent): void {
  db.insert(speechRuns)
    .values({
      createdAt: event.startedAt,
      kind: event.kind,
      engine: event.engine,
      model: event.model,
      status: event.status,
      audioSeconds: event.audioSeconds,
      durationMs: Math.max(0, Math.round(event.durationMs)),
      error: event.error,
    })
    .run();
}

export interface SpeechRunFilter {
  /** "YYYY-MM", a local calendar month; null for all time. */
  month: string | null;
  kind: SpeechRunKind | null;
}

/** Reads the filter from URL parameters. No month means this month; "all" means all time. */
export function parseSpeechRunFilter(params: { runsMonth?: string; runsKind?: string }, now = new Date()): SpeechRunFilter {
  const month =
    params.runsMonth === "all" ? null : params.runsMonth && monthRange(params.runsMonth) ? params.runsMonth : monthKey(now);
  return { month, kind: isSpeechRunKind(params.runsKind) ? params.runsKind : null };
}

function whereFor(filter: SpeechRunFilter): SQL | undefined {
  const parts: SQL[] = [];
  if (filter.month) {
    const r = monthRange(filter.month);
    if (r) parts.push(gte(speechRuns.createdAt, r.start), lt(speechRuns.createdAt, r.end));
  }
  if (filter.kind) parts.push(eq(speechRuns.kind, filter.kind));
  return parts.length ? and(...parts) : undefined;
}

/** Months from the first logged run to this month, newest first. */
export function speechRunMonths(db: AppDatabase, now = new Date()): string[] {
  const first = db.select({ first: min(speechRuns.createdAt) }).from(speechRuns).get()?.first;
  const out: string[] = [];
  const cursor = new Date(now.getFullYear(), now.getMonth(), 1);
  const stop = first ? new Date(first.getFullYear(), first.getMonth(), 1) : new Date(cursor);
  while (cursor >= stop && out.length < 240) {
    out.push(monthKey(cursor));
    cursor.setMonth(cursor.getMonth() - 1);
  }
  return out;
}

export interface SpeechRunTotals {
  runs: number;
  failed: number;
  /** Seconds of audio heard by runs that finished. */
  audioSeconds: number;
  /** Time the models worked, failed runs included. */
  durationMs: number;
  /** Seconds of audio per second of work over finished runs; above 1 is faster than real time. Null without data. */
  speed: number | null;
}

const totalsSelect = {
  runs: count(),
  failed: sql<number>`coalesce(sum(case when ${speechRuns.status} <> 'ok' then 1 else 0 end), 0)`,
  audioSeconds: sum(speechRuns.audioSeconds),
  durationMs: sum(speechRuns.durationMs),
  okAudio: sql<number>`coalesce(sum(case when ${speechRuns.status} = 'ok' and ${speechRuns.audioSeconds} is not null then ${speechRuns.audioSeconds} else 0 end), 0)`,
  okMs: sql<number>`coalesce(sum(case when ${speechRuns.status} = 'ok' and ${speechRuns.audioSeconds} is not null then ${speechRuns.durationMs} else 0 end), 0)`,
};

type TotalsRow = { runs: number; failed: number | string | null; audioSeconds: string | number | null; durationMs: string | number | null; okAudio: number | string | null; okMs: number | string | null };

function toTotals(row: TotalsRow | undefined): SpeechRunTotals {
  const num = (v: string | number | null | undefined) => Number(v ?? 0) || 0;
  const okAudio = num(row?.okAudio);
  const okMs = num(row?.okMs);
  return {
    runs: row?.runs ?? 0,
    failed: num(row?.failed),
    audioSeconds: num(row?.audioSeconds),
    durationMs: num(row?.durationMs),
    speed: okAudio > 0 && okMs > 0 ? okAudio / (okMs / 1000) : null,
  };
}

export function speechRunTotals(db: AppDatabase, filter: SpeechRunFilter): SpeechRunTotals {
  return toTotals(db.select(totalsSelect).from(speechRuns).where(whereFor(filter)).get());
}

export interface SpeechModelTotals extends SpeechRunTotals {
  model: string;
  engine: string;
  /** What this model was used for in the period, in log order of first use. */
  kinds: string[];
}

/** Totals per model (engine), busiest first. */
export function speechRunsByModel(db: AppDatabase, filter: SpeechRunFilter): SpeechModelTotals[] {
  const rows = db
    .select({
      engine: speechRuns.engine,
      model: sql<string>`max(${speechRuns.model})`,
      kinds: sql<string>`group_concat(distinct ${speechRuns.kind})`,
      ...totalsSelect,
    })
    .from(speechRuns)
    .where(whereFor(filter))
    .groupBy(speechRuns.engine)
    .orderBy(desc(count()))
    .all();
  return rows.map((r) => ({
    ...toTotals(r),
    engine: r.engine,
    model: r.model,
    kinds: (r.kinds ?? "").split(",").filter(Boolean).map(speechRunKindLabel),
  }));
}

export interface SpeechRunRow {
  id: string;
  createdAt: Date;
  kind: string;
  kindLabel: string;
  engine: string;
  model: string;
  status: string;
  audioSeconds: number | null;
  durationMs: number;
  error: string | null;
}

/** One page of runs, newest first. Pages count from 1; a page past the end is clamped. */
export function listSpeechRuns(
  db: AppDatabase,
  filter: SpeechRunFilter,
  page: number,
  size: number = SPEECH_RUNS_PAGE_SIZE,
): { rows: SpeechRunRow[]; total: number; page: number; pages: number; size: number } {
  const where = whereFor(filter);
  const total = db.select({ n: count() }).from(speechRuns).where(where).get()?.n ?? 0;
  const pages = Math.max(1, Math.ceil(total / size));
  const current = Math.min(Math.max(1, Math.floor(page) || 1), pages);
  const rows = db
    .select()
    .from(speechRuns)
    .where(where)
    .orderBy(desc(speechRuns.createdAt), desc(speechRuns.id))
    .limit(size)
    .offset((current - 1) * size)
    .all();
  return {
    rows: rows.map((r) => ({ ...r, kindLabel: speechRunKindLabel(r.kind) })),
    total,
    page: current,
    pages,
    size,
  };
}

/** The newest run of one kind (for example the last speech self-test), or null if there is none. */
export function latestSpeechRun(db: AppDatabase, kind: SpeechRunKind): { createdAt: Date; status: string; model: string } | null {
  const row = db
    .select({ createdAt: speechRuns.createdAt, status: speechRuns.status, model: speechRuns.model })
    .from(speechRuns)
    .where(eq(speechRuns.kind, kind))
    .orderBy(desc(speechRuns.createdAt), desc(speechRuns.id))
    .limit(1)
    .get();
  return row ?? null;
}
