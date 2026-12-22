import { AudioLines, Database, FileText, FolderOpen, HardDrive, Package, PieChart } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { CopyButton } from "@/components/copy-button";
import { Card, MetricCard, PageHeader, tableClass, tableWrapClass, tdClass, thClass } from "@/components/ui";
import { appConfig, requireUnlocked } from "@/lib/app/server";
import { formatBytes } from "@/lib/format-bytes";
import { listSpeechModels } from "@/lib/services/settings";
import { dataUsage, freeSpace, modelsElsewhere, recentProgramUsage, STORAGE_KINDS, type DataUsage, type StorageKind } from "@/lib/services/storage";
import { SOURCE_LABELS } from "@/lib/speech/catalog";
import { SettingsShell } from "../settings-nav";

export const dynamic = "force-dynamic";

const KIND_TEXT: Record<StorageKind, { label: string; hint: string; backedUp: boolean; always?: boolean }> = {
  database: { label: "Database", hint: "Jobs, questions, answers, transcripts' text, scores and everything else you type", backedUp: true, always: true },
  documents: { label: "Documents", hint: "Imported documents, CVs, job files, company packs and cheat sheet files", backedUp: true, always: true },
  pictures: { label: "Pictures", hint: "Your profile photo and pictures you added", backedUp: true },
  interviewAudio: { label: "Interview recordings", hint: "Recordings you imported", backedUp: true, always: true },
  practiceAudio: { label: "Practice recordings", hint: "Your spoken practice answers", backedUp: true, always: true },
  unlinked: { label: "Unlinked files", hint: "Encrypted files the database no longer lists", backedUp: true },
  settings: { label: "Keys and settings", hint: "The locked key file, AI keys and calendar links", backedUp: true },
  models: { label: "Speech models", hint: "Downloaded by CallbackIQ; can be downloaded again", backedUp: false },
  aside: { label: "Set aside by a restore", hint: "The data a restore replaced (pre-restore folders). Delete the folder once you don't need it", backedUp: false },
  temporary: { label: "Temporary files", hint: "Work files, cleared by the app", backedUp: false },
  other: { label: "Other files", hint: "Files in the data folder that CallbackIQ doesn't use", backedUp: false },
};

