"use client";

import { FileText, Globe, ImageIcon, RefreshCw, StickyNote, Trash2, type LucideIcon } from "lucide-react";
import { useState } from "react";
import type { PackItemView } from "@/lib/services/company-pack";
import { DocumentReader, fileTypeLabel, linkHost, type ReaderDocument } from "./document-reader";
import { SubmitButton } from "./submit-button";

type FormAction = (form: FormData) => Promise<void>;

const dayFmt = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const sizeOf = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

function iconFor(item: PackItemView): LucideIcon {
  if (item.view === "image") return ImageIcon;
  if (item.kind === "link") return Globe;
  return item.kind === "text" ? StickyNote : FileText;
}

function detailOf(item: PackItemView): string {
  return [
    item.url ? linkHost(item.url) : item.kind === "text" ? "Pasted text" : null,
    fileTypeLabel(item.fileName),
    item.sizeBytes !== null ? sizeOf(item.sizeBytes) : null,
    `added ${dayFmt.format(item.createdAt)}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

/**
 * A company's interview pack: its documents, links and notes as a list, with
 * the one you click opened beside it. Nothing is loaded until it is opened.
 * `readAgain` and `remove` are given only on the company page, where the pack is edited.
 */
export function PackViewer({ items, readAgain, remove }: { items: PackItemView[]; readAgain?: FormAction; remove?: FormAction }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const open = items.find((i) => i.id === openId) ?? null;
  return (
    <div className={open ? "grid gap-4 lg:grid-cols-[16rem_minmax(0,1fr)]" : ""}>
      <ul className={open ? "space-y-2" : "grid gap-2 sm:grid-cols-2 xl:grid-cols-3"}>
        {items.map((item) => {
          const Icon = iconFor(item);
          const isOpen = item.id === openId;
          return (
            <li key={item.id}>
              <button
                type="button"
                title={isOpen ? `Close ${item.title}` : `Open ${item.title} here`}
                aria-expanded={isOpen}
                onClick={() => setOpenId(isOpen ? null : item.id)}
                className={`flex w-full items-start gap-3 rounded-lg border p-3 text-left text-sm transition-colors ${isOpen ? "border-accent bg-accent/10" : "border-line bg-surface hover:border-accent"}`}
              >
                <Icon className="mt-0.5 size-5 shrink-0 text-accent-text" aria-hidden />
                <span className="min-w-0">
                  <span className="block font-bold text-ink [overflow-wrap:anywhere]">{item.title}</span>
                  <span className="block text-xs text-muted">{detailOf(item)}</span>
                  {!item.hasText ? <span className="mt-0.5 block text-xs font-semibold text-product">No text the AI Assessment can read</span> : null}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {open ? <DocumentReader key={open.id} doc={toDocument(open)} actions={<ItemActions item={open} readAgain={readAgain} remove={remove} />} onClose={() => setOpenId(null)} /> : null}
    </div>
  );
}

/** A pack item as the shared reader takes it. */
export function toDocument(item: PackItemView): ReaderDocument {
  return {
    title: item.title,
    view: item.view,
    file: item.fileName !== null ? { name: item.fileName, href: item.href } : null,
    text: item.hasText ? { href: `${item.href}?text=1` } : null,
    markdown: item.kind === "link" || /\.(md|markdown|html?)$/i.test(item.fileName ?? ""),
    link: item.url ? { url: item.url, frameable: item.frameable } : null,
    note: item.readNote,
  };
}

function ItemActions({ item, readAgain, remove }: { item: PackItemView; readAgain?: FormAction; remove?: FormAction }) {
  return (
    <>
      {item.url && readAgain ? (
        <form action={readAgain}>
          <input type="hidden" name="itemId" value={item.id} />
          <SubmitButton title="Read this link again from this computer, such as after the page changed" variant="secondary" icon={<RefreshCw />} pending="Reading…">
            Read again
          </SubmitButton>
        </form>
      ) : null}
      {remove ? (
        <form action={remove}>
          <input type="hidden" name="itemId" value={item.id} />
          <SubmitButton title={`Delete ${item.title} from the interview pack, for every job here`} variant="danger" icon={<Trash2 />} pending="Deleting…">
            Delete
          </SubmitButton>
        </form>
      ) : null}
    </>
  );
}
