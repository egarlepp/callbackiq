"use client";

import { ChevronDown, Gift, Scale, Trophy, Wallet } from "lucide-react";
import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { CompanyBadge } from "@/components/company-badge";
import { FoldCard } from "@/components/fold-card";
import { OfferBar, OfferLegend } from "@/components/offer-worth";
import { ScoreRing } from "@/components/score-ring";
import { Banner, ButtonLink, Chip } from "@/components/ui";
import { daysBetween, formatDate } from "@/lib/jobs/calendar";
import type { CompanyLook } from "@/lib/jobs/company-look";
import { bestOn, CRITERIA, daysLeftLabel, fitScore, formatMoney, SOON_DAYS, worth, type CriterionKey, type OfferTerms, type Ratings, type Weights } from "@/lib/jobs/offer";
import { offerHref } from "@/lib/links";
import { saveRatingsAction, saveWeightsAction } from "./actions";

export interface CompareColumn {
  key: string;
  /** Null for the user's job today. */
  roleId: string | null;
  company: string;
  role: string;
  look: CompanyLook;
  terms: OfferTerms;
  ratings: Ratings;
  answerBy: string | null;
}

/** Offers shown side by side before the page asks which; your job today comes on top. */
const MAX_SHOWN = 3;
const SHOWN_KEY = "callbackiq-offers-shown";
const FOLD_KEY = "callbackiq-fold:offers-";
/** Wait for a slider to settle before saving it. */
const SAVE_DELAY_MS = 400;

const lower = (s: string) => `${s.charAt(0).toLowerCase()}${s.slice(1)}`;
const todayCell = (c: CompareColumn) => (c.roleId === null ? "bg-surface-2" : "");

function stored(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}
function store(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Storage can be off (private window); the page still works.
  }
}

/** A row that opens the rows under it. Closed, it says in a few words what each offer has there. */
function Section({ name, id, columns, closed, children }: { name: string; id: string; columns: readonly CompareColumn[]; closed: (c: CompareColumn) => string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (stored(FOLD_KEY + id) === "1") setOpen(true);
  }, [id]);
  return (
    <>
      <tr className="border-t border-line bg-chip">
        <th scope="row" className="p-0 text-left">
          <button
            type="button"
            title={open ? `Close ${lower(name)}` : `Open ${lower(name)}`}
            aria-expanded={open}
            onClick={() => {
              store(FOLD_KEY + id, open ? "0" : "1");
              setOpen(!open);
            }}
            className="flex min-h-11 w-full items-center gap-2 px-5 text-left text-sm font-bold text-ink"
          >
            <ChevronDown className={`size-4 shrink-0 text-accent-text transition-transform ${open ? "" : "-rotate-90"}`} aria-hidden />
            {name}
          </button>
        </th>
        {columns.map((c) => (
          <td key={c.key} className="px-5 py-2 text-sm text-muted">
            {open ? null : closed(c)}
          </td>
        ))}
      </tr>
      {open ? children : null}
    </>
  );
}

interface Cell {
  text: string;
  /** What decides the best; null leaves the cell out of it. */
  score: number | null;
}

function Row({ label, hint, columns, cell, lowest = false }: { label: string; hint?: string; columns: readonly CompareColumn[]; cell: (c: CompareColumn) => Cell; lowest?: boolean }) {
  const cells = columns.map(cell);
  const scores = cells.flatMap((c) => (c.score === null ? [] : [c.score]));
  const [low, high] = [Math.min(...scores), Math.max(...scores)];
  // With one number, or all the same, nothing is best.
  const best = scores.length > 1 && low !== high ? (lowest ? low : high) : null;
  return (
    <tr className="border-t border-line">
      <th scope="row" className="px-5 py-2.5 text-left text-sm font-semibold text-ink">
        {label}
        {hint ? <span className="ml-2 text-xs font-normal text-muted">{hint}</span> : null}
      </th>
      {cells.map((c, i) => {
        const wins = best !== null && c.score === best;
        const column = columns[i];
        return (
          <td key={column?.key} className={`px-5 py-2.5 text-sm tabular-nums ${wins ? "font-bold text-people" : "text-text"} ${column ? todayCell(column) : ""}`}>
            {wins ? <Trophy className="mr-1.5 inline size-3.5" role="img" aria-label="Best" /> : null}
            {c.text}
          </td>
        );
      })}
    </tr>
  );
}

