import { and, asc, count, desc, eq, gte, lt, min, sql, sum, type SQL } from "drizzle-orm";
import type { UsageEvent } from "../ai/client";
import { AI_FEATURES, featureLabel, isAiFeature } from "../ai/features";
import { modelLabel } from "../ai/pricing";
import type { AppDatabase, DbExecutor } from "../db/client";
import { claudeUsage, companies, roles } from "../db/schema";
import { csvCell } from "./qa-export";

/*
 * The Claude usage log: one row per Claude run, written by the client's usage
 * sink (src/lib/app/server.ts claudeClient). Holds token counts and an
 * estimated cost only, never prompt or response text.
 *
 * Months are the computer's local calendar months, filtered with plain time
 * ranges (no SQLite date functions) so the query stays portable.
 */

export const USAGE_PAGE_SIZE = 10;

/** Writes one run. Called from the usage sink, so it must not throw on bad input. */
export function recordClaudeUsage(db: DbExecutor, event: UsageEvent, roleId: string | null = null): void {
  const t = event.tokens;
  db.insert(claudeUsage)
    .values({
      createdAt: event.startedAt,
      feature: event.feature,
      model: event.model,
      servedModel: event.servedModel,
      status: event.status,
      requests: event.requests,
      inputTokens: t.inputTokens,
      outputTokens: t.outputTokens,
      cacheReadTokens: t.cacheReadTokens,
      cacheWriteTokens: t.cacheWrite5mTokens + t.cacheWrite1hTokens,
      webSearches: t.webSearches,
      costUsd: event.costUsd,
      priceVersion: event.priceVersion,
      durationMs: Math.max(0, Math.round(event.durationMs)),
      roleId,
    })
    .run();
}

// ── Filters ─────────────────────────────────────────────────────────────────

export interface UsageFilter {
  /** "YYYY-MM", a local calendar month; null for all time. */
  month: string | null;
  /** A feature id; null for every feature. */
  feature: string | null;
}

const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

/** "YYYY-MM" for a date, in local time. */
export function monthKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** Local start of the month and of the next month, or null for a malformed key. */
export function monthRange(key: string): { start: Date; end: Date } | null {
  const m = MONTH_RE.exec(key);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]) - 1;
  return { start: new Date(y, mo, 1), end: new Date(y, mo + 1, 1) };
}

export function monthLabel(key: string): string {
  const r = monthRange(key);
  return r ? r.start.toLocaleDateString("en-US", { month: "long", year: "numeric" }) : key;
}

/** Reads the filter from URL parameters, dropping anything malformed. "all" means all time. */
export function parseUsageFilter(params: { month?: string; feature?: string }, now = new Date()): UsageFilter {
  const month = params.month === "all" ? null : params.month && monthRange(params.month) ? params.month : monthKey(now);
  const feature = params.feature && isAiFeature(params.feature) ? params.feature : null;
  return { month, feature };
}

function whereFor(filter: UsageFilter): SQL | undefined {
  const parts: SQL[] = [];
  if (filter.month) {
    const r = monthRange(filter.month);
    if (r) parts.push(gte(claudeUsage.createdAt, r.start), lt(claudeUsage.createdAt, r.end));
  }
  if (filter.feature) parts.push(eq(claudeUsage.feature, filter.feature));
  return parts.length ? and(...parts) : undefined;
}

/** Months from the first logged run to this month, newest first. */
export function usageMonths(db: AppDatabase, now = new Date()): string[] {
  const first = db.select({ first: min(claudeUsage.createdAt) }).from(claudeUsage).get()?.first;
  const out: string[] = [];
  const cursor = new Date(now.getFullYear(), now.getMonth(), 1);
  const stop = first ? new Date(first.getFullYear(), first.getMonth(), 1) : new Date(cursor);
  while (cursor >= stop && out.length < 240) {
    out.push(monthKey(cursor));
    cursor.setMonth(cursor.getMonth() - 1);
  }
  return out;
}

// ── Totals ──────────────────────────────────────────────────────────────────

export interface UsageTotals {
  runs: number;
  failed: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  webSearches: number;
  costUsd: number;
  /** Runs whose model had no price, left out of costUsd. */
  unpriced: number;
}

