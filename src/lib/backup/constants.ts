/** Shared by the server and the browser: no Node imports here. */

export const BACKUP_EXTENSION = ".ciqbackup";
/** The word typed to confirm replacing an install that already has data. */
export const RESTORE_CONFIRM_WORD = "REPLACE";

/**
 * Every sealed settings file under <dataDir>/settings, by name without ".json",
 * with what it holds as the restore step names it. A backup copies the whole
 * settings folder, so a file missing here is still backed up; this list is what
 * the restore step can describe, and tests/backup-coverage.test.ts fails when a
 * store writes a settings file that is not listed.
 */
export const SETTINGS_FILES = {
  claude: "AI keys, services and models",
  calendars: "calendar links",
  "calendar-events": "kept calendar events",
  "calendar-hidden": "hidden calendar events",
} as const satisfies Record<string, string>;
export type SettingsFileName = keyof typeof SETTINGS_FILES;

/**
 * What sits in the data folder, and whether a backup carries it. Every top-level
 * name the app writes under <dataDir> must be listed: tests/backup-coverage.test.ts
 * scans the source for data-folder paths and fails on one that is not.
 */
export const DATA_FOLDER_LAYOUT = {
  included: {
    "keyfile.json": "the master key, wrapped by the passphrase and by the recovery key",
    "callbackiq.db": "the whole database: every table, as one consistent encrypted snapshot",
    settings: "sealed settings files (see SETTINGS_FILES)",
    files: "encrypted documents, recordings, photos and job files",
  },
  excluded: {
    models: "speech and voice-separation models: large, downloadable again, and tied to this computer",
    tmp: "temporary work files",
    "pre-restore-*": "data set aside by an earlier restore",
  },
} as const;

/**
 * What a backup's settings entries hold, in SETTINGS_FILES order, from its
 * manifest paths. A settings file this version doesn't know is named
 * "other settings", so nothing in the backup goes unmentioned.
 */
export function settingsInBackup(paths: readonly string[]): string[] {
  const names = paths.flatMap((p) => {
    const m = /^settings\/([a-z0-9-]+)\.json$/.exec(p);
    return m ? [m[1] as string] : [];
  });
  const known = Object.keys(SETTINGS_FILES) as SettingsFileName[];
  const out: string[] = known.filter((k) => names.includes(k)).map((k) => SETTINGS_FILES[k]);
  if (names.some((n) => !(known as string[]).includes(n))) out.push("other settings");
  return out;
}

/** How often an automatic backup can be made, in days. The first is the default. */
export const AUTO_EVERY_DAYS = [1, 3, 7] as const;
/** How many automatic copies can be kept. The first is the default. */
export const AUTO_KEEP = [7, 14, 30] as const;
