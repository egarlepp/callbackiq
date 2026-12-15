"use client";

import { Check, CheckCheck, ChevronDown, ChevronsDownUp, ChevronsUpDown, GitCompareArrows, Trash2, Undo2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { deleteFactsAction, saveFactAction, verifyFactsAction } from "../actions";
import { SubmitButton } from "@/components/submit-button";
import { buttonClass, Chip, inputClass, selectClass } from "@/components/ui";
import { FACT_TYPE_LABELS, FACT_TYPE_ORDER, groupFacts, type FactView } from "./fact-types";

function TriCheckbox({
  checked,
  indeterminate,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  indeterminate: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate;
  }, [indeterminate]);
  return (
    <input
      ref={ref}
      type="checkbox"
      checked={checked}
      disabled={disabled}
      onChange={(e) => onChange(e.target.checked)}
      aria-label={label}
      className="size-5 shrink-0 cursor-pointer accent-accent disabled:cursor-not-allowed"
    />
  );
}

function selectionState(ids: readonly string[], selected: ReadonlySet<string>) {
  const count = ids.filter((id) => selected.has(id)).length;
  return { checked: ids.length > 0 && count === ids.length, indeterminate: count > 0 && count < ids.length };
}

function FactCard({ fact, selected, onSelect }: { fact: FactView; selected: boolean; onSelect: (on: boolean) => void }) {
  return (
    <li className={`rounded-xl border bg-surface p-4 ${fact.verified ? "border-line" : "border-product/50"} ${selected ? "ring-2 ring-accent/60" : ""}`}>
      <form action={saveFactAction.bind(null, fact.id)} className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          {fact.verified ? null : (
            <input
              type="checkbox"
              checked={selected}
              onChange={(e) => onSelect(e.target.checked)}
              aria-label={`Select to verify: ${fact.text.slice(0, 80)}`}
              className="size-5 shrink-0 cursor-pointer accent-accent"
            />
          )}
          <select name="type" defaultValue={fact.type} aria-label="Fact type" className={selectClass}>
            {FACT_TYPE_ORDER.map((t) => (
              <option key={t} value={t}>
                {FACT_TYPE_LABELS[t]}
              </option>
            ))}
          </select>
          {fact.verified ? <Chip tone="people">Verified</Chip> : <Chip tone="product">Not verified</Chip>}
          {fact.sourceTitle ? <span className="text-xs text-muted">from {fact.sourceTitle}</span> : null}
        </div>
        {fact.similarTo ? (
          <p className="flex items-start gap-1.5 text-sm text-product">
            <GitCompareArrows className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              Looks like “{fact.similarTo}”. <a href="#similar" className="font-semibold underline">Decide under Similar facts</a>, or Save and verify to keep both.
            </span>
          </p>
        ) : null}
        <textarea name="text" defaultValue={fact.text} rows={2} aria-label="Fact" className={inputClass} />
        {fact.sourceQuote ? (
          <p className="text-xs text-muted">
            Source: <q>{fact.sourceQuote}</q>
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2 text-sm">
          <button title={fact.verified ? "Save your edits" : "Save your edits and mark the fact verified"} name="intent" value="verify" className={buttonClass("secondary", "min-h-9 px-3 text-[13px]")}>
            <Check aria-hidden />
            {fact.verified ? "Save" : "Save and verify"}
          </button>
          {fact.verified ? (
            <button title="Mark this fact as not verified; answers stop citing it" name="intent" value="unverify" className={buttonClass("ghost", "min-h-9 px-3 text-[13px]")}>
              <Undo2 aria-hidden />
              Unverify
            </button>
          ) : null}
          <button title="Delete this fact" name="intent" value="delete" className={buttonClass("danger", "min-h-9 px-3 text-[13px]")}>
            <Trash2 aria-hidden />
            Delete
          </button>
        </div>
      </form>
    </li>
  );
}

/**
 * The fact list on the Profile page: collapsible groups by fact type, each fact
 * still editable on its own, plus checkboxes to verify many facts at once.
 * Bulk verify always asks for confirmation, because only verified facts may be
 * cited in suggested answers.
 */
export function FactGroups({ facts }: { facts: readonly FactView[] }) {
  const groups = useMemo(() => groupFacts(facts), [facts]);
  const allOpenIds = useMemo(() => groups.flatMap((g) => g.open), [groups]);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set());
  const [confirming, setConfirming] = useState<"verify" | "delete" | null>(null);

  // Facts verified or deleted since they were ticked drop out of the selection.
  const selected = useMemo(() => new Set(allOpenIds.filter((id) => picked.has(id))), [allOpenIds, picked]);
  const allExpanded = groups.length > 0 && groups.every((g) => expanded.has(g.type));

  const setMany = (ids: readonly string[], on: boolean) => {
    setConfirming(null);
    setPicked((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  };
  const toggleGroup = (type: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(type)) next.delete(type);
      else next.add(type);
      return next;
    });
  const toggleAll = () => setExpanded(allExpanded ? new Set() : new Set(groups.map((g) => g.type)));

  if (!groups.length) return null;
  const everything = selectionState(allOpenIds, selected);
  const n = selected.size;

  return (
    <div>
      <div className="sticky top-[var(--pinned-top,0px)] z-10 mb-3 rounded-xl border border-line bg-surface/95 px-4 py-3 backdrop-blur">
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-sm font-semibold text-ink">
            <TriCheckbox
              checked={everything.checked}
              indeterminate={everything.indeterminate}
              onChange={(on) => setMany(allOpenIds, on)}
              disabled={!allOpenIds.length}
              label="Select every fact that needs verifying"
            />
            {allOpenIds.length ? `Select all unverified (${allOpenIds.length})` : "Every fact is verified"}
          </label>
          <span className="text-sm text-muted">{n ? `${n} selected` : null}</span>
          <div className="ml-auto flex items-center gap-2">
            <button title="Verify the ticked facts, after a check"
              type="button"
              onClick={() => setConfirming("verify")}
              disabled={!n || confirming !== null}
              className={buttonClass("secondary", "min-h-9 px-3 text-[13px]")}
            >
              <CheckCheck aria-hidden />
              Verify selected
            </button>
            <button title="Delete the ticked facts, after a check"
              type="button"
              onClick={() => setConfirming("delete")}
              disabled={!n || confirming !== null}
              className={buttonClass("danger", "min-h-9 px-3 text-[13px]")}
            >
              <Trash2 aria-hidden />
              Delete selected
            </button>
            <button
              type="button"
              onClick={toggleAll}
              aria-label={allExpanded ? "Collapse all groups" : "Expand all groups"}
              title={allExpanded ? "Collapse all groups" : "Expand all groups"}
              className="grid size-9 place-items-center rounded-md border border-line-2 text-ink hover:bg-chip"
            >
              {allExpanded ? <ChevronsDownUp className="size-[18px]" aria-hidden /> : <ChevronsUpDown className="size-[18px]" aria-hidden />}
            </button>
          </div>
        </div>
        {confirming && n ? (
          <form
            action={confirming === "verify" ? verifyFactsAction : deleteFactsAction}
            onSubmit={() => setPicked(new Set())}
            className="mt-3 flex flex-wrap items-center gap-3 border-t border-line pt-3"
            role="alertdialog"
            aria-label={confirming === "verify" ? "Confirm verifying the selected facts" : "Confirm deleting the selected facts"}
          >
            {[...selected].map((id) => (
              <input key={id} type="hidden" name="factId" value={id} />
            ))}
            <p className="min-w-64 flex-1 text-sm text-ink">
              {confirming === "verify"
                ? `Verify ${n} ${n === 1 ? "fact" : "facts"} as written? Suggested answers can cite them straight away. Edits typed into their boxes but not saved are not included, and facts that look like one you have wait until you decide on them.`
                : `Delete ${n} ${n === 1 ? "fact" : "facts"}? This cannot be undone. Library answers that cite them are flagged for review.`}
            </p>
            {confirming === "verify" ? (
              <SubmitButton title="Mark the ticked facts verified" icon={<CheckCheck />} pending="Verifying…">
                Yes, verify {n}
              </SubmitButton>
            ) : (
              <SubmitButton title="Delete the ticked facts for good" variant="danger" icon={<Trash2 />} pending="Deleting…">
                Yes, delete {n}
              </SubmitButton>
            )}
            <button title="Go back without changing anything" type="button" onClick={() => setConfirming(null)} className={buttonClass("ghost")}>
              <X aria-hidden />
              Cancel
            </button>
          </form>
        ) : null}
      </div>

      <div className="space-y-3">
        {groups.map((g) => {
          const open = expanded.has(g.type);
          const state = selectionState(g.open, selected);
          const label = FACT_TYPE_LABELS[g.type];
          const panelId = `facts-${g.type}`;
          return (
            <section key={g.type} className="rounded-xl border border-line bg-surface-2/40">
              <div className="flex items-center gap-3 px-4 py-3">
                <TriCheckbox
                  checked={state.checked}
                  indeterminate={state.indeterminate}
                  onChange={(on) => setMany(g.open, on)}
                  disabled={!g.open.length}
                  label={`Select every ${label} fact that needs verifying`}
                />
                <button title={`Show or hide your ${label.toLowerCase()} facts`}
                  type="button"
                  onClick={() => toggleGroup(g.type)}
                  aria-expanded={open}
                  aria-controls={panelId}
                  className="flex flex-1 items-center gap-3 text-left"
                >
                  <span className="text-base font-bold text-ink">{label}</span>
                  <span className="text-sm text-muted">
                    {g.facts.length} {g.facts.length === 1 ? "fact" : "facts"}
                    {g.open.length ? ` · ${g.open.length} to verify` : " · all verified"}
                  </span>
                  <ChevronDown className={`ml-auto size-5 text-muted transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
                </button>
              </div>
              {/* Hidden rather than unmounted, so unsaved edits survive collapsing a group. */}
              <ul id={panelId} hidden={!open} className="space-y-3 px-4 pb-4">
                {g.facts.map((f) => (
                  <FactCard key={f.id} fact={f} selected={selected.has(f.id)} onSelect={(on) => setMany([f.id], on)} />
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}
