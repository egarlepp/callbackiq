import { redirect } from "next/navigation";

/** AI usage moved into Settings, AI models, as its Usage tab; old links and bookmarks keep their filters. */
export default async function UsageSettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const p = new URLSearchParams({ tab: "usage" });
  for (const key of ["month", "feature", "uSort", "uDir", "page", "saved", "error"]) {
    const v = sp[key];
    if (typeof v === "string") p.set(key, v);
  }
  redirect(`/settings?${p.toString()}`);
}
