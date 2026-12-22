import { FolderGit2, Link2, Sparkles } from "lucide-react";
import { aiLastRun } from "@/lib/app/server";
import { importWebProfileAction } from "./actions";
import { SubmitButton } from "@/components/submit-button";

/**
 * Reads the GitHub profile and portfolio saved on the Profile card. Each button reads one public page on this
 * computer and sends its text to Claude, which pulls out facts for you to verify. Nothing happens on its own.
 */
export function WebLinksImport({ githubUrl, portfolioUrl, hasKey }: { githubUrl: string | null; portfolioUrl: string | null; hasKey: boolean }) {
  const rows = [
    {
      source: "github" as const,
      label: "GitHub",
      icon: <FolderGit2 className="size-4 text-accent-text" aria-hidden />,
      url: githubUrl,
      reads: "Your public profile, the repositories you own (not forks) and the READMEs of the top four by stars.",
      button: "Read GitHub",
      title: "Read your public GitHub profile and repositories; the AI pulls out facts for you to verify (uses your AI service)",
    },
    {
      source: "portfolio" as const,
      label: "Portfolio",
      icon: <Link2 className="size-4 text-accent-text" aria-hidden />,
      url: portfolioUrl,
      reads: "The one page at that address. Links on it are not followed.",
      button: "Read portfolio",
      title: "Read your portfolio page; the AI pulls out facts for you to verify (uses your AI service)",
    },
  ];
  return (
    <div className="space-y-4 text-sm">
      {rows.map((r) => (
        <div key={r.source} className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4 last:border-0 last:pb-0">
          <div className="min-w-0 space-y-0.5">
            <p className="flex items-center gap-1.5 font-bold text-ink">
              {r.icon}
              {r.label}
            </p>
            {r.url ? (
              <a href={r.url} target="_blank" rel="noopener noreferrer" title={`Open ${r.url} in a new tab`} className="break-all text-accent-text hover:underline">
                {r.url}
              </a>
            ) : (
              <p className="text-muted">
                No link yet. Add it with{" "}
                <a href="#edit-profile" title="Open the edit fields in the Profile card" className="font-bold text-accent-text underline">
                  Edit profile
                </a>
                .
              </p>
            )}
            <p className="text-xs text-muted">{r.reads}</p>
          </div>
          <form action={importWebProfileAction.bind(null, r.source)}>
            <SubmitButton
              lastRun={aiLastRun(`web-profile-facts:${r.source}`)}
              title={r.title}
              variant="secondary"
              icon={<Sparkles />}
              pending="Reading…"
              disabled={!r.url || !hasKey}
            >
              {r.button}
            </SubmitButton>
          </form>
        </div>
      ))}
      {!hasKey ? <p className="text-danger">Reading these needs an AI service, set up in Settings.</p> : null}
      <p className="text-xs text-muted">
        Only public pages are read, straight from this computer, when you press a button; private addresses are refused. The text is saved
        under Imports, encrypted, and sent to the AI, which is told to treat it as data. Every fact lands unverified, with look-alikes flagged.
      </p>
    </div>
  );
}