const files = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "file" : "files"}`;

function PathRow({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line py-3 first:border-t-0 first:pt-0 last:pb-0">
      <div className="min-w-0 flex-1">
        <div className="text-sm font-bold text-ink">{label}</div>
        <code className="block font-mono text-[13px] break-all text-text">{value}</code>
        <div className="text-xs text-muted">{note}</div>
      </div>
      <CopyButton text={value} label="Copy path" />
    </div>
  );
}

function Breakdown({ usage }: { usage: DataUsage }) {
  const shown = STORAGE_KINDS.filter((k) => KIND_TEXT[k].always || usage.kinds[k].files > 0).sort(
    (a, b) => usage.kinds[b].bytes - usage.kinds[a].bytes,
  );
  return (
    <div className={tableWrapClass}>
      <table className={tableClass}>
        <thead>
          <tr>
            <th className={thClass}>What</th>
            <th className={`${thClass} text-right`}>Files</th>
            <th className={`${thClass} text-right`}>Size</th>
            <th className={thClass}>Share</th>
            <th className={thClass}>In a backup</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((k) => {
            const { bytes, files: n } = usage.kinds[k];
            const share = usage.total.bytes ? (bytes / usage.total.bytes) * 100 : 0;
            return (
              <tr key={k}>
                <td className={tdClass}>
                  <div className="font-semibold text-ink">{KIND_TEXT[k].label}</div>
                  <div className="text-xs text-muted">{KIND_TEXT[k].hint}</div>
                </td>
                <td className={`${tdClass} text-right tabular-nums`}>{n.toLocaleString("en-US")}</td>
                <td className={`${tdClass} text-right font-semibold whitespace-nowrap tabular-nums`}>{formatBytes(bytes)}</td>
                <td className={tdClass}>
                  <div className="flex items-center gap-2">
                    <div className="h-2 w-24 shrink-0 overflow-hidden rounded-full bg-line" aria-hidden>
                      <div className="h-full rounded-full bg-accent" style={{ width: `${share}%` }} />
                    </div>
                    <span className="text-xs text-muted tabular-nums">{share > 0 && share < 1 ? "<1" : Math.round(share)}%</span>
                  </div>
                </td>
                <td className={tdClass}>{KIND_TEXT[k].backedUp ? "Yes" : "No"}</td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr className="border-t-2 border-line font-bold text-ink">
            <td className={tdClass}>Total</td>
            <td className={`${tdClass} text-right tabular-nums`}>{usage.total.files.toLocaleString("en-US")}</td>
            <td className={`${tdClass} text-right whitespace-nowrap tabular-nums`}>{formatBytes(usage.total.bytes)}</td>
            <td className={tdClass} colSpan={2} />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

/** Measured apart from the rest: the packages are tens of thousands of files, which can take several seconds. */
async function ProgramSize({ appDir, dataDir }: { appDir: string; dataDir: string }) {
  const p = await recentProgramUsage(appDir, dataDir);
  const rows = [
    ["Installed packages (node_modules)", p.packages],
    ["Build cache (.next)", p.buildCache],
    ["Code, docs and Git history", p.rest],
  ] as const;
  return (
    <dl className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-2 text-sm">
      {rows.map(([label, bytes]) => (
        <div key={label} className="contents">
          <dt>{label}</dt>
          <dd className="text-right tabular-nums">{formatBytes(bytes)}</dd>
        </div>
      ))}
      <dt className="font-bold text-ink">Total</dt>
      <dd className="text-right font-bold text-ink tabular-nums">{formatBytes(p.total)}</dd>
    </dl>
  );
}

export default async function StorageSettingsPage() {
  const ctx = await requireUnlocked();
  const config = appConfig();
  const appDir = process.cwd();
  const [usage, free, models] = await Promise.all([
    dataUsage(ctx.database.db, config.dataDir),
    freeSpace(config.dataDir),
    listSpeechModels(config.speech),
  ]);
  const elsewhere = modelsElsewhere(models, config.dataDir);
  const { database, documents, pictures, interviewAudio, practiceAudio } = usage.kinds;

  return (
    <>
      <PageHeader title="Storage">
        How much space CallbackIQ uses on this computer, and the folders it uses. Your data is measured each time you open
        this page.
      </PageHeader>
      <SettingsShell current="/settings/storage">
        <div className="grid grid-cols-[repeat(auto-fit,minmax(190px,1fr))] gap-3">
          <MetricCard
            label="Your data"
            value={formatBytes(usage.total.bytes)}
            detail={free === null ? files(usage.total.files) : `${formatBytes(free)} free on this drive`}
            icon={<HardDrive />}
            title="Everything in the data folder"
          />
          <MetricCard label="Database" value={formatBytes(database.bytes)} icon={<Database />} title="The encrypted database file" />
          <MetricCard
            label="Documents and pictures"
            value={formatBytes(documents.bytes + pictures.bytes)}
            detail={files(documents.files + pictures.files)}
            icon={<FileText />}
          />
          <MetricCard
            label="Audio"
            value={formatBytes(interviewAudio.bytes + practiceAudio.bytes)}
            detail={files(interviewAudio.files + practiceAudio.files)}
            icon={<AudioLines />}
            title="Interview and practice recordings"
          />
        </div>

        <Card title="Where it is" icon={<FolderOpen />}>
          <PathRow label="App folder" value={appDir} note="The program itself, where you run npm run dev" />
          <PathRow
            label="Data folder"
            value={config.dataDir}
            note="All your data, encrypted. Set CALLBACKIQ_DATA_DIR in .env.local to use another folder"
          />
          <PathRow label="Database" value={config.databasePath} note="Encrypted; other database tools can't open it" />
          <PathRow label="Documents and audio" value={ctx.files.dir} note="Encrypted, with random names; open them in the app instead" />
        </Card>

        <Card title="What takes up your data folder" icon={<PieChart />}>
          <Breakdown usage={usage} />
          <p className="mt-3 text-sm text-muted">
            To keep a copy, use{" "}
            <Link href="/settings/backup" className="font-semibold text-accent-text hover:underline">
              Backup and export
            </Link>{" "}
            rather than copying the folder while the app is running.
          </p>
        </Card>

        {elsewhere.length ? (
          <Card title="Speech models kept elsewhere" icon={<AudioLines />}>
            <p className="mb-3 text-sm">
              CallbackIQ can use these, but they belong to other apps or folders, so they are not counted above.
            </p>
            <ul className="space-y-3 text-sm">
              {elsewhere.map((m) => (
                <li key={m.path} className="flex flex-wrap items-baseline justify-between gap-x-4">
                  <div className="min-w-0 flex-1">
                    <span className="font-semibold text-ink">{m.label}</span> <span className="text-muted">({SOURCE_LABELS[m.source]})</span>
                    <code className="block font-mono text-xs break-all text-muted">{m.path}</code>
                  </div>
                  <span className="font-semibold tabular-nums">{formatBytes(m.sizeBytes)}</span>
                </li>
              ))}
            </ul>
          </Card>
        ) : null}

        <Card title="The app itself" icon={<Package />}>
          <p className="mb-3 text-sm">
            The program files in the app folder, without your data. The packages and build cache can be rebuilt at
            any time. Measured at most every ten minutes.
          </p>
          <Suspense fallback={<p className="text-sm text-muted">Measuring. This can take a few seconds.</p>}>
            <ProgramSize appDir={appDir} dataDir={config.dataDir} />
          </Suspense>
        </Card>
      </SettingsShell>
    </>
  );
}