const totalsSelect = {
  runs: count(),
  failed: sql<number>`coalesce(sum(case when ${claudeUsage.status} <> 'ok' then 1 else 0 end), 0)`,
  inputTokens: sum(claudeUsage.inputTokens),
  outputTokens: sum(claudeUsage.outputTokens),
  cacheReadTokens: sum(claudeUsage.cacheReadTokens),
  cacheWriteTokens: sum(claudeUsage.cacheWriteTokens),
  webSearches: sum(claudeUsage.webSearches),
  costUsd: sum(claudeUsage.costUsd),
  unpriced: sql<number>`coalesce(sum(case when ${claudeUsage.costUsd} is null then 1 else 0 end), 0)`,
};

type RawTotals = { [K in keyof typeof totalsSelect]: string | number | null };

function toTotals(raw: RawTotals | undefined): UsageTotals {
  const n = (v: string | number | null | undefined) => Number(v ?? 0) || 0;
  return {
    runs: n(raw?.runs),
    failed: n(raw?.failed),
    inputTokens: n(raw?.inputTokens),
    outputTokens: n(raw?.outputTokens),
    cacheReadTokens: n(raw?.cacheReadTokens),
    cacheWriteTokens: n(raw?.cacheWriteTokens),
    webSearches: n(raw?.webSearches),
    costUsd: n(raw?.costUsd),
    unpriced: n(raw?.unpriced),
  };
}

export function usageTotals(db: AppDatabase, filter: UsageFilter): UsageTotals {
  return toTotals(db.select(totalsSelect).from(claudeUsage).where(whereFor(filter)).get());
}

export interface FeatureTotals extends UsageTotals {
  feature: string;
  label: string;
}

/** Totals per feature for the filter's month (the feature filter is ignored, so every feature shows), most expensive first. */
export function usageByFeature(db: AppDatabase, filter: UsageFilter): FeatureTotals[] {
  const rows = db
    .select({ feature: claudeUsage.feature, ...totalsSelect })
    .from(claudeUsage)
    .where(whereFor({ month: filter.month, feature: null }))
    .groupBy(claudeUsage.feature)
    .all();
  return rows
    .map((r) => ({ feature: r.feature, label: featureLabel(r.feature), ...toTotals(r) }))
    .sort((a, b) => b.costUsd - a.costUsd || b.runs - a.runs || a.label.localeCompare(b.label));
}

// ── The run list ────────────────────────────────────────────────────────────

export const USAGE_SORTS = ["date", "feature", "model", "job", "status", "input", "output", "cache", "searches", "cost", "duration"] as const;
export type UsageSortKey = (typeof USAGE_SORTS)[number];
export interface UsageSort {
  key: UsageSortKey;
  dir: "asc" | "desc";
}
/** Newest first unless the user picks another column. */
export const DEFAULT_USAGE_SORT: UsageSort = { key: "date", dir: "desc" };

export function parseUsageSort(key: string | undefined, dir: string | undefined): UsageSort {
  const k = USAGE_SORTS.find((s) => s === key);
  if (!k) return DEFAULT_USAGE_SORT;
  return { key: k, dir: dir === "asc" ? "asc" : "desc" };
}

const featureOrder = sql`case ${claudeUsage.feature} ${sql.join(
  Object.entries(AI_FEATURES).map(([id, label]) => sql`when ${id} then ${label}`),
  sql` `,
)} else ${claudeUsage.feature} end`;

const SORT_COLUMNS: Record<UsageSortKey, SQL | typeof claudeUsage.createdAt> = {
  date: sql`${claudeUsage.createdAt}`,
  feature: featureOrder,
  model: sql`coalesce(${claudeUsage.servedModel}, ${claudeUsage.model})`,
  job: sql`lower(coalesce(${companies.name}, '') || ' ' || coalesce(${roles.title}, ''))`,
  status: sql`${claudeUsage.status}`,
  input: sql`(${claudeUsage.inputTokens} + ${claudeUsage.cacheReadTokens} + ${claudeUsage.cacheWriteTokens})`,
  output: sql`${claudeUsage.outputTokens}`,
  cache: sql`${claudeUsage.cacheReadTokens}`,
  searches: sql`${claudeUsage.webSearches}`,
  cost: sql`coalesce(${claudeUsage.costUsd}, -1)`,
  duration: sql`${claudeUsage.durationMs}`,
};

