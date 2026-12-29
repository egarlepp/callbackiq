"use client";

import Link from "next/link";
import { ArrowRight, Check, CircleAlert, PencilLine, Plus, Save, ShieldCheck, Trash2, Undo2 } from "lucide-react";
import { useId, useMemo, useState, useTransition } from "react";
import { addOwnFactAction, updateLibraryAnswerAction } from "@/app/library/actions";
import { PART_LABELS } from "@/components/cited-answer";
import { SubmitButton } from "@/components/submit-button";
import { Button, buttonClass, Card, Chip, inputClass } from "@/components/ui";
import type { AnswerPart, CitedSentence } from "@/lib/db/schema";
import { findSimilar } from "@/lib/services/dedup";
import { canBeFraming } from "@/lib/text/framing";

interface Fact {
  id: string;
  type: string;
  text: string;
}

interface Row {
  key: number;
  text: string;
  factIds: string[];
  gap: string | null;
  framing: boolean;
  part: AnswerPart | null;
}

const CLOSEST = 3;
const MAX_FOUND = 8;

/** Facts holding every word typed, in any order. */
function searchFacts(facts: readonly Fact[], query: string): Fact[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return facts.filter((f) => words.every((w) => f.text.toLowerCase().includes(w)));
}

/**
 * Editor for a best answer: every sentence with its proof in words, and one
 * panel that asks what proves the sentence you clicked. Used on the answer's
 * own page and in place under a question. `back` (a path in the app) is where
 * saving returns; without it, the answer's own page.
 */
