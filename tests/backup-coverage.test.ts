import { createReadStream, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { promises as fs } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { lookFromCookies, lookToCookies } from "@/lib/app/look-cookies";
import { AppRuntime } from "@/lib/app/runtime";
import { createBackup, DATA_ITEMS, saveStagedManifest, stageBackup } from "@/lib/backup/backup";
import { DATA_FOLDER_LAYOUT, SETTINGS_FILES, settingsInBackup } from "@/lib/backup/constants";
import { readTar } from "@/lib/backup/tar";
import { BRAND_COOKIE, BRAND_PRESETS, CARD_BARS_COOKIE } from "@/lib/brand-colors";
import { loadConfig } from "@/lib/config";
import {
  aiAnswers,
  askedBack,
  askQuestions,
  claudeUsage,
  companies,
  interviewers,
  interviewRounds,
  lessons,
  personDetails,
  questions,
  roles,
  speechRuns,
  stories,
  workCategories,
} from "@/lib/db/schema";
import { BACKUP_ONLY_TABLES, QA_EXPORT_TABLES } from "@/lib/services/qa-export";
import { getLook, saveLook } from "@/lib/services/settings";
import { THEME_COOKIE } from "@/lib/theme";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

/*
 * Guards that keep new features from silently falling out of backups and
 * exports. When one fails after you add a table, a data folder or a settings
 * file, list it where the message says: that is the decision these tests force.
 */

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx)$/.test(e.name) ? [full] : [];
  });
}

const SOURCES = sourceFiles(path.resolve("src")).map((file) => ({ file, text: readFileSync(file, "utf8") }));

function tableNames(runtime: AppRuntime): string[] {
  return (
    runtime
      .require()
      .database.sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all() as { name: string }[]
  ).map((r) => r.name);
}

function rowCounts(runtime: AppRuntime): Record<string, number> {
  const sqlite = runtime.require().database.sqlite;
  return Object.fromEntries(tableNames(runtime).map((t) => [t, (sqlite.prepare(`SELECT count(*) AS n FROM "${t}"`).get() as { n: number }).n]));
}

describe("every table is accounted for", () => {
  let tmp: { dir: string; cleanup: () => void };
  let runtime: AppRuntime;
  beforeEach(async () => {
    tmp = makeTempDir();
    runtime = new AppRuntime(loadConfig({ CALLBACKIQ_DATA_DIR: tmp.dir }));
    await runtime.setup(PASSPHRASE, FAST_KDF);
  });
  afterEach(() => {
    runtime.lock();
    tmp.cleanup();
  });

  it("lists each table in the Q&A export or in BACKUP_ONLY_TABLES with a reason (src/lib/services/qa-export.ts)", () => {
    const listed = new Set<string>([...QA_EXPORT_TABLES, ...Object.keys(BACKUP_ONLY_TABLES)]);
    const missing = tableNames(runtime).filter((t) => !listed.has(t));
    expect(missing, "New tables: add each to QA_EXPORT_TABLES or BACKUP_ONLY_TABLES").toEqual([]);
    const stale = [...listed].filter((t) => !tableNames(runtime).includes(t));
    expect(stale, "Listed tables that no longer exist").toEqual([]);
    expect(QA_EXPORT_TABLES.filter((t) => t in BACKUP_ONLY_TABLES)).toEqual([]);
  });
});

describe("every data folder entry is accounted for", () => {
  it("lists each name the app writes under the data folder in DATA_FOLDER_LAYOUT (src/lib/backup/constants.ts)", () => {
    const known = new Set([...Object.keys(DATA_FOLDER_LAYOUT.included), ...Object.keys(DATA_FOLDER_LAYOUT.excluded)]);
    const constants: Record<string, string> = { KEYFILE_NAME: "keyfile.json" };
    const found: { file: string; name: string }[] = [];
    // backup.ts moves the whole layout around by variable; it is checked against DATA_ITEMS below.
    for (const { file, text } of SOURCES.filter((s) => !s.file.endsWith(path.join("lib", "backup", "backup.ts")))) {
      for (const m of text.matchAll(/path\.join\(\s*(?:[\w.]+\.)?dataDir\s*,\s*([^,)]+)/g)) {
        const arg = (m[1] as string).trim();
        const literal = /^"([^"]+)"$/.exec(arg)?.[1] ?? constants[arg];
        found.push({ file: path.relative(process.cwd(), file), name: literal ?? `<${arg}>` });
      }
    }
    expect(found.length).toBeGreaterThan(5);
    const unknown = found.filter((f) => !known.has(f.name));
    expect(unknown, "Add these to DATA_FOLDER_LAYOUT.included (and DATA_ITEMS) or .excluded with a reason").toEqual([]);
  });

  it("restores everything a backup includes", () => {
    for (const item of Object.keys(DATA_FOLDER_LAYOUT.included)) expect(DATA_ITEMS).toContain(item);
  });

  it("names every sealed settings file the app writes in SETTINGS_FILES", () => {
    const written = new Set<string>();
    for (const { text } of SOURCES) for (const m of text.matchAll(/"settings",\s*"([a-z0-9-]+)\.json"/g)) written.add(m[1] as string);
    expect(written.size).toBeGreaterThan(0);
    expect([...written].filter((n) => !(n in SETTINGS_FILES))).toEqual([]);
  });

  it("describes a backup's settings for the restore step, naming files it doesn't know too", () => {
    expect(settingsInBackup(["callbackiq.db", "settings/calendars.json", "settings/claude.json"])).toEqual([
      "AI keys, services and models",
      "calendar links",
    ]);
    expect(settingsInBackup(["settings/some-future-thing.json"])).toEqual(["other settings"]);
    expect(settingsInBackup(["files/x.enc"])).toEqual([]);
  });
});

