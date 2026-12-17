import { Download, FileDown, ListTree } from "lucide-react";
import { postingFormatOf } from "@/lib/ingest/posting-markdown";
import { organizeJobDescriptionAction } from "@/app/jobs/fit/actions";
import { SubmitButton } from "./submit-button";

/*
 * The posting's downloads (always Markdown, plus the original Word or PDF
 * file when there is one) and, for a posting stored before postings were
 * organized, the button that organizes it.
 */
export function PostingActions({
  roleId,
  originalName,
  originalHref,
  needsOrganizing,
  returnTo,
}: {
  roleId: string;
  originalName: string | null;
  originalHref: string | null;
  needsOrganizing: boolean;
  returnTo: "fit" | "job";
}) {
  const format = postingFormatOf(originalName);
  const showOriginal = originalHref && (format === "docx" || format === "pdf");
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
      {needsOrganizing ? (
        <form action={organizeJobDescriptionAction.bind(null, roleId, returnTo)}>
          <SubmitButton
            variant="secondary"
            icon={<ListTree />}
            pending="Organizing…"
            title="Adds headings, bullets and bold lead-ins to this posting on your computer (no AI), without changing its wording"
          >
            Organize as Markdown
          </SubmitButton>
        </form>
      ) : null}
      <a
        href={`/api/jobs/${roleId}/job-description`}
        download
        title="Download the job description as a Markdown (.md) file"
        className="inline-flex items-center gap-1.5 font-bold text-accent-text hover:underline"
      >
        <Download className="size-4" aria-hidden />
        Download .md
      </a>
      {showOriginal ? (
        <a
          href={originalHref}
          download
          title={`Download the file you added, ${originalName}`}
          className="inline-flex items-center gap-1.5 text-muted hover:text-accent-text hover:underline"
        >
          <FileDown className="size-4" aria-hidden />
          Original {format === "docx" ? ".docx" : ".pdf"}
        </a>
      ) : null}
    </div>
  );
}