export function LibraryAnswerEditor({
  entryId,
  sentences,
  facts: savedFacts,
  demo,
  cancelHref,
  back,
}: {
  entryId: string;
  sentences: readonly CitedSentence[];
  facts: readonly Fact[];
  demo: boolean;
  cancelHref: string;
  back?: string;
}) {
  const [facts, setFacts] = useState<readonly Fact[]>(savedFacts);
  const factText = useMemo(() => new Map(facts.map((f) => [f.id, f.text])), [facts]);
  const needsProof = (r: Row) => Boolean(r.text.trim()) && !(r.framing && !r.factIds.length && canBeFraming(r.text)) && (r.gap !== null || !r.factIds.some((id) => factText.has(id)));

  const [rows, setRows] = useState<Row[]>(() =>
    // A fact deleted or unverified since can't be cited any more, so it is dropped here as saving would.
    sentences.map((s, key) => ({ key, text: s.text, factIds: s.factIds.filter((id) => savedFacts.some((f) => f.id === id)), gap: s.gap, framing: s.framing, part: s.part ?? null })),
  );
  const [nextKey, setNextKey] = useState(sentences.length);
  const [openKey, setOpenKey] = useState<number | null>(() => (rows.find(needsProof) ?? rows[0])?.key ?? null);
  const open = rows.find((r) => r.key === openKey) ?? null;
  const waiting = rows.filter(needsProof).length;

  const change = (key: number, patch: Partial<Row>) => setRows((all) => all.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const drop = (key: number) => {
    const at = rows.findIndex((r) => r.key === key);
    const rest = rows.filter((r) => r.key !== key);
    setRows(rest);
    setOpenKey((rest.find(needsProof) ?? rest[Math.min(at, rest.length - 1)])?.key ?? null);
  };
  const add = () => {
    setRows([...rows, { key: nextKey, text: "", factIds: [], gap: null, framing: false, part: null }]);
    setOpenKey(nextKey);
    setNextKey(nextKey + 1);
  };

  return (
    <div className="mb-8 grid items-start gap-6 xl:grid-cols-[3fr_2fr]">
      <Card title="Edit your answer" icon={<PencilLine />} actions={waiting ? <Chip tone="product">{waiting} {waiting === 1 ? "sentence needs" : "sentences need"} proof</Chip> : <Chip tone="people">Every claim has proof</Chip>}>
        <form action={updateLibraryAnswerAction.bind(null, entryId, rows.length)}>
          {back ? <input type="hidden" name="back" value={back} /> : null}
          {rows.map((r, i) => (
            <span key={r.key} hidden>
              <input type="hidden" name={`s${i}_text`} value={r.text} />
              {r.factIds.map((id) => <input key={id} type="hidden" name={`s${i}_facts`} value={id} />)}
              <input type="hidden" name={`s${i}_gap`} value={r.gap ?? ""} />
              {r.framing ? <input type="hidden" name={`s${i}_framing`} value="on" /> : null}
              {r.part ? <input type="hidden" name={`s${i}_part`} value={r.part} /> : null}
            </span>
          ))}
          <p className="mb-4 text-sm text-text">
            Click a sentence to change its words or its proof. Only the <span className="font-bold text-product">amber</span> ones need you.
          </p>
          <ol className="space-y-2">
            {rows.map((r, i) => {
              const amber = needsProof(r);
              const proof = <Proof row={r} needs={amber} factText={factText} />;
              if (r.key === openKey) {
                return (
                  <li key={r.key} className="rounded-lg border-2 border-accent px-4 py-3">
                    <textarea rows={2} value={r.text} onChange={(e) => change(r.key, { text: e.target.value })} className={inputClass} aria-label={`Sentence ${i + 1}`} placeholder="Type the sentence" />
                    {demo ? (
                      <label className="mt-2 flex items-center gap-2 text-xs text-muted">
                        Part of the answer
                        <select value={r.part ?? ""} onChange={(e) => change(r.key, { part: (e.target.value || null) as AnswerPart | null })} className="rounded-md border border-line-2 bg-field px-2 py-1 text-ink">
                          <option value="">Not set</option>
                          {Object.entries(PART_LABELS).map(([p, label]) => <option key={p} value={p}>{label}</option>)}
                        </select>
                      </label>
                    ) : null}
                    {proof}
                  </li>
                );
              }
              return (
                <li key={r.key}>
                  <button
                    type="button"
                    title="Change this sentence or its proof"
                    onClick={() => setOpenKey(r.key)}
                    className={`block w-full rounded-lg border px-4 py-3 text-left hover:border-accent ${amber ? "border-dashed border-product bg-product-soft" : "border-line"}`}
                  >
                    {demo && r.part ? <span className="mr-2 text-xs uppercase tracking-wide text-muted">{PART_LABELS[r.part]}</span> : null}
                    <span className={`text-[15px] ${r.framing && !amber ? "text-muted" : "text-ink"}`}>{r.text || "Empty: dropped when you save"}</span>
                    {proof}
                  </button>
                </li>
              );
            })}
          </ol>
          <div className="mt-3">
            <Button type="button" title="Add a sentence at the end" variant="ghost" icon={<Plus />} onClick={add}>Add a sentence</Button>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-line pt-4">
            <SubmitButton title="Save the answer and check its proof" icon={<Save />} pending="Checking…">Save</SubmitButton>
            <Link href={cancelHref} title="Leave without saving your changes to the answer" className={buttonClass("secondary")}><Undo2 />Cancel</Link>
          </div>
        </form>
      </Card>
      {open ? (
        <ProofPanel
          key={open.key}
          row={open}
          needs={needsProof(open)}
          facts={facts}
          onChange={(patch) => change(open.key, patch)}
          onDrop={() => drop(open.key)}
          onNewFact={(f) => {
            setFacts((all) => [...all, f]);
            change(open.key, { factIds: [...open.factIds, f.id], gap: null, framing: false });
          }}
        />
      ) : null}
    </div>
  );
}

function Proof({ row, needs, factText }: { row: Row; needs: boolean; factText: ReadonlyMap<string, string> }) {
  if (!row.text.trim()) return null;
  return (
    <span className="mt-1.5 flex flex-col gap-1 text-xs">
      {needs ? (
        <span className="flex items-start gap-1 font-bold text-product"><CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden />Needs proof{row.gap ? `: ${row.gap}` : ""}</span>
      ) : null}
      {row.factIds.map((id) => (
        <span key={id} className="flex items-start gap-1 text-people"><Check className="mt-px size-3.5 shrink-0" aria-hidden />{factText.get(id)}</span>
      ))}
      {!needs && !row.factIds.length ? <span className="text-muted">Linking sentence, no proof needed</span> : null}
    </span>
  );
}

/** One question about one sentence: which fact proves it, or does it need none. */
function ProofPanel({
  row,
  needs,
  facts,
  onChange,
  onDrop,
  onNewFact,
}: {
  row: Row;
  needs: boolean;
  facts: readonly Fact[];
  onChange: (patch: Partial<Row>) => void;
  onDrop: () => void;
  onNewFact: (fact: Fact) => void;
}) {
  const [query, setQuery] = useState("");
  const [typed, setTyped] = useState("");
  const [error, setError] = useState("");
  const [saving, startSaving] = useTransition();
  const newFactId = useId();
  // Facts cited when the sentence was opened stay listed, so unticking one doesn't make it vanish.
  const [first] = useState(row.factIds);

  const found = useMemo(() => (query.trim() ? searchFacts(facts, query) : null), [facts, query]);
  const listed = useMemo(() => {
    const pinned = new Set([...first, ...row.factIds]);
    const rest = found ?? findSimilar(row.text, facts, { threshold: 0.1, limit: CLOSEST + pinned.size });
    const more = rest.filter((f) => !pinned.has(f.id)).slice(0, found ? MAX_FOUND : CLOSEST);
    return [...facts.filter((f) => pinned.has(f.id)), ...more];
  }, [facts, first, found, row.factIds, row.text]);

  const tick = (id: string, on: boolean) => onChange({ factIds: on ? [...row.factIds, id] : row.factIds.filter((x) => x !== id), gap: null, framing: false });
  const linking = canBeFraming(row.text);
  const asWritten = row.text.trim();
  const saveFact = (text: string) =>
    startSaving(async () => {
      const result = await addOwnFactAction(text);
      if ("error" in result) {
        setError(result.error);
        return;
      }
      setError("");
      setTyped("");
      onNewFact(result.fact);
    });

  return (
    <Card title="What proves this sentence?" icon={<ShieldCheck />}>
      <p className="border-l-4 border-accent pl-3 text-sm text-ink">{row.text.trim() ? `“${row.text}”` : "Type the sentence first."}</p>
      {needs && row.gap ? <p className="mt-2 text-sm font-bold text-product">Missing: {row.gap}</p> : null}

      {needs && asWritten ? (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button type="button" title="Save this sentence as a verified fact on your profile, so it counts as proven here" icon={<ShieldCheck />} disabled={saving || asWritten.includes("___")} onClick={() => saveFact(asWritten)}>{saving ? "Saving…" : "This is true, save it"}</Button>
          <span className="text-xs text-muted">{asWritten.includes("___") ? "Fill in the blank in the sentence first." : "Goes on your profile right away. Or pick one of these:"}</span>
        </div>
      ) : null}
      {error ? <p role="alert" className="mt-1 text-sm text-danger">{error}</p> : null}

      <h3 className="mt-5 font-bold text-ink">1. Tick a fact that backs it up</h3>
      <p className="text-xs text-muted">{found ? `${found.length} found${found.length > MAX_FOUND ? `, the first ${MAX_FOUND} shown. Type more to narrow it down` : ""}` : "Closest matches from your profile"}</p>
      {listed.length ? (
        <ul className="mt-2 space-y-2">
          {listed.map((f) => (
            <li key={f.id}>
              <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-line-2 px-3 py-2.5 text-sm text-ink hover:bg-surface-2">
                <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={row.factIds.includes(f.id)} onChange={(e) => tick(f.id, e.target.checked)} />
                {f.text}
              </label>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-sm text-muted">{facts.length ? "None close. Search below, or type what is true." : "You have no verified facts yet. Type what is true below."}</p>
      )}
      {facts.length > CLOSEST ? (
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} className={`${inputClass} mt-2`} placeholder={`Search all ${facts.length} verified facts`} aria-label="Search your verified facts" />
      ) : null}
      {needs && row.gap && row.factIds.length ? (
        <div className="mt-2">
          <Button type="button" title="Clear the note: the ticked facts back up everything this sentence says" variant="secondary" icon={<Check />} onClick={() => onChange({ gap: null })}>The ticked facts cover it</Button>
        </div>
      ) : null}

      <h3 className="mt-5 font-bold text-ink"><label htmlFor={newFactId}>2. Or none fit? Type what is true</label></h3>
      <textarea id={newFactId} rows={2} value={typed} onChange={(e) => setTyped(e.target.value)} className={`${inputClass} mt-2`} placeholder="For example, who, when, or the exact figure" />
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <Button type="button" title="Save this as a verified fact on your profile and use it here" variant="secondary" icon={<ShieldCheck />} disabled={!typed.trim() || saving} onClick={() => saveFact(typed)}>{saving ? "Saving…" : "Save as my fact"}</Button>
        <span className="text-xs text-muted">Goes on your profile right away.</span>
      </div>

      <h3 className="mt-5 font-bold text-ink">3. Or it doesn&apos;t need proof</h3>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button type="button" title="Only for short connecting sentences that claim nothing" variant="secondary" icon={<ArrowRight />} disabled={!linking || !row.text.trim() || (row.framing && !needs)} onClick={() => onChange({ framing: true, factIds: [], gap: null })}>It&apos;s a linking sentence</Button>
        <Button type="button" title="Take this sentence out of the answer" variant="danger" icon={<Trash2 />} onClick={onDrop}>Drop the sentence</Button>
      </div>
      <p className="mt-2 text-xs text-muted">
        {linking ? "Linking sentences claim nothing about you, such as “Here is how I did it.”" : "This one has a number or is too long to be a linking sentence, so it needs proof or has to go."}
      </p>
    </Card>
  );
}
