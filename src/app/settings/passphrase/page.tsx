import { LifeBuoy, LockKeyhole } from "lucide-react";
import { Card, PageHeader } from "@/components/ui";
import { requireUnlocked } from "@/lib/app/server";
import { MIN_PASSPHRASE_LENGTH } from "@/lib/vault";
import { SettingsShell } from "../settings-nav";
import { ChangePassphraseForm } from "./change-form";
import { NewRecoveryKeyForm } from "./recovery-form";

export const dynamic = "force-dynamic";

export default async function PassphraseSettingsPage() {
  await requireUnlocked();
  return (
    <>
      <PageHeader title="Passphrase and recovery key">
        Change the passphrase you unlock with, or replace your recovery key. Your data is not re-encrypted; only the key file
        that opens it changes.
      </PageHeader>
      <SettingsShell current="/settings/passphrase">
        <Card title="Change passphrase" icon={<LockKeyhole />}>
          <div className="space-y-4 text-sm">
            <ul className="list-disc space-y-1 pl-5 text-muted">
              <li>Enter the passphrase you use now. If you forgot it, use your recovery key instead.</li>
              <li>Your recovery key stays the same.</li>
              <li>
                Backups you downloaded before the change still open only with the old passphrase (or the recovery key). Download
                a new backup afterwards if you keep one.
              </li>
              <li>The app stays unlocked. The new passphrase is tried before the change is kept.</li>
            </ul>
            <ChangePassphraseForm minLength={MIN_PASSPHRASE_LENGTH} />
          </div>
        </Card>
        <Card title="New recovery key" icon={<LifeBuoy />}>
          <div className="space-y-4 text-sm">
            <ul className="list-disc space-y-1 pl-5 text-muted">
              <li>Use this if your recovery key may have been seen by someone else, or you lost it.</li>
              <li>The old key stops opening this install at once. Your passphrase stays the same.</li>
              <li>Backups made before now still open with the old recovery key.</li>
            </ul>
            <NewRecoveryKeyForm />
          </div>
        </Card>
      </SettingsShell>
    </>
  );
}
