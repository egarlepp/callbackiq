import { createReadStream, promises as fs } from "node:fs";
import { Readable } from "node:stream";
import { appConfig, appRuntime, friendlyError } from "@/lib/app/server";
import { sameOrigin } from "@/lib/app/same-origin";
import { RELEASES } from "@/lib/app/release-notes";
import { createBackup } from "@/lib/backup/backup";

/*
 * Downloads a full backup. The file is written under data/tmp first (it holds
 * only ciphertext), streamed out, then deleted. A POST, so a link prefetch or
 * another site can never start one.
 */

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  if (!sameOrigin(request)) return new Response("Cross-site requests are not allowed.", { status: 403 });
  const runtime = appRuntime();
  if ((await runtime.status()) !== "unlocked") return new Response("The vault is locked.", { status: 401 });

  let backup;
  try {
    backup = await createBackup({
      sqlite: runtime.require().database.sqlite,
      dataDir: appConfig().dataDir,
      appVersion: RELEASES[0]?.version ?? "0.0.0",
    });
  } catch (err) {
    return new Response(`The backup could not be made: ${friendlyError(err)}`, { status: 500 });
  }

  const file = backup.path;
  const size = (await fs.stat(file)).size;
  const input = createReadStream(file);
  // "close" fires after the last byte is read, on error, and when the download is cancelled.
  input.on("close", () => void fs.rm(file, { force: true }).catch(() => undefined));
  const body = Readable.toWeb(input) as unknown as ReadableStream<Uint8Array>;
  return new Response(body, {
    headers: {
      "Content-Type": "application/x-tar",
      "Content-Length": String(size),
      "Content-Disposition": `attachment; filename="${backup.fileName}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
