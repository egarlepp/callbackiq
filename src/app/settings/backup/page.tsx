import { DatabaseBackup, Download, FileText, History } from "lucide-react";
import { count } from "drizzle-orm";
import { Banner, Button, Card, PageHeader } from "@/components/ui";
import { requireUnlocked } from "@/lib/app/server";
import { answerLibrary } from "@/lib/db/schema";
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
  const answers = db.select({ n: count() }).from(answerLibrary).get()?.n ?? 0;
  const aside = sp.aside && /^pre-restore-[\w-]+$/.test(sp.aside) ? sp.aside : null;

  return (
    <>
      <PageHeader title="Backup and export" eyebrow="Settings">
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
              One file with all your data: the database (jobs, questions, answers, facts, scores), every imported document and
              recording, and your Claude API and calendar settings. Restore it here or on another computer running CallbackIQ.
            </p>
            <ul className="list-disc space-y-1 pl-5">
              <li>
                The file stays encrypted. It opens only with the passphrase you use now, or your recovery key. If you change your
                passphrase later, older backups still need the old one.
              </li>
              <li>Speech models are not included; install them again on the new computer.</li>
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
        <Card title="Export questions and answers" icon={<FileText />}>
          <QaExportForm questions={questions} answers={answers} />
        </Card>
      </SettingsShell>
    </>
  );
}
