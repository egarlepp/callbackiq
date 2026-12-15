import Link from "next/link";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { appRuntime } from "@/lib/app/server";
import { RestoreForm } from "../settings/backup/restore-form";

export const dynamic = "force-dynamic";

/** Restore on a new install, before any vault exists. An install with data restores from Settings. */
export default async function RestorePage() {
  const status = await appRuntime().status();
  if (status === "unlocked") redirect("/settings/backup");
  return (
    <div className="mx-auto max-w-xl rounded-xl border border-line bg-surface p-6 sm:p-8">
      <PageHeader title="Restore from a backup" eyebrow="Moving to this computer">
        Choose a backup made with Download backup in Settings, then enter the passphrase or recovery key that was in use when it
        was made.
      </PageHeader>
      {status === "locked" ? (
        <p className="text-sm">
          This install already has data. <Link href="/unlock" className="font-bold text-accent-text underline">Unlock it</Link>,
          then restore from Settings, Backup and export.
        </p>
      ) : (
        <RestoreForm replacing={false} />
      )}
      <p className="mt-6 text-sm">
        Starting fresh instead? <Link href="/setup" className="font-bold text-accent-text underline">Set up a new vault</Link>.
      </p>
    </div>
  );
}
