import { appRuntime } from "@/lib/app/server";
import { sameOrigin } from "@/lib/app/same-origin";
import { localIsoDate } from "@/lib/jobs/calendar";
import { parseUsageFilter, parseUsageSort, usageCsv } from "@/lib/services/claude-usage";

/*
 * Downloads the Claude usage log as CSV, with the page's month, feature and
 * sort. The log holds token counts and estimated costs only, no prompt or
 * answer text. A POST, so a prefetch or another site can't start it.
 */

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  if (!sameOrigin(request)) return new Response("Cross-site requests are not allowed.", { status: 403 });
  const runtime = appRuntime();
  if ((await runtime.status()) !== "unlocked") return new Response("The vault is locked.", { status: 401 });

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return new Response("The request could not be read.", { status: 400 });
  }
  const text = (k: string) => {
    const v = form.get(k);
    return typeof v === "string" ? v : undefined;
  };
  const filter = parseUsageFilter({ month: text("month"), feature: text("feature") });
  const sort = parseUsageSort(text("sort"), text("dir"));
  const body = usageCsv(runtime.require().database.db, filter, sort);
  const scope = [filter.month ?? "all-time", filter.feature].filter(Boolean).join("-");
  return new Response(body, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="callbackiq-claude-usage-${scope}-${localIsoDate(new Date())}.csv"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
