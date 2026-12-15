import { Download, FileText } from "lucide-react";
import { CollapsibleCard } from "@/components/ui";

/**
 * The file a sheet came from, shown as it was made: HTML in a sandboxed
 * frame (no scripts), PDF in the browser's viewer, anything else as text.
 */
export function SheetOriginal({ sheetId, name, mimeType, open = false }: { sheetId: string; name: string; mimeType: string; open?: boolean }) {
  const src = `/api/cheat-sheets/${encodeURIComponent(sheetId)}/original`;
  return (
    <CollapsibleCard title="Original file" icon={<FileText />} summary={name} open={open}>
      <p className="mb-3 text-sm text-muted">
        The file as you brought it in. Scripts in it never run; fonts load from Google Fonts if the sheet uses them.{" "}
        <a href={`${src}?download=1`} className="inline-flex items-center gap-1 font-bold text-accent-text hover:underline">
          <Download className="size-3.5" aria-hidden />
          Download
        </a>
      </p>
      {/* The browser's PDF viewer will not run in a sandboxed frame; HTML is also sandboxed by the server's policy. */}
      <iframe src={src} title={`Original file: ${name}`} sandbox={mimeType === "application/pdf" ? undefined : ""} className="h-[80vh] w-full rounded-lg border border-line bg-white" />
    </CollapsibleCard>
  );
}
