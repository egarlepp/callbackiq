import type { PackItemView } from "@/lib/services/company-pack";
import type { ReaderDocument } from "./document-reader";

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
