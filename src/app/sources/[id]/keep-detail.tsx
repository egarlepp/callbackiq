"use client";

import { Contact, Save, X } from "lucide-react";
import { useState, useTransition } from "react";
import { buttonClass, inputClass, selectClass } from "@/components/ui";
import { PERSON_DETAIL_KINDS, PERSON_DETAIL_LABELS, isPersonDetailKind, type PersonDetailKind } from "@/lib/people/detail-kinds";
import { savePartDetailAction } from "./person-actions";

const clip = (s: string, n: number) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/**
 * "Keep about them" on one part of Who said what: saves what this person said
 * about themselves as a detail on their card, by hand. The words of the part
 * are kept as the quote; the line is the user's to write.
 */
export function KeepDetail({
  docId,
  text,
  atMs,
  people,
  defaultPersonId,
}: {
  docId: string;
  text: string;
  atMs: number | null;
  people: readonly { id: string; name: string }[];
  defaultPersonId: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [person, setPerson] = useState(defaultPersonId ?? "");
  const [kind, setKind] = useState<PersonDetailKind>("background");
  const [detail, setDetail] = useState("");
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  if (!open) {
    return (
      <span className="ml-2 inline-flex items-center gap-2 align-middle">
        <button
          type="button"
          title="Keep something this person said about themselves on their card in the company's people"
          onClick={() => {
            setOpen(true);
            setNote(null);
            setDetail(clip(text, 200));
          }}
          className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-2 py-0.5 text-xs font-semibold text-ink hover:border-accent"
        >
          <Contact className="size-3" aria-hidden />
          Keep about them
        </button>
        {note ? <span className={`text-xs font-semibold ${note.ok ? "text-people" : "text-danger"}`}>{note.text}</span> : null}
      </span>
    );
  }

  const save = () =>
    start(async () => {
      const res = await savePartDetailAction(docId, { interviewerId: person, kind, detail, quote: text, atMs });
      if (!res.ok) {
        setNote({ ok: false, text: res.error });
        return;
      }
      const who = people.find((p) => p.id === person)?.name ?? "them";
      setNote({ ok: true, text: res.added ? `Kept on ${who}'s card.` : `Already on ${who}'s card.` });
      setOpen(false);
    });

  return (
    <div className="mt-1 mb-2 rounded-lg border border-accent bg-surface-2 p-3">
      <p className="text-xs font-semibold text-muted">Keep something they said about themselves</p>
      <div className="mt-2 grid gap-2 md:grid-cols-[12rem_10rem_minmax(0,1fr)]">
        <label className="block text-xs font-semibold text-muted">
          Who
          <select value={person} onChange={(e) => setPerson(e.target.value)} className={`${selectClass} mt-1 w-full`} title="The person this is about">
            <option value="">Choose a person…</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-xs font-semibold text-muted">
          Kind
          <select
            value={kind}
            onChange={(e) => isPersonDetailKind(e.target.value) && setKind(e.target.value)}
            className={`${selectClass} mt-1 w-full`}
            title="What kind of detail this is"
          >
            {PERSON_DETAIL_KINDS.map((k) => (
              <option key={k} value={k}>
                {PERSON_DETAIL_LABELS[k]}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-xs font-semibold text-muted">
          In one line
          <input value={detail} onChange={(e) => setDetail(e.target.value)} maxLength={400} className={`${inputClass} mt-1 w-full`} placeholder="Such as: Training for a marathon in October" />
        </label>
      </div>
      {note && !note.ok ? <p className="mt-2 text-xs font-semibold text-danger">{note.text}</p> : null}
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" title="Keep this line on the person's card" disabled={!person || !detail.trim() || pending} onClick={save} className={buttonClass("primary")}>
          <Save aria-hidden />
          {pending ? "Keeping…" : "Keep on their card"}
        </button>
        <button type="button" title="Close without keeping anything" onClick={() => setOpen(false)} className={buttonClass("ghost")}>
          <X aria-hidden />
          Cancel
        </button>
      </div>
    </div>
  );
}
