import { DatabaseBackup, Download, FileText, History } from "lucide-react";
import { count } from "drizzle-orm";
import { Banner, Button, Card, PageHeader } from "@/components/ui";
import { requireUnlocked } from "@/lib/app/server";
import { aiAnswers, answerLibrary, askQuestions, lessons, stories } from "@/lib/db/schema";
import { listQuestions } from "@/lib/services/bank";
import { SettingsShell } from "../settings-nav";
import { QaExportForm } from "./export-form";
import { RestoreForm } from "./restore-form";

export const dynamic = "force-dynamic";

export default async function BackupSettingsPage({ searchParams }: { searchParams: Promise<{ restored?: string; aside?: string }> }) {
  const sp = await searchParams;
  const ctx = await requireUnlocked();
  const db = ctx.database.db;
  const questions = listQuestions(db).length;
  const tally = (table: typeof answerLibrary | typeof aiAnswers | typeof askQuestions | typeof lessons | typeof stories) =>
    db.select({ n: count() }).from(table).get()?.n ?? 0;
  const counts = {
    questions,
    answers: tally(answerLibrary),
    aiAnswers: tally(aiAnswers),
    askQuestions: tally(askQuestions),
    lessons: tally(lessons),
    stories: tally(stories),
  };
  const aside = sp.aside && /^pre-restore-[\w-]+$/.test(sp.aside) ? sp.aside : null;

  return (
    <>
      <PageHeader title="Backup and export">
        Back up everything to move it to another computer or keep a safe copy, and export your questions and answers to use
        outside the app.
      </PageHeader>
      {sp.restored ? (
        <Banner tone="ok">
          Backup restored and unlocked. From now on, unlock with the backup&apos;s passphrase or recovery key.
          {aside ? (
            <>
              {" "}
              The data that was here before is in <code className="font-mono">data/{aside}</code>. Delete that folder once you are
              sure you don&apos;t need it.
            </>
          ) : null}
        </Banner>
      ) : null}
      <SettingsShell current="/settings/backup">
        <Card title="Back up everything" icon={<DatabaseBackup />}>
          <div className="space-y-4 text-sm">
            <p>
              One file with all your data. Restore it here or on another computer running CallbackIQ.
            </p>
            <ul className="list-disc space-y-1 pl-5">
              <li>
                <strong className="text-ink">The whole database</strong>, every table: jobs, companies and people, interviews and
                rounds, questions with categories and asked-together links, answers and AI drafts, practice and scores, facts,
                stories, lessons, questions to ask, cheat sheets, research, colors, speech and practice settings, and the AI and
                speech run logs. Features added later are covered too, because nothing is picked table by table.
              </li>
              <li>
                <strong className="text-ink">Every stored file</strong>: imported documents and recordings, job files, CVs and your
                profile photo.
              </li>
              <li>
                <strong className="text-ink">Sealed settings</strong>: your Claude key, other AI services and their models,
                calendar links, and the calendar events you kept or hid.
              </li>
            </ul>
            <ul className="list-disc space-y-1 pl-5 text-muted">
              <li>
                The file stays encrypted. It opens only with the passphrase you use now, or your recovery key. If you change your
                passphrase later, older backups still need the old one (Settings, Passphrase).
              </li>
              <li>
                Speech and voice-separation models are not included; install them again on the new computer and pick them in
                Settings, Speech model.
              </li>
              <li>A backup from an older version of the app is brought up to date as it is restored.</li>
              <li>The file size, date and app version can be read without the passphrase; nothing else can.</li>
            </ul>
            <form method="post" action="/api/backup">
              <Button title="Download an encrypted copy of your whole vault" type="submit" icon={<Download aria-hidden />}>
                Download backup
              </Button>
            </form>
          </div>
        </Card>
        <Card title="Restore from a backup" icon={<History />}>
          <p className="mb-4 text-sm">
            Replaces the data in this install with a backup. The current data is moved aside, not deleted.
          </p>
          <RestoreForm replacing />
        </Card>
        <Card title="Export questions, answers and prep" icon={<FileText />}>
          <QaExportForm counts={counts} />
        </Card>
      </SettingsShell>
    </>
  );
}