export interface UsageRow {
  id: string;
  createdAt: Date;
  feature: string;
  featureLabel: string;
  model: string;
  /** The model that answered, as a display name. */
  modelLabel: string;
  status: string;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  webSearches: number;
  costUsd: number | null;
  priceVersion: string;
  durationMs: number;
  roleId: string | null;
  jobTitle: string | null;
  companyName: string | null;
}

function selectRows(db: AppDatabase, filter: UsageFilter, sort: UsageSort) {
  const col = SORT_COLUMNS[sort.key];
  const order = sort.dir === "asc" ? asc(col) : desc(col);
  return db
    .select({ u: claudeUsage, jobTitle: roles.title, companyName: companies.name })
    .from(claudeUsage)
    .leftJoin(roles, eq(roles.id, claudeUsage.roleId))
    .leftJoin(companies, eq(companies.id, roles.companyId))
    .where(whereFor(filter))
    .orderBy(order, desc(claudeUsage.createdAt), asc(claudeUsage.id));
}

function toRow(r: { u: typeof claudeUsage.$inferSelect; jobTitle: string | null; companyName: string | null }): UsageRow {
  const u = r.u;
  return {
    id: u.id,
    createdAt: u.createdAt,
    feature: u.feature,
    featureLabel: featureLabel(u.feature),
    model: u.servedModel ?? u.model,
    modelLabel: modelLabel(u.servedModel ?? u.model),
    status: u.status,
    requests: u.requests,
    inputTokens: u.inputTokens,
    outputTokens: u.outputTokens,
    cacheReadTokens: u.cacheReadTokens,
    cacheWriteTokens: u.cacheWriteTokens,
    webSearches: u.webSearches,
    costUsd: u.costUsd,
    priceVersion: u.priceVersion,
    durationMs: u.durationMs,
    roleId: u.roleId,
    jobTitle: r.jobTitle,
    companyName: r.companyName,
  };
}

export interface UsagePage {
  rows: UsageRow[];
  page: number;
  pageCount: number;
  /** Rows per page. */
  size: number;
  total: number;
}

/** One page of runs (10 a page unless told otherwise), sorted across every matching run before paging. Out-of-range pages clamp. */
export function listUsage(db: AppDatabase, filter: UsageFilter, sort: UsageSort, page: number, size: number = USAGE_PAGE_SIZE): UsagePage {
  const total = db.select({ n: count() }).from(claudeUsage).where(whereFor(filter)).get()?.n ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / size));
  const p = Math.min(Math.max(1, Number.isFinite(page) ? Math.floor(page) : 1), pageCount);
  const rows = selectRows(db, filter, sort)
    .limit(size)
    .offset((p - 1) * size)
    .all()
    .map(toRow);
  return { rows, page: p, pageCount, total, size };
}

// ── Export ──────────────────────────────────────────────────────────────────

const CSV_HEADER = [
  "Date (UTC)",
  "Feature",
  "Feature id",
  "Model asked for",
  "Model that answered",
  "Status",
  "API requests",
  "Input tokens",
  "Cache read tokens",
  "Cache write tokens",
  "Output tokens",
  "Web searches",
  "Estimated cost (USD)",
  "Price table",
  "Duration (ms)",
  "Company",
  "Job",
];

/** Every run matching the filter, in the chosen order, as CSV (Excel-friendly: BOM and CRLF, formulas defused). */
export function usageCsv(db: AppDatabase, filter: UsageFilter, sort: UsageSort): string {
  const rows = selectRows(db, filter, sort).all();
  const lines = rows.map(({ u, jobTitle, companyName }) => [
    u.createdAt.toISOString(),
    featureLabel(u.feature),
    u.feature,
    u.model,
    u.servedModel ?? "",
    u.status,
    String(u.requests),
    String(u.inputTokens),
    String(u.cacheReadTokens),
    String(u.cacheWriteTokens),
    String(u.outputTokens),
    String(u.webSearches),
    u.costUsd === null ? "" : u.costUsd.toFixed(6),
    u.priceVersion,
    String(u.durationMs),
    companyName ?? "",
    jobTitle ?? "",
  ]);
  return "\uFEFF" + [CSV_HEADER, ...lines].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
