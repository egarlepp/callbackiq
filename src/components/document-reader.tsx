"use client";

import { Download, ExternalLink, FileText, Globe, X } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { PlainMarkdown } from "./plain-markdown";
import { buttonClass } from "./ui";
import { linkHost } from "@/lib/links";

/** How a document opens in the page. "html" is someone's own page, which its address must serve sandboxed. "text" shows its readable text; "none" has nothing to show, only `note`. */
export type ReaderView = "pdf" | "image" | "html" | "link" | "text" | "none";

export interface ReaderDocument {
  title: string;
  view: ReaderView;
  /** The file's own name, and where this app serves it (never an outside address). `?download=1` must save it. */
  file?: { name: string; href: string } | null;
  /** The readable text, given here or fetched from this app when the document is opened. */
  text?: { body: string } | { href: string } | null;
  /** Whether the text is Markdown (headings, lists, links); otherwise its line breaks are kept as they are. */
  markdown?: boolean;
  /** For a link: the outside page, and whether its site lets this app show it in a frame (null when not known). */
  link?: { url: string; frameable: boolean | null } | null;
  /** Said when there is no text to show, such as why a link could not be read. */
  note?: string | null;
}

const frameClass = "h-[80vh] w-full rounded-lg border border-line bg-white";

/** "PDF", "MD", "HTML"… from a file's name, or null when it has no extension. */
export function fileTypeLabel(fileName: string | null | undefined): string | null {
  const ext = /\.([a-z0-9]{1,5})$/i.exec(fileName ?? "")?.[1]?.toUpperCase();
  return ext === "MARKDOWN" ? "MD" : ext === "HTM" ? "HTML" : (ext ?? null);
}

/**
 * Shows one document inside the page: a PDF in the browser's viewer, a picture,
 * an HTML file with its scripts switched off,
 * a web page in a sandboxed frame, or readable text. A site that refuses to be
 * framed shows the text saved from it. `actions` adds buttons beside the
 * reader's own, and `below` sits between the buttons and the document. Give it a `key` per document, so each opens afresh.
 */
export function DocumentReader({ doc, actions, below, onClose }: { doc: ReaderDocument; actions?: ReactNode; below?: ReactNode; onClose?: () => void }) {
  const { link, file } = doc;
  // A page the site lets us frame opens as the page; any other link opens as the text saved from it.
  const [mode, setMode] = useState<"page" | "text">(link?.frameable ? "page" : "text");
  return (
    <section aria-label={doc.title} className="min-w-0">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h4 className="min-w-48 flex-1 text-sm font-bold text-ink [overflow-wrap:anywhere]">{doc.title}</h4>
        {doc.view === "link" && link && link.frameable !== false ? (
          <button
            type="button"
            title={mode === "page" ? "Show the text saved from this page" : "Show the live page here; it loads from the site"}
            onClick={() => setMode(mode === "page" ? "text" : "page")}
            className={buttonClass("secondary")}
          >
            {mode === "page" ? <FileText /> : <Globe />}
            {mode === "page" ? "Show text" : "Show page"}
          </button>
        ) : null}
        {link ? (
          <a href={link.url} target="_blank" rel="noopener noreferrer nofollow" title={`Open ${linkHost(link.url)} in a new tab`} className={buttonClass("secondary")}>
            <ExternalLink />
            Open in a new tab
          </a>
        ) : null}
        {file ? (
          <a href={`${file.href}?download=1`} download title={`Save a copy of ${file.name}`} className={buttonClass("secondary")}>
            <Download />
            Download
          </a>
        ) : null}
        {actions}
        {onClose ? (
          <button type="button" title="Close this document" onClick={onClose} className={buttonClass("ghost")}>
            <X />
            Close
          </button>
        ) : null}
      </div>
      {below ? <div className="mb-3 space-y-3 empty:hidden">{below}</div> : null}
      {doc.view === "pdf" && file ? (
        // The browser's PDF viewer will not run in a sandboxed frame.
        <iframe src={file.href} title={doc.title} className={frameClass} />
      ) : doc.view === "html" && file ? (
        <iframe src={file.href} title={doc.title} sandbox="" className={frameClass} />
      ) : doc.view === "image" && file ? (
        // A plain img: Next's image optimizer would keep a decrypted copy on disk.
        <img src={file.href} alt={doc.title} className="max-h-[80vh] max-w-full rounded-lg border border-line bg-white" />
      ) : doc.view === "link" && link && mode === "page" ? (
        <iframe src={link.url} title={doc.title} sandbox="allow-scripts allow-same-origin allow-popups allow-forms" referrerPolicy="no-referrer" className={frameClass} />
      ) : (
        <>
          {doc.view === "link" && link?.frameable === false ? (
            <p className="mb-3 text-sm text-muted">
              {linkHost(link.url)} does not let other apps show its pages{doc.text ? ", so this is the text saved from it" : ""}. Open in a new tab
              shows the page itself.
            </p>
          ) : null}
          {doc.text ? (
            "body" in doc.text ? (
              <TextBody text={doc.text.body} markdown={doc.markdown} />
            ) : (
              <FetchedText href={doc.text.href} markdown={doc.markdown} />
            )
          ) : (
            <p className="rounded-lg border border-dashed border-line-2 p-6 text-sm text-muted">{doc.note ?? "There is no text to show."}</p>
          )}
        </>
      )}
    </section>
  );
}

function TextBody({ text, markdown = false }: { text: string; markdown?: boolean }) {
  return (
    <div className="max-h-[80vh] overflow-y-auto rounded-lg border border-line bg-surface p-5 text-sm">
      {markdown ? <PlainMarkdown markdown={text} /> : <p className="whitespace-pre-wrap text-text">{text}</p>}
    </div>
  );
}

function FetchedText({ href, markdown }: { href: string; markdown?: boolean }) {
  const [state, setState] = useState<{ text: string } | "loading" | "failed">("loading");
  useEffect(() => {
    const stop = new AbortController();
    fetch(href, { cache: "no-store", signal: stop.signal })
      .then(async (r) => setState(r.ok ? { text: await r.text() } : "failed"))
      .catch(() => {
        if (!stop.signal.aborted) setState("failed");
      });
    return () => stop.abort();
  }, [href]);
  if (state === "loading") return <p className="p-6 text-sm text-muted">Loading…</p>;
  if (state === "failed") return <p className="p-6 text-sm text-muted">Could not load the text. If the vault locked itself, unlock it and open this again.</p>;
  return <TextBody text={state.text} markdown={markdown} />;
}
