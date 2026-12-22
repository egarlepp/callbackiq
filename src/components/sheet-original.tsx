import { Download, ExternalLink, FileText } from "lucide-react";
import { Banner, buttonClass, CollapsibleCard } from "@/components/ui";
import { MAX_IMPORT_CHARS } from "@/lib/cheatsheet/import";
import { opensAsFile } from "@/lib/cheatsheet/model";
import type { CheatSheetContent } from "@/lib/db/schema";

const num = (n: number): string => n.toLocaleString("en-US");

/** Whether opening the file in a tab of its own adds something: its scripts run there. */
const isPage = (name: string): boolean => /\.html?$/i.test(name);

/** Opens a sheet's file in its own browser tab. For an HTML page that is where its scripts work, walled off from the app. */
export function OpenInTab({ sheetId, name, variant = "secondary" }: { sheetId: string; name: string; variant?: "primary" | "secondary" }) {
  return (
    <a
      href={`/api/cheat-sheets/${encodeURIComponent(sheetId)}/original${isPage(name) ? "?tab=1" : ""}`}
      target="_blank"
      rel="noopener noreferrer"
      title={isPage(name) ? "Open the file in its own browser tab, where its buttons and scripts work" : "Open the file in its own browser tab"}
      className={buttonClass(variant)}
    >
      <ExternalLink />
      Open in a browser tab
    </a>
  );
}

/**
 * What to know about a sheet brought in from a file: why it is shown as the
 * file and not in the one-page layout, and that its scripts are off here with
 * what that stops. Nothing for a sheet that fits and has no scripts.
 */
export function ImportNotice({ content, hasFile }: { content: CheatSheetContent; hasFile: boolean }) {
  const from = content.imported;
  if (!from) return null;
  const lost = from.lines - from.kept;
  if (lost <= 0 && !from.scripts && !from.fileOnly) return null;
  const [head, detail] = whyFile(content, hasFile);
  return (
    <Banner tone="info">
      <div className="space-y-2">
        {head ? (
          <p>
            <b className="text-ink">{head}</b> {detail}
          </p>
        ) : null}
        {from.scripts ? (
          <p>
            <b className="text-ink">Scripts in this file are switched off here.</b> A script could read what the app shows, so none runs inside it. Buttons,
            search and filter boxes, flash cards and quizzes in the file do nothing in this view, and anything its scripts add does not show.
            {hasFile ? (
              <>
                {" "}
                <b className="text-ink">Open in a browser tab</b> to use them. The file stays in the app and its scripts run in that tab, cut off from your
                data, with internet requests blocked. Scores or progress saved by the page are not kept when you close or reload the tab.
              </>
            ) : null}
          </p>
        ) : null}
      </div>
    </Banner>
  );
}

function whyFile(content: CheatSheetContent, hasFile: boolean): [string, string] {
  const from = content.imported;
  if (!from) return ["", ""];
  const shown = hasFile ? " It is shown as the file you attached, with nothing left out." : "";
  if (from.fileOnly === "no_text") {
    return ["This file has almost no text of its own.", from.scripts ? "Its scripts write the text when a browser opens it, so there is little to read here and no one-page version." : `No one-page version could be made.${shown}`];
  }
  if (from.fileOnly === "long") return ["This sheet is too long for the one-page layout.", `It has ${num(from.chars ?? 0)} characters of text, and the layout reads at most ${num(MAX_IMPORT_CHARS)}.${shown}`];
  const lost = from.lines - from.kept;
  if (lost <= 0) return ["", ""];
  if (opensAsFile(content)) return ["This sheet is too long for the one-page layout.", `Only ${from.kept} of its ${from.lines} lines fit.${shown}`];
  return [`${lost} ${lost === 1 ? "line" : "lines"} did not fit the one-page layout.`, hasFile ? "The file you attached has them all." : ""];
}

/**
 * The file a sheet came from, shown as it was made: HTML in a sandboxed
 * frame (no scripts), PDF in the browser's viewer, anything else as text.
 */
export function SheetOriginal({ sheetId, name, mimeType, open = false }: { sheetId: string; name: string; mimeType: string; open?: boolean }) {
  const src = `/api/cheat-sheets/${encodeURIComponent(sheetId)}/original`;
  return (
    <CollapsibleCard title="Original file" icon={<FileText />} summary={name} open={open}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <p className="min-w-48 flex-1 text-sm text-muted">
          The file as you brought it in.{mimeType === "text/html" ? " Its scripts never run in this view; fonts load from Google Fonts if the sheet uses them." : ""}
        </p>
        <OpenInTab sheetId={sheetId} name={name} />
        <a href={`${src}?download=1`} title={`Save a copy of ${name}`} className={buttonClass("secondary")}>
          <Download />
          Download
        </a>
      </div>
      {/* The browser's PDF viewer will not run in a sandboxed frame; HTML is also sandboxed by the server's policy. */}
      <iframe src={src} title={`Original file: ${name}`} sandbox={mimeType === "application/pdf" ? undefined : ""} className="h-[80vh] w-full rounded-lg border border-line bg-white" />
    </CollapsibleCard>
  );
}
