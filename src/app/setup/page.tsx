import Link from "next/link";
import { redirect } from "next/navigation";
import { SetupForm } from "./setup-form";
import { PageHeader } from "@/components/ui";
import { appRuntime } from "@/lib/app/server";

export default async function SetupPage() {
  const status = await appRuntime().status();
  if (status === "locked") redirect("/unlock");
  return (
    <div className="mx-auto max-w-xl rounded-xl border border-line bg-surface p-6 sm:p-8">
      <PageHeader title="Set up your vault" eyebrow="Welcome to CallbackIQ">
        Everything you import is encrypted on this computer with a key derived from your passphrase. There is no
        account and no password reset: keep the passphrase and the recovery key safe.
      </PageHeader>
      <SetupForm alreadySetUp={status === "unlocked"} />
      {status === "uninitialized" ? (
        <p className="mt-6 text-sm">
          Moving from another computer?{" "}
          <Link href="/restore" className="font-bold text-accent-text underline">
            Restore from a backup
          </Link>{" "}
          instead.
        </p>
      ) : null}
      <p className="mt-6 text-sm">
        New here?{" "}
        <Link href="/guide" className="font-bold text-accent-text underline">
          Read the setup and usage guide
        </Link>{" "}
        first.
      </p>
    </div>
  );
}
