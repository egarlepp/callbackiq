import { appConfig, appRuntime, friendlyError } from "@/lib/app/server";
import { sameOrigin } from "@/lib/app/same-origin";
import { BackupError, compareMigrations, saveStagedManifest, stageBackup } from "@/lib/backup/backup";

/*
 * Step 1 of a restore: receives the backup file as the raw request body and
 * checks it into a private staging folder under data/tmp. Nothing is
 * decrypted and the current data is not touched. Step 2 (the passphrase or
 * recovery key, and the confirm) is a server action.
 *
 * A route handler rather than a server action, because a backup with
 * recordings is far larger than the server-action body limit.
 */

export const dynamic = "force-dynamic";

const json = (status: number, body: Record<string, unknown>) => Response.json(body, { status });

export async function POST(request: Request): Promise<Response> {
  if (!sameOrigin(request)) return json(403, { error: "Cross-site uploads are not allowed." });
  const runtime = appRuntime();
  if ((await runtime.status()) === "locked") return json(401, { error: new BackupError("LOCKED").message });
  if (!request.body) return json(400, { error: new BackupError("NOT_A_BACKUP").message });

  try {
    const config = appConfig();
    const staged = await stageBackup(config.dataDir, request.body as unknown as AsyncIterable<Uint8Array>);
    await saveStagedManifest(staged);
    const m = staged.manifest;
    return json(200, {
      id: staged.id,
      createdAt: m.createdAt,
      appVersion: m.appVersion,
      files: m.entries.filter((e) => e.path.startsWith("files/")).length,
      bytes: m.entries.reduce((n, e) => n + e.size, 0),
      hasClaudeKey: m.entries.some((e) => e.path === "settings/claude.json"),
      hasCalendars: m.entries.some((e) => e.path === "settings/calendars.json"),
      schema: compareMigrations(m.migrations, config.migrationsDir).status,
    });
  } catch (err) {
    if (err instanceof BackupError) return json(400, { error: err.message });
    return json(500, { error: friendlyError(err) });
  }
}
