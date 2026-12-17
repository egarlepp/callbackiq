import { ArrowDown, ArrowUp, ArrowUpDown, BellRing, ChevronLeft, ChevronRight, Download, Filter, Gauge, Layers, ListChecks, Receipt, Save, Sigma } from "lucide-react";
import Link from "next/link";
import { saveUsageLimitAction } from "./usage/actions";
import { FoldCard } from "@/components/fold-card";
import { SortableTable, type TableColumn, type TableRow } from "@/components/sortable-table";
import { SubmitButton } from "@/components/submit-button";
import { Banner, Button, buttonClass, Field, inputClass, MetricCard, selectClass, tableClass, tableWrapClass, tdClass, thClass } from "@/components/ui";
import { AI_FEATURE_IDS, featureLabel } from "@/lib/ai/features";
import { PRICE_TABLE_VERSION } from "@/lib/ai/pricing";
import {
  DEFAULT_USAGE_SORT,
  listUsage,
  monthKey,
  monthLabel,
  parseUsageFilter,
  parseUsageSort,
  USAGE_PAGE_SIZE,
  usageByFeature,
  usageMonths,
  usageTotals,
  type UsageFilter,
  type UsageRow,
  type UsageSort,
  type UsageSortKey,
} from "@/lib/services/claude-usage";
import type { AppDatabase } from "@/lib/db/client";
import { getMonthlyUsageLimit } from "@/lib/services/settings";
/** The Usage tab of Settings, AI models. */
const BASE = "/settings";

/** The query this tab reads. */
export interface UsageSearch {
  month?: string;
  feature?: string;
  uSort?: string;
  uDir?: string;
  page?: string;
  saved?: string;
  error?: string;
}

const pill = "rounded-full bg-[#1F3A55] px-3 py-1 text-[13px] font-bold text-[#C9D6E3]";

const STATUS_LABELS: Record<string, string> = {
  ok: "Done",
  REFUSED: "Declined",
  TRUNCATED: "Cut off",
  INVALID_OUTPUT: "Unexpected reply",
  RATE_LIMITED: "Rate limited",
  API_ERROR: "API error",
  NETWORK: "No connection",
  NO_API_KEY: "Key rejected",
};

const n = (v: number) => v.toLocaleString("en-US");
/** Totals in dollars and cents; a nonzero amount under a cent shows as such. */
const usd = (v: number) => (v > 0 && v < 0.01 ? "< $0.01" : `$${v.toFixed(2)}`);
/** One run's cost, precise enough to tell small runs apart. */
const runUsd = (v: number | null) => (v === null ? "No price" : v === 0 ? "$0" : v < 0.0001 ? "< $0.0001" : `$${v.toFixed(4)}`);
const seconds = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);
const when = (d: Date) => d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** Columns of the run list, which sorts on the server so paging follows the sort. */
const RUN_COLUMNS: { key: UsageSortKey; label: string; numeric?: boolean }[] = [
  { key: "date", label: "When" },
  { key: "feature", label: "Feature" },
  { key: "job", label: "Job" },
  { key: "model", label: "Model" },
  { key: "status", label: "Result" },
  { key: "cost", label: "Est. cost", numeric: true },
  { key: "input", label: "Input", numeric: true },
  { key: "cache", label: "Cached", numeric: true },
  { key: "output", label: "Output", numeric: true },
  { key: "searches", label: "Searches", numeric: true },
  { key: "duration", label: "Time", numeric: true },
];
const TEXT_SORTS = new Set<UsageSortKey>(["feature", "job", "model", "status"]);

function hrefFor(filter: UsageFilter, sort: UsageSort, page: number, monthDefault: string): string {
  const p = new URLSearchParams({ tab: "usage" });
  if (filter.month !== monthDefault) p.set("month", filter.month ?? "all");
  if (filter.feature) p.set("feature", filter.feature);
  if (sort.key !== DEFAULT_USAGE_SORT.key || sort.dir !== DEFAULT_USAGE_SORT.dir) {
    p.set("uSort", sort.key);
    p.set("uDir", sort.dir);
  }
  if (page > 1) p.set("page", String(page));
  const qs = p.toString();
  return `${BASE}?${qs}#runs`;
}

