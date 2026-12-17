import { redirect } from "next/navigation";
import { jobFitHref } from "@/lib/links";

/** Job descriptions now live on Jobs › Job Fit; old links land there. */
export default async function TargetingPage({ searchParams }: { searchParams: Promise<{ job?: string }> }) {
  const { job } = await searchParams;
  redirect(job ? jobFitHref(job) : "/jobs?tab=fit&add=1");
}
