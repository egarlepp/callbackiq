import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiError } from "@/lib/ai/client";
import { startBackgroundRun, trackRun } from "@/lib/app/background-runs";
import { agoLabel, belongsTo, elapsedLabel, newlyFinished, openHref, pathOf, pillState, shouldRefresh, splitRuns, watchRun, type RunNotice } from "@/lib/app/run-notices";
import { AppRuntime } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { aiRuns } from "@/lib/db/schema";
import {
  closeInterruptedRuns,
  finishRun,
  insertRun,
  INTERRUPTED_MESSAGE,
  listActiveRuns,
  markRunsSeen,
  NOTICE_WINDOW_MS,
  runningRun,
  safeHref,
} from "@/lib/services/ai-runs";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

const spec = (key = "research-company:c1") => ({ feature: "research-company" as const, key, label: "Research brief: Fictional Robotics", href: "/companies/c1#research" });

/** Lets the detached run finish. */
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("background Claude runs", () => {
  let runtime: AppRuntime;
  let cleanup: () => void;

  beforeEach(async () => {
    let dir: string;
    ({ dir, cleanup } = makeTempDir());
    runtime = new AppRuntime(loadConfig({ CALLBACKIQ_DATA_DIR: dir }));
    await runtime.setup(PASSPHRASE, FAST_KDF);
  });
  afterEach(() => {
    runtime.lock();
    cleanup();
  });

  it("returns before the work ends, then records the outcome and where Open goes", async () => {
    const ctx = runtime.require();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const run = startBackgroundRun(ctx, spec(), async () => {
      await gate;
      return { message: "The brief is saved.", href: "/companies/c1?written=1#research" };
    });
    expect(run.started).toBe(true);
    expect(listActiveRuns(ctx.database.db).map((r) => r.status)).toEqual(["running"]);

    release();
    await settle();
    const [done] = listActiveRuns(ctx.database.db);
    expect(done).toMatchObject({ status: "done", message: "The brief is saved.", resultHref: "/companies/c1?written=1#research", href: "/companies/c1#research" });
    expect(done?.finishedAt).not.toBeNull();
  });

  it("starts nothing new while the same key is running, so a reload can't double the bill", async () => {
    const ctx = runtime.require();
    const work = vi.fn(() => new Promise<{ message: string }>(() => undefined));
    const first = startBackgroundRun(ctx, spec(), work);
    const second = startBackgroundRun(ctx, spec(), work);
    expect(second).toEqual({ id: first.id, started: false });
    expect(work).toHaveBeenCalledTimes(1);
    // Another company is its own run.
    expect(startBackgroundRun(ctx, spec("research-company:c2"), work).started).toBe(true);
  });

  it("records a thrown error as a friendly message, never the raw cause", async () => {
    const ctx = runtime.require();
    startBackgroundRun(ctx, spec(), async () => {
      throw new AiError("RATE_LIMITED", "429 from upstream with details");
    });
    await settle();
    const [failed] = listActiveRuns(ctx.database.db);
    expect(failed).toMatchObject({ status: "failed", message: "Claude is rate limiting requests. Wait a minute and try again.", resultHref: null });
  });

  it("records a handled failure as failed", async () => {
    const ctx = runtime.require();
    startBackgroundRun(ctx, spec(), async () => ({ failed: true, message: "This source has no text.", href: "/sources/d1?error=NO_TEXT" }));
    await settle();
    expect(listActiveRuns(ctx.database.db)[0]).toMatchObject({ status: "failed", resultHref: "/sources/d1?error=NO_TEXT" });
  });

  it("survives a lock mid-run, and the next unlock marks the run as stopped", async () => {
    const ctx = runtime.require();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    startBackgroundRun(ctx, spec(), async () => {
      await gate;
      return { message: "late" };
    });
    runtime.lock();
    release();
    await settle();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("could not record the end of a research-company run"));
    warn.mockRestore();

    await runtime.unlock(PASSPHRASE);
    const [stopped] = listActiveRuns(runtime.require().database.db);
    expect(stopped).toMatchObject({ status: "failed", message: INTERRUPTED_MESSAGE });
  });

  it("lists running runs and unseen finished ones from the last day, and dismisses only finished ones", () => {
    const db = runtime.require().database.db;
    const now = new Date(2026, 11, 14, 12, 0);
    const running = insertRun(db, spec("a"));
    const fresh = insertRun(db, spec("b"));
    finishRun(db, fresh, { status: "done", message: "ok", resultHref: null }, now);
    const old = insertRun(db, spec("c"));
    finishRun(db, old, { status: "done", message: "ok", resultHref: null }, new Date(now.getTime() - NOTICE_WINDOW_MS - 1000));

    expect(listActiveRuns(db, now).map((r) => r.id).sort()).toEqual([running, fresh].sort());
    expect(markRunsSeen(db, [running, fresh], now)).toBe(1);
    expect(listActiveRuns(db, now).map((r) => r.id)).toEqual([running]);
    expect(runningRun(db, "a")?.id).toBe(running);
  });

  it("never finishes a run twice and drops month-old runs on unlock", () => {
    const db = runtime.require().database.db;
    const id = insertRun(db, spec());
    finishRun(db, id, { status: "done", message: "first", resultHref: null });
    finishRun(db, id, { status: "failed", message: "second", resultHref: null });
    expect(db.select().from(aiRuns).get()).toMatchObject({ status: "done", message: "first" });

    db.update(aiRuns).set({ createdAt: new Date(Date.now() - 31 * 24 * 60 * 60_000) }).run();
    insertRun(db, spec("still-running"));
    expect(closeInterruptedRuns(db)).toBe(1);
    expect(db.select().from(aiRuns).all().map((r) => r.status)).toEqual(["failed"]);
  });

  it("keeps hrefs inside the app", () => {
    expect(safeHref("/jobs/x?ok=1#a")).toBe("/jobs/x?ok=1#a");
    expect(safeHref("https://example.com")).toBe("/");
    expect(safeHref("//example.com/x")).toBe("/");
    expect(safeHref("/\\example.com")).toBe("/");
  });

  it("tracks a run the page waits for, leaving no notice behind, and rethrows failures", async () => {
    const ctx = runtime.require();
    const waited = { feature: "mock-follow-up" as const, key: "mock-follow-up:a1", label: "Mock interview: reading your answer", href: "/mock/m1" };
    let whileRunning: string[] = [];
    const result = await trackRun(
      ctx,
      waited,
      async () => {
        whileRunning = listActiveRuns(ctx.database.db).map((r) => r.status);
        return { followUp: true };
      },
      (r) => (r.followUp ? "Follow-up ready." : "Saved."),
    );
    expect(result).toEqual({ followUp: true });
    expect(whileRunning).toEqual(["running"]);
    expect(listActiveRuns(ctx.database.db)).toEqual([]);
    const failing = trackRun(ctx, waited, () => Promise.reject(new AiError("RATE_LIMITED", "429")), () => "");
    await expect(failing).rejects.toThrow(AiError);
    expect(listActiveRuns(ctx.database.db)).toEqual([]);
  });

  it("peek() reads the context without counting as activity", () => {
    expect(runtime.peek()).not.toBeNull();
    runtime.lock();
    expect(runtime.peek()).toBeNull();
  });
});