/** A header click: a new column starts high-to-low for numbers and dates, A-to-Z for text; the same column flips. */
function nextSort(current: UsageSort, key: UsageSortKey): UsageSort {
  if (current.key === key) return { key, dir: current.dir === "asc" ? "desc" : "asc" };
  return { key, dir: TEXT_SORTS.has(key) ? "asc" : "desc" };
}

function runCells(r: UsageRow) {
  const input = r.inputTokens + r.cacheReadTokens + r.cacheWriteTokens;
  return {
    date: <span className="whitespace-nowrap">{when(r.createdAt)}</span>,
    feature: <span className="whitespace-nowrap">{r.featureLabel}</span>,
    job: r.roleId ? (
      <Link
        href={`/jobs/${encodeURIComponent(r.roleId)}`}
        title={[r.companyName, r.jobTitle].filter(Boolean).join(" · ")}
        className="block max-w-56 truncate font-semibold text-accent-text hover:underline"
      >
        {[r.companyName, r.jobTitle].filter(Boolean).join(" · ")}
      </Link>
    ) : (
      <span className="text-muted">None</span>
    ),
    model: <span className="whitespace-nowrap">{r.modelLabel}</span>,
    status: r.status === "ok" ? <span className="whitespace-nowrap">{STATUS_LABELS.ok}</span> : <span className="font-semibold whitespace-nowrap text-danger">{STATUS_LABELS[r.status] ?? r.status}</span>,
    input: n(input),
    cache: n(r.cacheReadTokens),
    output: n(r.outputTokens),
    searches: r.webSearches ? n(r.webSearches) : <span className="text-muted">0</span>,
    duration: seconds(r.durationMs),
    cost: <span className="font-semibold whitespace-nowrap">{runUsd(r.costUsd)}</span>,
  } satisfies Record<UsageSortKey, unknown>;
}

/** This month's estimated cost, for the tab's badge. */
export function monthUsageBadge(db: AppDatabase, now = new Date()): string {
  const key = monthKey(now);
  return `${usd(usageTotals(db, { month: key, feature: null }).costUsd)} in ${monthLabel(key).split(" ")[0]}`;
}

