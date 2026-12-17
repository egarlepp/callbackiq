"use client";

import { CategoryPicker, type CategoryOption } from "@/components/category-picker";
import { Check, Link2, Share2, Sparkles, Tags, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { RegionCheckboxes } from "@/components/region-checkboxes";
import { SubmitButton } from "@/components/submit-button";
import { buttonClass, CATEGORY_LABELS, inputClass, selectClass } from "@/components/ui";
import { PREP_STATUSES, type PrepStatus } from "@/lib/db/schema";
import { PREP_LABELS } from "@/lib/questions/prep-status";
import { regionLabels } from "@/lib/questions/regions";
import type { WhereOptions } from "@/lib/services/bank";
import { bulkTagQuestionsAction } from "./actions";
import { AiAnswersPanel, type AiPanelInfo } from "./ai-answers-panel";
import { AiCategoriesPanel, type AiCategoriesInfo } from "./ai-categories-panel";
import { LinkQuestionsPanel } from "./link-questions-panel";
import { TogetherPanel } from "./together-panel";

/** The id the row checkboxes point at with their form="" attribute. */
export const BULK_FORM_ID = "bulk-tags";

type ThemeMode = "keep" | "set" | "clear";
type RoundsMode = "keep" | "add" | "remove" | "replace";
type WhereMode = "keep" | "add" | "replace";
const NEW_PERSON = "__new";
const NEW_COMPANY = "__new";

const rowBoxes = () => [...document.querySelectorAll<HTMLInputElement>(`input[data-bulk-row][form="${BULK_FORM_ID}"]`)];

/**
 * Bulk tagging for the Question bank: tick rows (or select every row the
 * filters show), pick a theme, Asked in rounds and/or a type, then confirm.
 * The row checkboxes are plain inputs rendered by the server table and joined
 * to this form with form="bulk-tags", so sorting and filtering need no extra
 * state here; this bar only counts them.
 */
export function BulkTagBar({
  back,
  themes,
  roundChoices,
  regionChoices,
  categories,
  workCategories,
  where,
  ai,
  aiCategories,
  texts,
  together,
  matchingIds,
  pageRowIds,
}: {
  /** The questions on the page shown, in order: when they change (another page), the count starts again. */
  pageRowIds: readonly string[];
  /**
   * Every question the filters match, on every page. The table shows one
   * page; "Select all N that match" picks these, and AI answers / AI
   * categories offer them as "every question in this list".
   */
  matchingIds: readonly string[];
  back: string;
  /** The interviews each listed question was asked in, and their labels, for the Asked together panel. */
  together: { keys: Readonly<Record<string, readonly string[]>>; labels: Readonly<Record<string, string>> };
  /** Each listed question's wording by id, for the link panel. */
  texts: Readonly<Record<string, string>>;
  /** Facts, cost and key status for the AI answers panel. */
  ai: AiPanelInfo;
  /** Category list, key status and which listed questions have a category, for Categorize with AI. */
  aiCategories: AiCategoriesInfo;
  themes: readonly string[];
  /** Asked in choices, from DEFAULT_ROUNDS plus those in use (filterOptions). */
  roundChoices: readonly string[];
  /** Region choices, from DEFAULT_REGIONS plus those in use (filterOptions). */
  regionChoices: readonly string[];
  categories: readonly string[];
  /** The user's category list (Hiring, Coaching...). */
  workCategories: CategoryOption[];
  where: WhereOptions;
}) {
  const [pageCount, setCount] = useState(0);
  // Every match on every page is selected, not just the ticked rows on this one.
  const [allMatching, setAllMatching] = useState(false);
  const [total, setTotal] = useState(0);
  const [open, setOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [catOpen, setCatOpen] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [togetherOpen, setTogetherOpen] = useState(false);
  const [pageCheckedIds, setCheckedIds] = useState<string[]>([]);
  const [pageIds, setAllIds] = useState<string[]>([]);
  const allIds = [...matchingIds];
  // A new filter, sort or page is a new list: what "all that match" meant no longer holds.
  const matchSignature = matchingIds.join(",");
  const [seenMatches, setSeenMatches] = useState(matchSignature);
  if (seenMatches !== matchSignature) {
    setSeenMatches(matchSignature);
    setAllMatching(false);
  }
  const checkedIds = allMatching ? allIds : pageCheckedIds;
  const count = allMatching ? matchingIds.length : pageCount;
  const [confirming, setConfirming] = useState(false);
  const [themeMode, setThemeMode] = useState<ThemeMode>("keep");
  const [theme, setTheme] = useState("");
  const [roundsMode, setRoundsMode] = useState<RoundsMode>("keep");
  const [rounds, setRounds] = useState<ReadonlySet<string>>(() => new Set());
  const [other, setOther] = useState("");
  const [category, setCategory] = useState("");
  const [categoriesMode, setCategoriesMode] = useState<RoundsMode>("keep");
  const [categoryPicks, setCategoryPicks] = useState<string[]>([]);
  const [pickerKey, setPickerKey] = useState(0);
  const [regionsMode, setRegionsMode] = useState<RoundsMode>("keep");
  const [regions, setRegions] = useState<ReadonlySet<string>>(() => new Set());
  const [otherRegions, setOtherRegions] = useState("");
  const [prep, setPrep] = useState("");
  const [newCompany, setNewCompany] = useState("");
  const [whereMode, setWhereMode] = useState<WhereMode>("keep");
  const [companyId, setCompanyId] = useState("");
  const [jobId, setJobId] = useState("");
  const [roundId, setRoundId] = useState("");
  const [personId, setPersonId] = useState("");
  const [newName, setNewName] = useState("");
  const [newTitle, setNewTitle] = useState("");

  // Company narrows the jobs; the job decides the interviews. People come from the company.
  const addingCompany = companyId === NEW_COMPANY;
  const jobs = addingCompany ? [] : where.jobs.filter((j) => !companyId || j.companyId === companyId);
  const job = where.jobs.find((j) => j.id === jobId);
  const company = addingCompany ? null : where.companies.find((c) => c.id === (job?.companyId ?? companyId));
  const jobRounds = where.rounds.filter((r) => r.roleId === jobId);
  const round = jobRounds.find((r) => r.roundId === roundId);
  const people = company || job ? where.interviewers.filter((i) => !i.companyId || i.companyId === (job?.companyId ?? company?.id)) : [];
  const onPanel = people.filter((i) => roundId && i.roundIds.includes(roundId));
  const others = people.filter((i) => !onPanel.includes(i));
  const person = people.find((i) => i.id === personId);
  const personLabel = (i: { name: string; detail: string | null }) => (i.detail ? `${i.name} (${i.detail})` : i.name);
  // Touching any "where" field means you want to set it: switch Leave as is to Add.
  const touchWhere = () => setWhereMode((m) => (m === "keep" ? "add" : m));
  const pickCompany = (id: string) => {
    touchWhere();
    setCompanyId(id);
    setPersonId("");
    if (job && job.companyId !== id) {
      setJobId("");
      setRoundId("");
    }
  };
  const pickJob = (id: string) => {
    touchWhere();
    setJobId(id);
    setRoundId("");
    setPersonId("");
    const picked = where.jobs.find((j) => j.id === id);
    if (picked?.companyId) setCompanyId(picked.companyId);
  };
  const [returnTo, setReturnTo] = useState(back);
  const allRef = useRef<HTMLInputElement>(null);

  // Return to the list as it is now, including a sort picked since the page loaded.
  const keepPlace = () => {
    const params = new URLSearchParams(window.location.search);
    for (const k of ["tagged", "error", "aiStarted", "aiRunning", "catStarted", "catRunning", "linked", "linkedTo", "wording", "wordingsAdded", "wordingsOpen", "add", "added", "addedTo", "addedAnswer", "addedWordings"]) params.delete(k);
    const qs = params.toString();
    setReturnTo(`${window.location.pathname}${qs ? `?${qs}` : ""}`);
  };
  const confirm = () => {
    keepPlace();
    setConfirming(true);
  };

  const recount = useCallback(() => {
    const boxes = rowBoxes();
    setTotal(boxes.length);
    setCount(boxes.filter((b) => b.checked).length);
    setAllIds(boxes.map((b) => b.value));
    setCheckedIds(boxes.filter((b) => b.checked).map((b) => b.value));
    // Unticking any row on the page ends "all that match".
    if (boxes.some((b) => !b.checked)) setAllMatching(false);
    setConfirming(false);
  }, []);

  const pageSignature = pageRowIds.join(",");
  useEffect(() => {
    recount();
  }, [recount, pageSignature]);

  useEffect(() => {
    const onChange = (e: Event) => {
      if (e.target instanceof HTMLInputElement && e.target.dataset.bulkRow !== undefined) recount();
    };
    document.addEventListener("change", onChange);
    return () => document.removeEventListener("change", onChange);
  }, [recount]);

  useEffect(() => {
    if (allRef.current) allRef.current.indeterminate = pageCount > 0 && pageCount < total;
  }, [pageCount, total]);

  const selectAll = (on: boolean) => {
    for (const b of rowBoxes()) b.checked = on;
    if (!on) setAllMatching(false);
    recount();
  };

  const roundList = [...rounds, ...other.split(",").map((r) => r.trim()).filter(Boolean)];
  const themePart = themeMode === "set" ? (theme.trim() ? `set the theme to "${theme.trim()}"` : null) : themeMode === "clear" ? "clear the theme" : "";
  const roundsPart =
    roundsMode === "keep"
      ? ""
      : roundsMode === "replace"
        ? roundList.length
          ? `set Asked in to exactly ${roundList.join(", ")}`
          : "clear Asked in"
        : roundList.length
          ? `${roundsMode === "add" ? "add" : "remove"} ${roundList.join(", ")} ${roundsMode === "add" ? "to" : "from"} Asked in`
          : null;
  const regionList = [...regions, ...otherRegions.split(",").map((r) => r.trim()).filter(Boolean)];
  const regionsPart =
    regionsMode === "keep"
      ? ""
      : regionsMode === "replace"
        ? regionList.length
          ? `set Region to exactly ${regionList.join(", ")}`
          : "clear Region"
        : regionList.length
          ? `${regionsMode === "add" ? "add" : "remove"} ${regionList.join(", ")} ${regionsMode === "add" ? "to" : "from"} Region`
          : null;
  const categoryNames = categoryPicks.map((p) => (p.startsWith("new:") ? `${p.slice(4)} (new)` : (workCategories.find((c) => c.id === p)?.name ?? p)));
  const categoriesPart =
    categoriesMode === "keep"
      ? ""
      : categoriesMode === "replace"
        ? categoryNames.length
          ? `set Categories to exactly ${categoryNames.join(", ")}`
          : "clear Categories"
        : categoryNames.length
          ? `${categoriesMode === "add" ? "add" : "remove"} ${categoryNames.join(", ")} ${categoriesMode === "add" ? "to" : "from"} Categories`
          : null;
  const prepPart = prep === "clear" ? "clear the prep status" : prep ? `set Prep to ${PREP_LABELS[prep as PrepStatus]}` : "";
  const typePart = category ? `set the type to ${CATEGORY_LABELS[category] ?? category}` : "";
  const askedBy = personId === NEW_PERSON ? (newName.trim() ? `${newName.trim()}${newTitle.trim() ? ` (${newTitle.trim()}, new)` : " (new)"}` : null) : person ? personLabel(person) : "";
  const companyName = addingCompany ? (newCompany.trim() ? `${newCompany.trim()} (new)` : null) : (job?.company ?? company?.name ?? null);
  const whereText = companyName || job
    ? `${job ? `${job.title}${companyName ? ` at ${companyName}` : ""}` : companyName}${round ? `, Round ${round.number} · ${round.name}` : ""}${askedBy ? `, asked by ${askedBy}` : ""}`
    : null;
  const wherePart =
    whereMode === "keep"
      ? ""
      : !whereText || askedBy === null
        ? null
        : whereMode === "add"
          ? `add where it was asked: ${whereText}`
          : `replace where it was asked with ${whereText} (earlier askings and their links to transcripts are removed; the transcripts stay)`;
  // Region left as is: questions with no region take the job's (bulkTagQuestions does the same).
  const followsJob = whereMode !== "keep" && regionsMode === "keep" && job?.regions.length ? regionLabels(job.regions).join(", ") : "";
  const followPart = wherePart && followsJob ? `give questions with no region the job's region (${followsJob})` : "";
  const parts = [categoriesPart, themePart, roundsPart, regionsPart, typePart, prepPart, wherePart, followPart];
  const incomplete = parts.some((p) => p === null);
  const changes = parts.filter((p): p is string => Boolean(p));
  const ready = count > 0 && !incomplete && changes.length > 0;

  const toggleRound = (r: string, on: boolean) =>
    setRounds((prev) => {
      const next = new Set(prev);
      if (on) next.add(r);
      else next.delete(r);
      return next;
    });

  const reset = () => {
    setConfirming(false);
    setThemeMode("keep");
    setTheme("");
    setRoundsMode("keep");
    setRounds(new Set());
    setOther("");
    setCategory("");
    setCategoriesMode("keep");
    setCategoryPicks([]);
    setPickerKey((k) => k + 1);
    setRegionsMode("keep");
    setRegions(new Set());
    setOtherRegions("");
    setPrep("");
    setNewCompany("");
    setWhereMode("keep");
    setCompanyId("");
    setJobId("");
    setRoundId("");
    setPersonId("");
    setNewName("");
    setNewTitle("");
  };

  const radio = "flex items-center gap-1.5 text-[13px]";

  return (
    <form
      id={BULK_FORM_ID}
      action={bulkTagQuestionsAction}
      onSubmit={() => {
        setOpen(false);
        setAiOpen(false);
        setLinkOpen(false);
        setTogetherOpen(false);
        setAllMatching(false);
        reset();
      }}
      className="sticky top-[var(--pinned-top,0px)] z-10 mb-3 rounded-xl border border-line bg-surface/95 px-4 py-3 backdrop-blur"
    >
      <input type="hidden" name="back" value={returnTo} />
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-sm font-semibold text-ink">
          <input
            ref={allRef}
            type="checkbox"
            checked={total > 0 && pageCount === total}
            onChange={(e) => selectAll(e.target.checked)}
            disabled={total === 0}
            aria-label="Select every question on this page"
            className="size-5 shrink-0 cursor-pointer accent-accent disabled:cursor-not-allowed"
          />
          {matchingIds.length > total ? "Select page" : "Select all"} {total ? `(${total})` : ""}
        </label>
        <span className="text-sm text-muted">
          {allMatching ? (
            <>
              <strong className="text-ink">All {matchingIds.length} that match are selected</strong>, on every page.{" "}
              <button type="button" title="Go back to only the ticked rows on this page" onClick={() => setAllMatching(false)} className="cursor-pointer font-semibold text-accent-text underline">
                Only this page
              </button>
            </>
          ) : count ? (
            <>
              {count} selected
              {total > 0 && pageCount === total && matchingIds.length > total ? (
                <>
                  {" "}
                  ·{" "}
                  <button
                    type="button"
                    title={`Select every question the filters match, on every page (${matchingIds.length})`}
                    onClick={() => {
                      setAllMatching(true);
                      setConfirming(false);
                    }}
                    className="cursor-pointer font-semibold text-accent-text underline"
                  >
                    Select all {matchingIds.length} that match
                  </button>
                </>
              ) : null}
            </>
          ) : (
            "Tick questions to tag several at once"
          )}
        </span>
        {allMatching
          ? matchingIds.filter((id) => !pageIds.includes(id)).map((id) => <input key={id} type="hidden" name="questionId" value={id} />)
          : null}
        <div className="ml-auto flex items-center gap-2">
          <button
            title="Have Claude write answers for the ticked questions, or every question in this list, from your verified facts"
            type="button"
            onClick={() => {
              keepPlace();
              setCatOpen(false);
              setAiOpen((o) => !o);
            }}
            disabled={!total}
            aria-expanded={aiOpen}
            className={buttonClass("secondary", "min-h-9 px-3 text-[13px]")}
          >
            <Sparkles aria-hidden />
            AI answers
          </button>
          <button
            title="Have Claude set the categories of the ticked questions, the ones with no category, or every question in this list"
            type="button"
            onClick={() => {
              keepPlace();
              setOpen(false);
              setAiOpen(false);
              setLinkOpen(false);
              setTogetherOpen(false);
              setCatOpen((o) => !o);
            }}
            disabled={!total}
            aria-expanded={catOpen}
            className={buttonClass("secondary", "min-h-9 px-3 text-[13px]")}
          >
            <Sparkles aria-hidden />
            AI categories
          </button>
          <button
            title="Link the ticked questions as one question asked in other words"
            type="button"
            onClick={() => {
              keepPlace();
              setOpen(false);
              setAiOpen(false);
              setCatOpen(false);
              setTogetherOpen(false);
              setLinkOpen((o) => !o);
            }}
            disabled={count < 2}
            aria-expanded={linkOpen}
            className={buttonClass("secondary", "min-h-9 px-3 text-[13px]")}
          >
            <Link2 aria-hidden />
            Same question
          </button>
          <button
            title="Link the ticked questions as asked together in one interview: each stays its own question and shows the answer you gave to all of them"
            type="button"
            onClick={() => {
              keepPlace();
              setOpen(false);
              setAiOpen(false);
              setCatOpen(false);
              setLinkOpen(false);
              setTogetherOpen((o) => !o);
            }}
            disabled={count < 2}
            aria-expanded={togetherOpen}
            className={buttonClass("secondary", "min-h-9 px-3 text-[13px]")}
          >
            <Share2 aria-hidden />
            Asked together
          </button>
          <button title="Set company, job, round, asked by, region or status on the ticked questions" type="button" onClick={() => setOpen((o) => !o)} disabled={!count} aria-expanded={open} className={buttonClass("secondary", "min-h-9 px-3 text-[13px]")}>
            <Tags aria-hidden />
            Tag selected
          </button>
        </div>
      </div>

      {linkOpen ? <LinkQuestionsPanel checkedIds={checkedIds} texts={texts} onClose={() => setLinkOpen(false)} /> : null}

      {togetherOpen ? <TogetherPanel checkedIds={checkedIds} texts={texts} keys={together.keys} labels={together.labels} onClose={() => setTogetherOpen(false)} /> : null}

      {catOpen ? <AiCategoriesPanel info={aiCategories} checkedIds={checkedIds} allIds={allIds} onClose={() => setCatOpen(false)} /> : null}

      {aiOpen ? <AiAnswersPanel info={ai} checkedIds={checkedIds} allIds={allIds} onClose={() => setAiOpen(false)} /> : null}

      {open && count ? (
        <div className="mt-3 space-y-3 border-t border-line pt-3 text-sm">
          <fieldset className="space-y-2">
            <legend className="mb-1 font-bold text-ink">Categories</legend>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              {(
                [
                  ["keep", "Leave as is"],
                  ["add", "Add these"],
                  ["remove", "Remove these"],
                  ["replace", "Replace with exactly these"],
                ] as const
              ).map(([mode, label]) => (
                <label key={mode} className={radio}>
                  <input type="radio" name="categoriesMode" value={mode} checked={categoriesMode === mode} onChange={() => setCategoriesMode(mode)} />
                  {label}
                </label>
              ))}
            </div>
            <CategoryPicker
              key={pickerKey}
              name="bulkCategories"
              options={workCategories}
              showLabel={false}
              onChange={(values) => {
                setCategoryPicks(values);
                if (values.length) setCategoriesMode((m) => (m === "keep" ? "add" : m));
              }}
            />
          </fieldset>

          <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <legend className="mb-1 font-bold text-ink">Theme</legend>
            <label className={radio}>
              <input type="radio" name="themeMode" value="keep" checked={themeMode === "keep"} onChange={() => setThemeMode("keep")} />
              Leave as is
            </label>
            <label className={radio}>
              <input type="radio" name="themeMode" value="set" checked={themeMode === "set"} onChange={() => setThemeMode("set")} />
              Set to
            </label>
            <input
              name="bulkTheme"
              list="bulk-theme-choices"
              value={theme}
              onChange={(e) => {
                setTheme(e.target.value);
                setThemeMode("set");
              }}
              maxLength={200}
              placeholder="Pick or type a theme"
              aria-label="Theme to set"
              className={`${inputClass} min-h-9 max-w-xs py-1 text-[13px]`}
            />
            <datalist id="bulk-theme-choices">
              {themes.map((t) => (
                <option key={t} value={t} />
              ))}
            </datalist>
            <label className={radio}>
              <input type="radio" name="themeMode" value="clear" checked={themeMode === "clear"} onChange={() => setThemeMode("clear")} />
              Clear the theme
            </label>
          </fieldset>

          <fieldset className="space-y-2">
            <legend className="mb-1 font-bold text-ink">Asked in</legend>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              {(
                [
                  ["keep", "Leave as is"],
                  ["add", "Add these"],
                  ["remove", "Remove these"],
                  ["replace", "Replace with exactly these"],
                ] as const
              ).map(([mode, label]) => (
                <label key={mode} className={radio}>
                  <input type="radio" name="roundsMode" value={mode} checked={roundsMode === mode} onChange={() => setRoundsMode(mode)} />
                  {label}
                </label>
              ))}
            </div>
            <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 ${roundsMode === "keep" ? "opacity-50" : ""}`}>
              {roundChoices.map((r) => (
                <label key={r} className="flex items-center gap-1.5 text-[13px]">
                  <input type="checkbox" name="bulkRound" value={r} checked={rounds.has(r)} disabled={roundsMode === "keep"} onChange={(e) => toggleRound(r, e.target.checked)} />
                  {r}
                </label>
              ))}
              <input
                name="bulkRoundOther"
                value={other}
                onChange={(e) => setOther(e.target.value)}
                disabled={roundsMode === "keep"}
                maxLength={200}
                placeholder="Other rounds, comma separated"
                aria-label="Other rounds"
                className={`${inputClass} min-h-9 max-w-xs py-1 text-[13px]`}
              />
            </div>
          </fieldset>

          <fieldset className="space-y-2">
            <legend className="mb-1 font-bold text-ink">Region</legend>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              {(
                [
                  ["keep", "Leave as is"],
                  ["add", "Add these"],
                  ["remove", "Remove these"],
                  ["replace", "Replace with exactly these"],
                ] as const
              ).map(([mode, label]) => (
                <label key={mode} className={radio}>
                  <input type="radio" name="regionsMode" value={mode} checked={regionsMode === mode} onChange={() => setRegionsMode(mode)} />
                  {label}
                </label>
              ))}
            </div>
            <div className="flex flex-wrap items-end gap-x-3 gap-y-1">
              <RegionCheckboxes
                name="bulkRegion"
                choices={regionChoices}
                checked={regions}
                expandAll={regionsMode === "remove"}
                onToggle={(next) => {
                  const added = [...next].some((r) => !regions.has(r));
                  setRegions(next);
                  if (added) setRegionsMode((m) => (m === "keep" ? "add" : m));
                }}
              />
              <input
                name="bulkRegionOther"
                value={otherRegions}
                onChange={(e) => {
                  setOtherRegions(e.target.value);
                  setRegionsMode((m) => (m === "keep" ? "add" : m));
                }}
                maxLength={200}
                placeholder="Other regions, comma separated"
                aria-label="Other regions"
                className={`${inputClass} min-h-9 max-w-xs py-1 text-[13px]`}
              />
            </div>
          </fieldset>

          <fieldset className="space-y-2">
            <legend className="mb-1 font-bold text-ink">Where it was asked</legend>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              {(
                [
                  ["keep", "Leave as is"],
                  ["add", "Add (keeps what each question has)"],
                  ["replace", "Replace (removes earlier askings)"],
                ] as const
              ).map(([mode, label]) => (
                <label key={mode} className={radio}>
                  <input type="radio" name="whereMode" value={mode} checked={whereMode === mode} onChange={() => setWhereMode(mode)} />
                  {label}
                </label>
              ))}
            </div>
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
              <label className="flex flex-col gap-1 text-[13px]">
                <span className="font-semibold text-ink">Company</span>
                <select name="whereCompany" value={companyId} onChange={(e) => pickCompany(e.target.value)} className={`${selectClass} min-h-9 py-1 text-[13px]`}>
                  <option value="">Pick a company</option>
                  {where.companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                  <option value={NEW_COMPANY}>New company…</option>
                </select>
                {addingCompany ? (
                  <input
                    name="whereNewCompany"
                    value={newCompany}
                    onChange={(e) => setNewCompany(e.target.value)}
                    maxLength={200}
                    placeholder="Company name"
                    aria-label="New company's name"
                    className={`${inputClass} min-h-9 py-1 text-[13px]`}
                  />
                ) : null}
              </label>
              <label className="flex flex-col gap-1 text-[13px]">
                <span className="font-semibold text-ink">
                  Job <span className="font-normal text-muted">optional</span>
                </span>
                <select name="whereJob" value={jobId} onChange={(e) => pickJob(e.target.value)} disabled={addingCompany} className={`${selectClass} min-h-9 py-1 text-[13px]`}>
                  <option value="">{addingCompany ? "A new company has no jobs yet" : jobs.length ? "No job, company only" : "No jobs at this company"}</option>
                  {jobs.map((j) => (
                    <option key={j.id} value={j.id}>
                      {companyId || !j.company ? j.title : `${j.title} (${j.company})`}
                      {j.regions.length ? ` · ${regionLabels(j.regions).join(", ")}` : ""}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-[13px]">
                <span className="font-semibold text-ink">
                  Round <span className="font-normal text-muted">the job&apos;s interviews</span>
                </span>
                <select
                  name="whereRound"
                  value={roundId}
                  onChange={(e) => {
                    touchWhere();
                    setRoundId(e.target.value);
                  }}
                  disabled={!job}
                  className={`${selectClass} min-h-9 py-1 text-[13px]`}
                >
                  <option value="">{!job ? "Pick a job first" : jobRounds.length ? "Not known" : "No interviews on this job yet"}</option>
                  {jobRounds.map((r) => (
                    <option key={r.roundId} value={r.roundId}>
                      Round {r.number} · {r.name} · {r.date}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-[13px]">
                <span className="font-semibold text-ink">Asked by</span>
                <select
                  name="whereInterviewer"
                  value={personId}
                  onChange={(e) => {
                    touchWhere();
                    setPersonId(e.target.value);
                  }}
                  disabled={!job && !companyId}
                  className={`${selectClass} min-h-9 py-1 text-[13px]`}
                >
                  <option value="">{!job && !companyId ? "Pick a company first" : "Not known"}</option>
                  {onPanel.length ? (
                    <optgroup label="On this interview">
                      {onPanel.map((i) => (
                        <option key={i.id} value={i.id}>
                          {personLabel(i)}
                        </option>
                      ))}
                    </optgroup>
                  ) : null}
                  {others.length ? (
                    <optgroup label={onPanel.length ? "Others at this company" : "At this company"}>
                      {others.map((i) => (
                        <option key={i.id} value={i.id}>
                          {personLabel(i)}
                        </option>
                      ))}
                    </optgroup>
                  ) : null}
                  <option value={NEW_PERSON}>Someone new…</option>
                </select>
                {personId === NEW_PERSON ? (
                  <span className="flex gap-2">
                    <input
                      name="whereNewInterviewer"
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                      maxLength={200}
                      placeholder="Their name"
                      aria-label="New interviewer's name"
                      className={`${inputClass} min-h-9 py-1 text-[13px]`}
                    />
                    <input
                      name="whereNewInterviewerTitle"
                      value={newTitle}
                      onChange={(e) => setNewTitle(e.target.value)}
                      maxLength={200}
                      placeholder="Title, such as VP Sales"
                      aria-label="New interviewer's title"
                      className={`${inputClass} min-h-9 py-1 text-[13px]`}
                    />
                  </span>
                ) : null}
              </label>
            </div>
            <p className="text-xs text-muted">
              Pick a company, or a job (its company comes with it). A round needs a job and lists that job&apos;s interviews. Someone tagged to a round joins that
              interview&apos;s panel.
            </p>
          </fieldset>

          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            <label className="flex flex-wrap items-center gap-2">
              <span className="font-bold text-ink">Type</span>
              <select name="bulkCategory" value={category} onChange={(e) => setCategory(e.target.value)} className={`${selectClass} min-h-9 py-1 text-[13px]`}>
                <option value="">Leave as is</option>
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {CATEGORY_LABELS[c] ?? c}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-wrap items-center gap-2">
              <span className="font-bold text-ink">Prep status</span>
              <select name="bulkPrep" value={prep} onChange={(e) => setPrep(e.target.value)} className={`${selectClass} min-h-9 py-1 text-[13px]`}>
                <option value="">Leave as is</option>
                {PREP_STATUSES.map((p) => (
                  <option key={p} value={p}>
                    {PREP_LABELS[p]}
                  </option>
                ))}
                <option value="clear">Clear it</option>
              </select>
            </label>
          </div>

          {confirming && ready ? (
            <div role="alertdialog" aria-label="Confirm tagging the selected questions" className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-surface-2 p-3">
              <p className="min-w-64 flex-1 text-ink">
                For {count} {count === 1 ? "question" : "questions"}: {changes.join("; ")}.{category ? " The type decides which rubric scores later answers; earlier scores stay as they are." : ""} Edits open in a row&apos;s own form are not included.
              </p>
              <SubmitButton title="Save these tags on the ticked questions" icon={<Check />} pending="Saving…">
                Yes, tag {count}
              </SubmitButton>
              <button title="Go back without changing anything" type="button" onClick={() => setConfirming(false)} className={buttonClass("ghost", "min-h-9 px-3 text-[13px]")}>
                <X aria-hidden />
                Cancel
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <button title="Check the changes before they are saved" type="button" onClick={confirm} disabled={!ready} className={buttonClass("primary", "min-h-9 px-3 text-[13px]")}>
                <Check aria-hidden />
                Apply to {count} {count === 1 ? "question" : "questions"}
              </button>
              <span className="text-[13px] text-muted">
                {incomplete
                  ? themeMode === "set" && !theme.trim()
                    ? "Type or pick the theme to set."
                    : roundsPart === null
                      ? "Tick the rounds to add or remove."
                      : regionsPart === null
                        ? "Tick the regions to add or remove."
                        : !companyName && !job
                          ? addingCompany
                            ? "Type the new company's name."
                            : "Pick the company or job it was asked for."
                          : "Type the new interviewer's name."
                  : changes.length
                    ? null
                    : "Choose a theme, rounds, regions, a type, a prep status or where it was asked."}
              </span>
            </div>
          )}
        </div>
      ) : null}
    </form>
  );
}
