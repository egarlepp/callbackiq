import { appRuntime } from "@/lib/app/server";
import { sameOrigin } from "@/lib/app/same-origin";
import { localIsoDate } from "@/lib/jobs/calendar";
import { auditCsv, jobAudit, parseAuditFilter } from "@/lib/services/job-activity";
import { getJob } from "@/lib/services/jobs";

/*
 * Exports one job's audit trail as CSV, decrypted in memory and served only to
 * this app's own pages. The trail holds no notes, answers, pay or cover
 * letter text.
 */

export const dynamic = "force-dynamic";

const fileSafe = (value: string) =>
  value
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "job";

export async function GET(request: Request, { params }: { params: Promise<{ roleId: string }> }): Promise<Response> {
  if (!sameOrigin(request)) return new Response("Cross-site requests are not allowed.", { status: 403 });
  const { roleId } = await params;
  const runtime = appRuntime();
  if ((await runtime.status()) !== "unlocked") return new Response("The vault is locked.", { status: 401 });
  const { db } = runtime.require().database;
  const job = getJob(db, roleId);
  if (!job) return new Response("Not found.", { status: 404 });
  const filter = parseAuditFilter(new URL(request.url).searchParams.get("kind"));
  const name = `${fileSafe(job.company ? `${job.company} ${job.title}` : job.title)}-audit-${localIsoDate(new Date())}.csv`;
  return new Response(auditCsv(jobAudit(db, job.id, filter)), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