function Rating({ criterion, company, value, onRate }: { criterion: string; company: string; value: number; onRate: (n: number | null) => void }) {
  return (
    <span role="group" aria-label={`${criterion} at ${company}`} className="inline-flex items-center">
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          title={n === value ? `Clear your rating of ${lower(criterion)} at ${company}` : `Rate ${lower(criterion)} at ${company} ${n} of 5`}
          aria-pressed={n === value}
          onClick={() => onRate(n === value ? null : n)}
          className="group grid h-8 w-5 place-items-center"
        >
          <span aria-hidden className={`size-3 rounded-full group-hover:ring-2 group-hover:ring-accent ${n <= value ? "bg-accent" : "bg-line-2"}`} />
        </button>
      ))}
      <span className="ml-1.5 text-xs text-muted">{value || "Not rated"}</span>
    </span>
  );
}

/** The offers side by side: a scorecard heads each column, with the detail folded under it. */
export function CompareCard({ columns: all, weights: savedWeights, currency, today }: { columns: readonly CompareColumn[]; weights: Weights; currency: string; today: string }) {
  const [weights, setWeights] = useState(savedWeights);
  const [ratings, setRatings] = useState<Record<string, Ratings>>(() => Object.fromEntries(all.map((c) => [c.key, c.ratings])));
  const [picked, setPicked] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, startSave] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const unsaved = useRef<Weights | null>(null);

  useEffect(() => {
    const keys = stored(SHOWN_KEY)?.split(",").filter(Boolean);
    if (keys?.length) setPicked(keys);
  }, []);

  const save = (run: () => Promise<string | null>) =>
    startSave(async () => {
      setError(await run().catch(() => "That did not save. Reload the page and try again."));
    });

  // A slider moved just before leaving the page is saved on the way out.
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      if (unsaved.current) void saveWeightsAction(unsaved.current);
    },
    [],
  );

  const offers = all.filter((c) => c.roleId !== null);
  const known = picked?.filter((k) => offers.some((o) => o.key === k)) ?? [];
  const shownKeys = offers.length <= MAX_SHOWN ? offers.map((o) => o.key) : known.length ? known.slice(0, MAX_SHOWN) : offers.slice(0, MAX_SHOWN).map((o) => o.key);
  const columns = all.filter((c) => c.roleId === null || shownKeys.includes(c.key));

  const rated = (c: CompareColumn) => ratings[c.key] ?? {};
  const fit = (c: CompareColumn) => fitScore(rated(c), weights);
  const value = (c: CompareColumn) => worth(c.terms, c.terms.rate);
  const priced = columns.filter((c) => c.terms.base !== null);
  const money = (n: number) => formatMoney(n, currency);
  const top = (list: readonly CompareColumn[], score: (c: CompareColumn) => number | null): CompareColumn | null => {
    const scored = list.flatMap((c) => {
      const s = score(c);
      return s === null ? [] : [{ c, s }];
    });
    const best = scored.reduce<(typeof scored)[number] | null>((a, b) => (a && a.s >= b.s ? a : b), null);
    return scored.length > 1 && best ? best.c : null;
  };
  const bestFit = top(columns, fit);
  const bestPay = top(priced, (c) => value(c).yearOne);
  const max = Math.max(1, ...priced.map((c) => value(c).yearOne));
  const counted = CRITERIA.filter((c) => weights[c.key] > 0);

  const weigh = (key: CriterionKey, n: number) => {
    const next = { ...weights, [key]: n };
    setWeights(next);
    unsaved.current = next;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      unsaved.current = null;
      save(() => saveWeightsAction(next));
    }, SAVE_DELAY_MS);
  };
  const rate = (c: CompareColumn, key: CriterionKey, n: number | null) => {
    const next = { ...rated(c), [key]: n ?? undefined };
    setRatings({ ...ratings, [c.key]: next });
    save(() => saveRatingsAction(c.roleId, next));
  };
  const show = (key: string, on: boolean) => {
    const next = on ? [...shownKeys, key] : shownKeys.filter((k) => k !== key);
    setPicked(next);
    store(SHOWN_KEY, next.join(","));
  };

  // The scorecards scroll away long before the rows do, so a slim copy of them stays under the page's header.
  const wrapRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLTableSectionElement>(null);
  const [pin, setPin] = useState<{ left: number; width: number; inner: number; shift: number } | null>(null);
  useEffect(() => {
    const wrap = wrapRef.current;
    const head = headRef.current;
    if (!wrap || !head) return;
    const measure = () => {
      const under = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--pinned-top")) || 0;
      const box = wrap.getBoundingClientRect();
      const past = box.width > 0 && head.getBoundingClientRect().bottom < under && box.bottom > under + 80;
      setPin(past ? { left: box.left, width: box.width, inner: head.offsetWidth, shift: wrap.scrollLeft } : null);
    };
    measure();
    window.addEventListener("scroll", measure, { passive: true });
    window.addEventListener("resize", measure);
    wrap.addEventListener("scroll", measure, { passive: true });
    return () => {
      window.removeEventListener("scroll", measure);
      window.removeEventListener("resize", measure);
      wrap.removeEventListener("scroll", measure);
    };
  }, []);

  const total = (c: CompareColumn) => (c.terms.base === null ? "No base yet" : money(value(c).yearOne));
  const own = (c: CompareColumn, n: number) => (c.terms.currency === currency ? "" : ` (${formatMoney(n, c.terms.currency)})`);
  const amount = (c: CompareColumn, n: number | null, none = "–"): Cell => (n === null ? { text: none, score: null } : { text: `${money(n * c.terms.rate)}${own(c, n)}`, score: n * c.terms.rate });
  const percent = (c: CompareColumn, pct: number | null): Cell => {
    if (pct === null || c.terms.base === null) return { text: pct === null ? "–" : `${pct}%`, score: null };
    const n = (c.terms.base * c.terms.rate * pct) / 100;
    return { text: `${money(n)} (${pct}%)`, score: n };
  };
  const summary = [bestFit ? `Best fit: ${bestFit.company}, ${fit(bestFit)}` : null, bestPay ? `Highest pay: ${bestPay.company}, ${total(bestPay)}` : null].filter(Boolean).join(" · ");
  const layout = { gridTemplateColumns: `25% repeat(${columns.length}, minmax(0, 1fr))` };

  return (
    <FoldCard storageKey="offers-compare" title="Compare" icon={<Scale />} padded={false} summary={summary || columns.map((c) => c.company).join(", ")}>
      {error ? (
        <div className="px-5 pt-5">
          <Banner tone="error">{error}</Banner>
        </div>
      ) : null}
      {offers.length > MAX_SHOWN ? (
        <fieldset className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-line px-5 py-3 text-sm">
          <legend className="sr-only">Offers to compare</legend>
          <span className="text-muted">Pick up to {MAX_SHOWN} to compare:</span>
          {offers.map((o) => {
            const on = shownKeys.includes(o.key);
            return (
              <label key={o.key} className="inline-flex items-center gap-2 font-semibold text-ink">
                <input type="checkbox" checked={on} disabled={on ? shownKeys.length === 1 : shownKeys.length >= MAX_SHOWN} onChange={(e) => show(o.key, e.target.checked)} className="size-4 accent-accent" />
                {o.company}
              </label>
            );
          })}
        </fieldset>
      ) : null}
      <div ref={wrapRef} className="relative overflow-x-auto">
        <table className="w-full table-fixed border-collapse" style={{ minWidth: `${15 * (columns.length + 1)}rem` }}>
          <thead ref={headRef}>
            <tr>
              <td className="w-1/4 px-5 py-5 align-top">
                <span className="block text-sm font-bold text-ink">Your fit score</span>
                <span className="mt-1 block text-sm text-muted">Your own ratings, weighted by what matters to you. Set both under What matters to you.</span>
                <span className="mt-4 mb-2 block text-sm font-bold text-ink">Year one</span>
                <OfferLegend stacked />
              </td>
              {columns.map((c) => {
                const score = fit(c);
                const w = value(c);
                const soon = c.answerBy !== null && daysBetween(today, c.answerBy) <= SOON_DAYS;
                return (
                  <th key={c.key} scope="col" className={`p-3 text-left align-top font-normal ${todayCell(c)}`}>
                    <div className={`rounded-xl border bg-surface p-4 ${c === bestFit ? "border-people ring-1 ring-people" : "border-line"}`}>
                      <div className="flex items-center gap-2.5">
                        <CompanyBadge look={c.look} />
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-bold text-ink" title={c.company}>
                            {c.company}
                          </span>
                          <span className="block truncate text-xs text-muted" title={c.role}>
                            {c.role}
                          </span>
                        </span>
                      </div>
                      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
                        {score === null ? (
                          <span className="grid size-[84px] shrink-0 place-items-center rounded-full border-8 border-line text-center text-[11px] leading-tight text-muted">
                            <span>
                              <span className="block font-bold text-ink">
                                {counted.filter((x) => rated(c)[x.key]).length} of {counted.length}
                              </span>
                              rated
                            </span>
                          </span>
                        ) : (
                          <ScoreRing score={score} />
                        )}
                        <div className="min-w-0">
                          <div className="text-xl font-extrabold text-ink tabular-nums">{total(c)}</div>
                          {c.terms.base === null ? null : <div className="text-xs text-muted">{money(w.certain)} certain</div>}
                          <div className="mt-1.5 flex flex-wrap gap-1">
                            {c === bestFit ? <Chip tone="people">Best fit for you</Chip> : null}
                            {c === bestPay ? <Chip tone="process">Highest pay</Chip> : null}
                            {c.roleId === null ? <Chip>Today</Chip> : null}
                          </div>
                        </div>
                      </div>
                      <div className="mt-4">
                        <OfferBar worth={w} max={max} currency={currency} />
                      </div>
                      <div className={`mt-3 text-xs font-bold ${soon ? "text-danger" : c.answerBy ? "text-ink" : "text-muted"}`}>
                        {c.answerBy ? `Answer by ${formatDate(c.answerBy)} · ${daysLeftLabel(today, c.answerBy)}` : "No deadline"}
                      </div>
                      {c.roleId ? (
                        <ButtonLink href={offerHref(c.roleId)} title={`Open the offer from ${c.company}`} variant="secondary" icon={<Gift />} className="mt-3 w-full">
                          Open the offer
                        </ButtonLink>
                      ) : (
                        <ButtonLink href="/jobs/offers/today" title="Change what your job pays today" variant="secondary" icon={<Wallet />} className="mt-3 w-full">
                          Edit your pay today
                        </ButtonLink>
                      )}
                    </div>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            <Section name="What matters to you" id="matters" columns={columns} closed={(c) => bestOn(rated(c)) ?? "Not rated yet"}>
              {CRITERIA.map(({ key, label }) => (
                <tr key={key} className="border-t border-line">
                  <th scope="row" className="px-5 py-1.5 text-left text-sm font-semibold text-ink">
                    <span className="flex flex-wrap items-center justify-between gap-x-3">
                      {label}
                      <span className="flex items-center gap-2" title={`How much ${lower(label)} counts: ${weights[key]} of 5`}>
                        <input type="range" min={0} max={5} step={1} value={weights[key]} aria-label={`How much ${lower(label)} counts`} onChange={(e) => weigh(key, Number(e.target.value))} className="w-24 accent-accent" />
                        <span className="w-2 text-xs text-muted tabular-nums">{weights[key]}</span>
                      </span>
                    </span>
                  </th>
                  {columns.map((c) => (
                    <td key={c.key} className={`px-5 py-1.5 ${todayCell(c)}`}>
                      <Rating criterion={label} company={c.company} value={rated(c)[key] ?? 0} onRate={(n) => rate(c, key, n)} />
                    </td>
                  ))}
                </tr>
              ))}
            </Section>
            <Section name="Money" id="money" columns={columns} closed={(c) => (c.terms.base === null ? "No base yet" : `Base ${money(c.terms.base * c.terms.rate)}`)}>
              <Row label="Base" columns={columns} cell={(c) => amount(c, c.terms.base)} />
              <Row label="Bonus at target" hint="not promised" columns={columns} cell={(c) => percent(c, c.terms.bonusPct)} />
              <Row label="Sign-on" hint="once" columns={columns} cell={(c) => amount(c, c.terms.signOn, "None")} />
              <Row
                label="Equity a year"
                hint="you set how much counts"
                columns={columns}
                cell={(c) => {
                  const e = c.terms.equityYear;
                  return e ? { text: `${amount(c, e).text}, counted at ${c.terms.equityCount}%`, score: value(c).equity } : { text: "None", score: null };
                }}
              />
              <Row label="Retirement match" columns={columns} cell={(c) => percent(c, c.terms.matchPct)} />
              <Row label="Health cost to you" hint="a year" columns={columns} cell={(c) => amount(c, c.terms.health)} lowest />
              <Row label="Total, year one" columns={columns} cell={(c) => ({ text: total(c), score: c.terms.base === null ? null : value(c).yearOne })} />
              <Row label="Total, later years" hint="without the sign-on" columns={columns} cell={(c) => (c.terms.base === null ? { text: "–", score: null } : { text: money(value(c).later), score: value(c).later })} />
            </Section>
            <Section name="Terms" id="terms" columns={columns} closed={(c) => [c.terms.location, c.terms.daysOff === null ? null : `${c.terms.daysOff} days off`].filter(Boolean).join(" · ") || "–"}>
              <Row label="Where" columns={columns} cell={(c) => ({ text: c.terms.location ?? "–", score: null })} />
              <Row label="Days off" columns={columns} cell={(c) => ({ text: c.terms.daysOff === null ? "–" : String(c.terms.daysOff), score: c.terms.daysOff })} />
              <Row label="Start date" columns={columns} cell={(c) => ({ text: c.terms.startDate ? formatDate(c.terms.startDate) : "–", score: null })} />
            </Section>
          </tbody>
        </table>
      </div>
      {pin ? (
        <div aria-hidden className="fixed z-30 overflow-hidden border border-line bg-surface shadow-lg" style={{ top: "var(--pinned-top, 0px)", left: pin.left, width: pin.width }}>
          <div className="grid" style={{ ...layout, width: pin.inner, transform: `translateX(${-pin.shift}px)` }}>
            <span className="flex items-center px-5 text-xs text-muted">Fit score and year one</span>
            {columns.map((c) => (
              <span key={c.key} className={`flex min-w-0 items-center gap-2.5 px-5 py-2.5 ${todayCell(c)}`}>
                <CompanyBadge look={c.look} />
                <span className="min-w-0 flex-1 truncate text-sm font-bold text-ink">{c.company}</span>
                <span className="text-sm font-extrabold text-accent-text">{fit(c) ?? "–"}</span>
                <span className="text-sm font-bold text-ink tabular-nums">{total(c)}</span>
              </span>
            ))}
          </div>
        </div>
      ) : null}
    </FoldCard>
  );
}
