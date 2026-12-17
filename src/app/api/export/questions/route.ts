import { appRuntime } from "@/lib/app/server";
import { sameOrigin } from "@/lib/app/same-origin";
import { localIsoDate } from "@/lib/jobs/calendar";
import { collectQaExport, QA_FORMATS, renderQaExport } from "@/lib/services/qa-export";

/*
 * Exports questions and answers as a plain, unencrypted file. The form must
 * carry the confirm box, so the file never leaves the vault without the user
 * having read the warning. A POST, so a prefetch or another site can't start it.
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
  if (form.get("confirm") !== "on") {
    return new Response("Tick the box to confirm that the file will not be encrypted.", { status: 400 });
  }
  const formatRaw = form.get("format");
  const format = QA_FORMATS.find((f) => f === formatRaw);
  if (!format) return new Response("Choose Markdown, CSV or JSON.", { status: 400 });

  const ticked = (name: string) => form.get(name) === "on";
  const data = collectQaExport(runtime.require().database.db, {
    format,
    includePractice: ticked("includePractice"),
    answeredOnly: ticked("answeredOnly"),
    includeAi: ticked("includeAi"),
    includeAskQuestions: ticked("includeAskQuestions"),
    includeLessons: ticked("includeLessons"),
    includeStories: ticked("includeStories"),
  });
  const now = new Date();
  const out = renderQaExport(data, format, now);
  const body = typeof out.body === "string" ? out.body : new Blob([out.body as Uint8Array<ArrayBuffer>]);
  return new Response(body, {
    headers: {
      "Content-Type": out.contentType,
      "Content-Disposition": `attachment; filename="callbackiq-questions-${localIsoDate(now)}.${out.extension}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