/** Totals, filters, the by-feature table, the paged run list and the monthly warning. */
export function UsageTab({ sp, db }: { sp: UsageSearch; db: AppDatabase }) {
  const now = new Date();
  const thisMonth = monthKey(now);

  const filter = parseUsageFilter(sp, now);
  const sort = parseUsageSort(sp.uSort, sp.uDir);
  const months = usageMonths(db, now);
  const monthTotals = usageTotals(db, { month: thisMonth, feature: null });
  const allTotals = usageTotals(db, { month: null, feature: null });
  const selected = usageTotals(db, filter);
  const byFeature = usageByFeature(db, filter);
  const page = listUsage(db, filter, sort, Number(sp.page ?? "1"));
  const limit = getMonthlyUsageLimit(db);
  const scope = [filter.month ? monthLabel(filter.month) : "All time", filter.feature ? featureLabel(filter.feature) : null].filter(Boolean).join(", ");
  const avg = selected.runs ? selected.costUsd / Math.max(1, selected.runs - selected.unpriced) : 0;

  const featureColumns: TableColumn[] = [
    { key: "feature", label: "Feature" },
    { key: "runs", label: "Runs", thClassName: "text-right", tdClassName: "text-right" },
    { key: "failed", label: "Failed", thClassName: "text-right", tdClassName: "text-right" },
    { key: "input", label: "Input tokens", thClassName: "text-right", tdClassName: "text-right" },
    { key: "output", label: "Output tokens", thClassName: "text-right", tdClassName: "text-right" },
    { key: "searches", label: "Searches", thClassName: "text-right", tdClassName: "text-right" },
    { key: "avg", label: "Avg per run", thClassName: "text-right", tdClassName: "text-right" },
    { key: "cost", label: "Est. cost", thClassName: "text-right", tdClassName: "text-right" },
    { key: "share", label: "Share", thClassName: "text-right", tdClassName: "text-right" },
  ];
  const monthCost = byFeature.reduce((s, f) => s + f.costUsd, 0);
  const featureRows: TableRow[] = byFeature.map((f) => {
    const priced = Math.max(1, f.runs - f.unpriced);
    const share = monthCost > 0 ? f.costUsd / monthCost : 0;
    const input = f.inputTokens + f.cacheReadTokens + f.cacheWriteTokens;
    return {
      key: f.feature,
      cells: {
        feature: (
          <Link href={hrefFor({ ...filter, feature: f.feature }, sort, 1, thisMonth)} className="font-semibold text-accent-text hover:underline">
            {f.label}
          </Link>
        ),
        runs: n(f.runs),
        failed: f.failed ? n(f.failed) : "0",
        input: n(input),
        output: n(f.outputTokens),
        searches: n(f.webSearches),
        avg: runUsd(f.costUsd / priced),
        cost: <span className="font-semibold">{usd(f.costUsd)}</span>,
        share: `${Math.round(share * 100)}%`,
      },
      sort: { feature: f.label, runs: f.runs, failed: f.failed, input, output: f.outputTokens, searches: f.webSearches, avg: f.costUsd / priced, cost: f.costUsd, share },
    };
  });

  const overLimit = limit !== null && monthTotals.costUsd >= limit;
  const nearLimit = limit !== null && !overLimit && monthTotals.costUsd >= limit * 0.8;

  return (
    <>
      {sp.saved ? <Banner tone="ok">Monthly warning saved.</Banner> : null}
      {sp.error ? <Banner tone="error">{sp.error}</Banner> : null}
      {overLimit ? (
        <Banner tone="warn">
          Estimated use this month is {usd(monthTotals.costUsd)}, at or over your warning level of {usd(limit)}. The app keeps working; this is
          only a heads-up.
        </Banner>
      ) : nearLimit ? (
        <Banner tone="info">
          Estimated use this month is {usd(monthTotals.costUsd)}, over 80% of your warning level of {usd(limit)}.
        </Banner>
      ) : null}
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <FoldCard
          tone="navy"
          storageKey="settings-ai:usage"
          title="AI usage"
          icon={<Gauge />}
          summary={`${usd(monthTotals.costUsd)} in ${monthLabel(thisMonth)}`}
          actions={<span className={pill}>{scope}</span>}
          className="min-w-0"
        >
          <div className="flex flex-col gap-4">
            <p className="text-sm">
              Every time the app asks Claude, or another AI service you added, for something it logs the model, the tokens used and an
              estimated cost. Models on this computer cost $0; online services other than Claude have no price table, so their cost shows as
              unknown. Nothing you wrote is stored here, only counts.
            </p>
          <div className="flex flex-wrap items-end gap-3">
            <form method="get" action={BASE} className="flex flex-wrap items-end gap-3">
              <input type="hidden" name="tab" value="usage" />
              <Field label="Month">
                <select name="month" defaultValue={filter.month ?? "all"} className={selectClass}>
                  {months.map((m) => (
                    <option key={m} value={m}>
                      {monthLabel(m)}
                    </option>
                  ))}
                  <option value="all">All time</option>
                </select>
              </Field>
              <Field label="Feature">
                <select name="feature" defaultValue={filter.feature ?? ""} className={selectClass}>
                  <option value="">All features</option>
                  {[...AI_FEATURE_IDS].sort((a, b) => featureLabel(a).localeCompare(featureLabel(b))).map((f) => (
                    <option key={f} value={f}>
                      {featureLabel(f)}
                    </option>
                  ))}
                </select>
              </Field>
              {sort.key !== DEFAULT_USAGE_SORT.key || sort.dir !== DEFAULT_USAGE_SORT.dir ? (
                <>
                  <input type="hidden" name="uSort" value={sort.key} />
                  <input type="hidden" name="uDir" value={sort.dir} />
                </>
              ) : null}
              <Button title="Apply the filters" type="submit" variant="secondary" icon={<Filter aria-hidden />}>
                Apply
              </Button>
            </form>
            <form method="post" action="/api/export/usage">
              <input type="hidden" name="month" value={filter.month ?? "all"} />
              <input type="hidden" name="feature" value={filter.feature ?? ""} />
              <input type="hidden" name="sort" value={sort.key} />
              <input type="hidden" name="dir" value={sort.dir} />
              <Button title="Download the runs shown as a CSV file" type="submit" variant="secondary" icon={<Download aria-hidden />}>
                Export CSV ({n(page.total)} {page.total === 1 ? "run" : "runs"})
              </Button>
            </form>
          </div>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-3">
          <MetricCard
            label="This month"
            icon={<Receipt />}
            value={usd(monthTotals.costUsd)}
            detail={`${n(monthTotals.runs)} ${monthTotals.runs === 1 ? "run" : "runs"} in ${monthLabel(thisMonth)}${limit !== null ? ` · warning at ${usd(limit)}` : ""}`}
          />
          <MetricCard label="All time" icon={<Sigma />} value={usd(allTotals.costUsd)} detail={`${n(allTotals.runs)} ${allTotals.runs === 1 ? "run" : "runs"}`} />
          <MetricCard label="Per run" icon={<Gauge />} value={runUsd(avg)} detail={`Average for ${scope}`} />
          <MetricCard
            label="Tokens"
            icon={<Layers />}
            value={n(selected.inputTokens + selected.cacheReadTokens + selected.cacheWriteTokens + selected.outputTokens)}
            detail={`${scope}: ${n(selected.cacheReadTokens)} read from cache${selected.webSearches ? `, ${n(selected.webSearches)} searches` : ""}`}
          />
        </div>

        <p className="text-xs text-muted">
          Costs are estimates at Anthropic&apos;s list prices for the Claude API (price table of {PRICE_TABLE_VERSION}), worked out when each run
          happened. Monthly plan credits, discounts or taxes change what you are actually billed: the Claude Console has the real figures.
          {selected.unpriced ? ` ${n(selected.unpriced)} ${selected.unpriced === 1 ? "run used a model" : "runs used models"} with no price in the table and ${selected.unpriced === 1 ? "is" : "are"} left out of the totals.` : ""}
        </p>
          </div>
        </FoldCard>
        <FoldCard
          tone="navy"
          id="limit"
          storageKey="settings-ai:limit"
          title="Monthly warning"
          icon={<BellRing />}
          summary={limit !== null ? `At ${usd(limit)}` : "Off"}
        >
          <form action={saveUsageLimitAction} className="max-w-md space-y-4">
            <Field label="Warn me when the month's estimate reaches (USD)" hint={limit !== null ? `now ${usd(limit)}` : "off"}>
              <input name="limit" type="number" min={0} max={100000} step={0.01} inputMode="decimal" defaultValue={limit ?? ""} placeholder="25" className={inputClass} />
            </Field>
            <p className="text-xs text-muted">
              A banner shows on this page at 80% and again once the month&apos;s estimate reaches it. Nothing is blocked. For a hard cap, set a
              spend limit in the Claude Console.
            </p>
            <div className="flex flex-wrap gap-3">
              <SubmitButton title="Save your monthly warning amount" icon={<Save />} pending="Saving…">
                Save
              </SubmitButton>
              {limit !== null ? (
                <button title="Turn off the monthly warning" type="submit" name="clear" value="1" formNoValidate className={buttonClass("secondary")}>
                  Turn off
                </button>
              ) : null}
            </div>
          </form>
        </FoldCard>
      </div>

        <FoldCard
          tone="navy"
          storageKey="settings-ai:by-feature"
          title={`By feature, ${filter.month ? monthLabel(filter.month) : "all time"}`}
          icon={<ListChecks />}
          summary={`${byFeature.length} ${byFeature.length === 1 ? "feature" : "features"}`}
          padded={false}
        >
          <SortableTable
            id="f"
            columns={featureColumns}
            rows={featureRows}
            caption="Claude use by feature"
            wrapClassName="relative overflow-x-auto"
            empty={<p className="px-4 py-6 text-sm text-muted">No Claude runs in this period.</p>}
          />
        </FoldCard>

        <FoldCard
          tone="navy"
          id="runs"
          storageKey="settings-ai:runs"
          title={`Runs, ${scope}`}
          icon={<Receipt />}
          padded={false}
          actions={
            <span className={pill}>
              {page.total ? `${n((page.page - 1) * USAGE_PAGE_SIZE + 1)}-${n(Math.min(page.page * USAGE_PAGE_SIZE, page.total))} of ${n(page.total)}` : "None yet"}
            </span>
          }
        >
          <div className={`${tableWrapClass} rounded-none border-0`}>
            <table className={tableClass}>
              <caption className="sr-only">Claude runs, {USAGE_PAGE_SIZE} a page</caption>
              <thead>
                <tr>
                  {RUN_COLUMNS.map((c) => {
                    const active = sort.key === c.key;
                    return (
                      <th
                        key={c.key}
                        scope="col"
                        className={`${thClass} px-3 ${c.numeric ? "text-right" : ""}`}
                        aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}
                      >
                        <Link href={hrefFor(filter, nextSort(sort, c.key), 1, thisMonth)} scroll={false} className="inline-flex items-center gap-1 hover:underline" title="Sort by this column">
                          {c.label}
                          {active ? (
                            sort.dir === "asc" ? <ArrowUp className="size-3" aria-hidden /> : <ArrowDown className="size-3" aria-hidden />
                          ) : (
                            <ArrowUpDown className="size-3 opacity-50" aria-hidden />
                          )}
                        </Link>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {page.rows.map((r) => {
                  const cells = runCells(r);
                  return (
                    <tr key={r.id}>
                      {RUN_COLUMNS.map((c) => (
                        <td key={c.key} className={`${tdClass} px-3 ${c.numeric ? "text-right tabular-nums" : ""}`}>
                          {cells[c.key]}
                        </td>
                      ))}
                    </tr>
                  );
                })}
                {page.rows.length === 0 ? (
                  <tr>
                    <td colSpan={RUN_COLUMNS.length} className="px-4 py-6 text-sm text-muted">
                      No Claude runs match. Runs are logged from version 0.38.0 on; earlier ones were not recorded.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
          {page.pageCount > 1 ? (
            <nav aria-label="Pages of runs" className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-3 text-sm">
              {page.page > 1 ? (
                <Link title="Show the previous page of runs" href={hrefFor(filter, sort, page.page - 1, thisMonth)} scroll={false} className={buttonClass("secondary")}>
                  <ChevronLeft aria-hidden />
                  Previous
                </Link>
              ) : (
                <span />
              )}
              <span className="text-muted">
                Page {page.page} of {page.pageCount}
              </span>
              {page.page < page.pageCount ? (
                <Link title="Show the next page of runs" href={hrefFor(filter, sort, page.page + 1, thisMonth)} scroll={false} className={buttonClass("secondary")}>
                  Next
                  <ChevronRight aria-hidden />
                </Link>
              ) : (
                <span />
              )}
            </nav>
          ) : null}
        </FoldCard>

    </>
  );
}
