import { redirect } from "next/navigation";
import { UnlockForm } from "./unlock-form";
import { PageHeader } from "@/components/ui";
import { appConfig, appRuntime } from "@/lib/app/server";

export default async function UnlockPage() {
  const status = await appRuntime().status();
  if (status === "uninitialized") redirect("/setup");
  if (status === "unlocked") redirect("/");
  const minutes = Math.round(appConfig().idleLockMs / 60_000);
  return (
    <div className="mx-auto max-w-xl rounded-xl border border-line bg-surface p-6 sm:p-8">
      <PageHeader title="Unlock" eyebrow="Welcome back">The vault locks itself after {minutes} minutes without activity.</PageHeader>
      <UnlockForm />
    </div>
  );
}