describe("a backup carries everything", () => {
  let source: { dir: string; cleanup: () => void };
  let target: { dir: string; cleanup: () => void };
  let a: AppRuntime;
  let b: AppRuntime;

  beforeEach(async () => {
    source = makeTempDir();
    target = makeTempDir();
    a = new AppRuntime(loadConfig({ CALLBACKIQ_DATA_DIR: source.dir }));
    b = new AppRuntime(loadConfig({ CALLBACKIQ_DATA_DIR: target.dir }));
    await a.setup(PASSPHRASE, FAST_KDF);
  });
  afterEach(() => {
    a.lock();
    b.lock();
    source.cleanup();
    target.cleanup();
  });

  it("restores every table's rows, every settings file and the look", async () => {
    const ctx = a.require();
    const db = ctx.database.db;
    const co = db.insert(companies).values({ name: "Fictional Robotics" }).returning().get();
    const role = db.insert(roles).values({ companyId: co.id, title: "Product Lead" }).returning().get();
    const who = db.insert(interviewers).values({ name: "Pat Example", companyId: co.id }).returning().get();
    db.insert(personDetails).values({ interviewerId: who.id, kind: "background", detail: "Ran a fictional robotics lab." }).run();
    const round = db.insert(interviewRounds).values({ roleId: role.id, name: "Panel", date: "2026-12-04" }).returning().get();
    const q = db.insert(questions).values({ text: "Why robotics?", category: "motivation" }).returning().get();
    db.insert(aiAnswers).values({ questionId: q.id, answer: [{ text: "A fictional draft.", factIds: [], gap: null, framing: false }] }).run();
    db.insert(workCategories).values({ name: "Hiring" }).run();
    const ask = db.insert(askQuestions).values({ text: "How is success measured?" }).returning().get();
    db.insert(askedBack).values({ roundId: round.id, askQuestionId: ask.id, question: ask.text, questionKey: "success", answer: "Pilots." }).run();
    db.insert(lessons).values({ title: "Lead with the number" }).run();
    db.insert(stories).values({ title: "Orbit", situation: "s", task: "t", action: "a", result: "r" }).run();
    db.insert(claudeUsage).values({ feature: "extract", model: "fictional-model", status: "ok", priceVersion: "test", inputTokens: 10, outputTokens: 5 }).run();
    db.insert(speechRuns).values({ kind: "practice", engine: "fictional", model: "tiny", status: "ok", durationMs: 100 }).run();
    saveLook(db, { theme: "dark", brand: BRAND_PRESETS.at(-1)!.id, cardBars: "subtle" });
    await ctx.settings.write({ apiKey: "sk-ant-fictional", model: null, connections: [] });
    // Every known settings file, even ones this test doesn't fill through a store.
    for (const name of Object.keys(SETTINGS_FILES)) {
      const file = path.join(source.dir, "settings", `${name}.json`);
      if (!statSync(file, { throwIfNoEntry: false })) writeFileSync(file, `{"v":1,"note":"fictional ${name}"}`);
    }
    const before = rowCounts(a);

    const created = await createBackup({ sqlite: ctx.database.sqlite, dataDir: source.dir, appVersion: "9.9.9" });
    const names: string[] = [];
    await readTar(createReadStream(created.path), async (name) => {
      names.push(name);
      return { write: async () => undefined, end: async () => undefined };
    });
    for (const name of Object.keys(SETTINGS_FILES)) expect(names).toContain(`settings/${name}.json`);

    const staged = await stageBackup(target.dir, createReadStream(created.path));
    await saveStagedManifest(staged);
    await fs.rm(created.path);
    await b.restore(staged.id, { kind: "passphrase", passphrase: PASSPHRASE }, { replaceExisting: false });

    const after = rowCounts(b);
    expect(Object.keys(after).sort()).toEqual(Object.keys(before).sort());
    // __drizzle_migrations is the same too: nothing pending, nothing added.
    expect(after).toEqual(before);
    for (const name of Object.keys(SETTINGS_FILES)) {
      expect(readFileSync(path.join(target.dir, "settings", `${name}.json`))).toEqual(readFileSync(path.join(source.dir, "settings", `${name}.json`)));
    }
    expect((await b.require().settings.read()).apiKey).toBe("sk-ant-fictional");
    expect(getLook(b.require().database.db)).toEqual({ theme: "dark", brand: BRAND_PRESETS.at(-1)!.id, cardBars: "subtle" });
  });
});

describe("the look moves between cookies and the vault", () => {
  it("reads only known values from cookies", () => {
    const jar: Record<string, string> = { [THEME_COOKIE]: "dark", [BRAND_COOKIE]: "not-a-preset", [CARD_BARS_COOKIE]: "plain" };
    expect(lookFromCookies((n) => jar[n])).toEqual({ theme: "dark", cardBars: "plain" });
    expect(lookFromCookies(() => undefined)).toEqual({});
  });

  it("writes year-long cookies for a saved look", () => {
    const brand = BRAND_PRESETS[0]!.id;
    const out = lookToCookies({ theme: "light", brand, cardBars: "dark" });
    expect(out.map((c) => [c.name, c.value])).toEqual([
      [THEME_COOKIE, "light"],
      [BRAND_COOKIE, brand],
      [CARD_BARS_COOKIE, "dark"],
    ]);
    expect(out.every((c) => c.maxAge === 31_536_000 && c.path === "/")).toBe(true);
    expect(lookToCookies({ brand: "retired-preset" })).toEqual([]);
  });
});