describe("run notices", () => {
  const n = (id: string, status: RunNotice["status"], href = "/companies/c1#research", resultHref: string | null = null): RunNotice => ({
    id,
    label: id,
    href,
    status,
    message: null,
    resultHref,
    startedAt: "2026-12-14T12:00:00.000Z",
    finishedAt: status === "running" ? null : "2026-12-14T12:01:00.000Z",
  });

  it("finds runs that just ended and refreshes only their page", () => {
    const before = [n("a", "running"), n("b", "running", "/jobs/j1#rounds")];
    const after = [n("a", "done"), n("b", "running", "/jobs/j1#rounds")];
    const ended = newlyFinished(before, after);
    expect(ended.map((r) => r.id)).toEqual(["a"]);
    expect(shouldRefresh("/companies/c1", ended)).toBe(true);
    expect(shouldRefresh("/jobs/j1", ended)).toBe(false);
    // A notice already finished on the first poll is not "newly" finished.
    expect(newlyFinished(null, after), "the first look has nothing to compare with").toEqual([]);
    expect(newlyFinished(after, after)).toEqual([]);
    expect(newlyFinished([], after), "a run that started and ended between two looks").toEqual(after.filter((r) => r.status !== "running"));
    expect(shouldRefresh("/cheat-sheets/s1", [n("c", "done", "/cheat-sheets", "/cheat-sheets/s1?ok=x")])).toBe(true);
  });

  it("leaves a run to the page that waits for it", () => {
    const ended = [n("score", "done", "/practice/p1", "/practice/attempts/a1")];
    const stop = watchRun("score");
    expect(shouldRefresh("/practice/p1", ended)).toBe(false);
    stop();
    expect(shouldRefresh("/practice/p1", ended)).toBe(true);
  });

  it("formats elapsed time and paths", () => {
    const t0 = Date.parse("2026-12-14T12:00:00.000Z");
    expect(elapsedLabel("2026-12-14T12:00:00.000Z", t0 + 2_000)).toBe("just now");
    expect(elapsedLabel("2026-12-14T12:00:00.000Z", t0 + 40_000)).toBe("40 s");
    expect(elapsedLabel("2026-12-14T12:00:00.000Z", t0 + 3 * 60_000)).toBe("3 min");
    expect(elapsedLabel("2026-12-14T12:00:00.000Z", t0 + 65 * 60_000)).toBe("1 h 5 min");
    expect(pathOf("/jobs/x?open=1#round")).toBe("/jobs/x");
    expect(agoLabel("2026-12-14T12:00:00.000Z", t0 + 1_000)).toBe("just now");
    expect(agoLabel("2026-12-14T12:00:00.000Z", t0 + 3 * 60_000)).toBe("3 min ago");
    expect(splitRuns([n("a", "done"), n("b", "running")]).running.map((r) => r.id)).toEqual(["b"]);
  });

  it("keeps the header pill while anything runs, then turns it into a done pill until opened", () => {
    expect(pillState([])).toEqual({ kind: "none" });
    expect(pillState([n("a", "running")])).toEqual({ kind: "running", count: 1, label: "a", finished: 0 });
    expect(pillState([n("a", "running"), n("b", "running"), n("c", "done")])).toEqual({ kind: "running", count: 2, label: null, finished: 1 });
    const one = pillState([n("a", "done", "/practice/s1", "/practice/attempts/t1")]);
    expect(one).toMatchObject({ kind: "finished", count: 1, failed: 0 });
    expect(one.kind === "finished" && one.run ? openHref(one.run) : null).toBe("/practice/attempts/t1");
    expect(pillState([n("a", "done"), n("b", "failed")])).toEqual({ kind: "finished", count: 2, run: null, failed: 1 });
    expect(openHref(n("x", "failed", "/jobs/j1#rounds"))).toBe("/jobs/j1#rounds");
  });

  it("shows bottom-right notices only on the page a run started on or the page its result opens", () => {
    const run = n("a", "done", "/practice/s1", "/practice/attempts/t1?suggestion=x");
    expect(belongsTo(run, "/practice/s1")).toBe(true);
    expect(belongsTo(run, "/practice/attempts/t1")).toBe(true);
    expect(belongsTo(run, "/questions")).toBe(false);
  });
});

describe("Claude actions run in the background", () => {
  // Short, interactive steps where the user is waiting for the answer on the same screen.
  const INLINE = new Set([
    "src/app/settings/actions.ts saveClaudeSettingsAction",
    "src/app/settings/actions.ts testClaudeConnectionAction",
  ]);

  it("every server action that makes a Claude client starts a background run, or is listed as inline", async () => {
    const { readdirSync, readFileSync, statSync } = await import("node:fs");
    const path = await import("node:path");
    const files: string[] = [];
    const walk = (d: string) => {
      for (const f of readdirSync(d)) {
        const p = path.join(d, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (/actions\.ts$/.test(f)) files.push(p.split(path.sep).join("/"));
      }
    };
    walk("src/app");
    const missing: string[] = [];
    for (const file of files) {
      const src = readFileSync(file, "utf8");
      for (const m of src.matchAll(/^export async function (\w+)\([\s\S]*?^}$/gm)) {
        const name = `${file} ${m[1]}`;
        if (m[0].includes("claudeClient(") && !m[0].includes("startBackgroundRun(") && !m[0].includes("trackRun(") && !INLINE.has(name)) missing.push(name);
      }
    }
    expect(missing).toEqual([]);
  });
});
