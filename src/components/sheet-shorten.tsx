import { Scissors } from "lucide-react";
import Link from "next/link";
import { shortenSheetAction } from "@/app/cheat-sheets/actions";
import { SubmitButton } from "@/components/submit-button";
import { Card } from "@/components/ui";
import { MAX_SHORTEN_INPUT_CHARS } from "@/lib/ai/cheat-sheet";
import { aiForTasks, aiLastRun } from "@/lib/app/server";
import { shortenCostNote, shortenRunKey } from "@/lib/cheatsheet/shorten";

const num = (n: number): string => n.toLocaleString("en-US");

/**
 * The choice beside opening a long sheet as its file: have the AI cut it to
 * one page. Says what is lost, what is sent and the rough cost before it runs.
 */
export async function ShortenSheet({ sheetId, size, lines }: { sheetId: string; size: { chars: number; tooLong: boolean }; lines: number }) {
  const ai = (await aiForTasks(["sheet-shorten"]))["sheet-shorten"];
  return (
    <Card title="Or shorten it to one page with AI" icon={<Scissors />} id="shorten">
      <div className="space-y-3 text-sm text-muted">
        <p>The AI picks the most useful lines and tightens them into a one-page sheet you can read here, edit and print. Before you run it:</p>
        <ul className="list-disc space-y-1.5 pl-5">
          <li>
            <b className="text-ink">Most of the sheet is left out.</b> {num(lines)} lines become about a page, and the AI chooses which. It is told to add
            nothing, and a line with a figure your file does not have is dropped, but check it against the file before you rely on it.
          </li>
          <li>
            <b className="text-ink">Your file is kept.</b> It stays with the sheet, opens in a browser tab as now, and Undo last change brings this view back.
          </li>
          <li>
            <b className="text-ink">Buttons, quizzes and pictures do not carry over.</b> Only the text is used.
          </li>
          <li>
            <b className="text-ink">What is sent:</b> the sheet&apos;s text ({num(size.chars)} characters) and the addresses of its links,{" "}
            {ai.runs === "local" ? `to ${ai.name}, on this computer` : `to ${ai.name}`}. Scripts and pictures are taken out first.
          </li>
          <li>
            <b className="text-ink">Cost:</b> {shortenCostNote(ai, size.chars)}
          </li>
        </ul>
        {size.tooLong ? (
          <p>This sheet is over the {num(MAX_SHORTEN_INPUT_CHARS)} characters that can be shortened at once, so only the file view is available.</p>
        ) : (
          <form action={shortenSheetAction.bind(null, sheetId)} className="flex flex-wrap items-center gap-3">
            <SubmitButton
              lastRun={aiLastRun(shortenRunKey(sheetId))}
              title={`Send the sheet's text to ${ai.name} and save the one-page version it writes. Your file is kept`}
              icon={<Scissors />}
              disabled={!ai.ready}
              pending="Shortening… about a minute"
            >
              Shorten to one page
            </SubmitButton>
            {ai.ready ? null : (
              <span>
                Connect an AI service in{" "}
                <Link href="/settings" className="font-bold text-accent-text hover:underline">
                  Settings
                </Link>{" "}
                to use this.
              </span>
            )}
          </form>
        )}
      </div>
    </Card>
  );
}
