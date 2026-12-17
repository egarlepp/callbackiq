import { redirect } from "next/navigation";
import { jobFitHref } from "@/lib/links";

/** A job's description now lives on Jobs › Job Fit with that job picked; old links land there. */
export default async function RoleTargetingPage({ params }: { params: Promise<{ roleId: string }> }) {
  const { roleId } = await params;
  redirect(jobFitHref(roleId));
}
