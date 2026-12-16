import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { companies, interviewRounds, roles } from "@/lib/db/schema";
import { type LiveBlock, lineKey, liveLayoutSchema, resolveLiveLayout, suggestedLiveLayout } from "@/lib/jobs/live-layout";
import { interviewPage, saveLiveLayout } from "@/lib/services/interview-page";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: fictional companies and people.

const blocks: LiveBlock[] = [
  { key: "intro", title: "Tell me about yourself", from: "Cheat sheet", style: "lead", lines: [{ label: "", text: "I lead SE teams." }] },
  { key: "lead", title: "Lead with", from: "Cheat sheet", style: "list", lines: [{ label: "", text: "Grew the team from 6 to 14." }, { label: "", text: "Cut demo prep to hours." }] },
  { key: "common", title: "Common ground", from: "Cheat sheet", style: "list", lines: [{ label: "School", text: "Both studied in Leeds." }] },
];

describe("live view layout", () => {
  it("suggests the intro, proof points and risks that exist, then the tools", () => {
    const s = suggestedLiveLayout(blocks);
    expect(s.columns.map((c) => c.map((p) => (p.kind === "custom" ? p.id : p.key)))).toEqual([["intro", "lead"], ["stories"], ["ask", "notes"]]);
    expect(liveLayoutSchema.safeParse(s).success).toBe(true);
  });

  it("fills panels in, leaves out the lines the user dropped and blocks that are gone", () => {
    const layout = liveLayoutSchema.parse({
      columns: [
        [{ kind: "data", key: "lead", omit: [lineKey({ label: "", text: "Cut demo prep to hours." })] }, { kind: "data", key: "gone" }],
        [{ kind: "custom", id: "a1", title: "Numbers to say", text: "39% to 58%" }],
        [{ kind: "tool", key: "notes" }],
      ],
    });
    const cols = resolveLiveLayout(layout, blocks);
    expect(cols[0]).toHaveLength(1);
    expect(cols[0]?.[0]).toMatchObject({ kind: "data", title: "Lead with", lines: [{ text: "Grew the team from 6 to 14." }] });
    expect(cols[1]?.[0]).toMatchObject({ kind: "custom", title: "Numbers to say" });
    expect(resolveLiveLayout(layout, blocks, { keepMissing: true })[0]?.[1]).toMatchObject({ missing: true });
  });

  it("refuses the same panel twice, a fourth column and an unknown tool", () => {
    const twice = { columns: [[{ kind: "tool", key: "notes" }], [{ kind: "tool", key: "notes" }], []] };
    expect(liveLayoutSchema.safeParse(twice).success).toBe(false);
    expect(liveLayoutSchema.safeParse({ columns: [[], [], [], []] }).success).toBe(false);
    expect(liveLayoutSchema.safeParse({ columns: [[{ kind: "tool", key: "timer" }], [], []] }).success).toBe(false);
  });
});

describe("saving a live view", () => {
  let cleanup: () => void;
  let runtime: AppRuntime;
  let ctx: UnlockedContext;
  beforeEach(async () => {
    let dir: string;
    ({ dir, cleanup } = makeTempDir());
    runtime = new AppRuntime(loadConfig({ CALLBACKIQ_DATA_DIR: dir }));
    await runtime.setup(PASSPHRASE, FAST_KDF);
    ctx = runtime.require();
  });
  afterEach(() => {
    runtime.lock();
    cleanup();
  });

  it("stores the layout for the job's own interview, and null goes back to the suggested view", () => {
    const { db } = ctx.database;
    const co = db.insert(companies).values({ name: "Northwind Ledger" }).returning().get();
    const job = db.insert(roles).values({ companyId: co.id, title: "Director of Solutions Engineering" }).returning().get();
    const round = db.insert(interviewRounds).values({ roleId: job.id, name: "Hiring manager", date: "2026-12-17" }).returning().get();
    expect(interviewPage(db, job.id, round.id).liveLayout).toBeNull();
    const layout = { columns: [[{ kind: "custom", id: "a1", title: "Mine", text: "Say the number." }], [{ kind: "tool", key: "stories" }], []] };
    saveLiveLayout(db, job.id, round.id, layout);
    expect(interviewPage(db, job.id, round.id).liveLayout?.columns[0]?.[0]).toMatchObject({ kind: "custom", title: "Mine" });
    expect(() => saveLiveLayout(db, job.id, round.id, { columns: [] })).toThrow();
    expect(() => saveLiveLayout(db, "other", round.id, layout)).toThrow();
    saveLiveLayout(db, job.id, round.id, null);
    expect(interviewPage(db, job.id, round.id).liveLayout).toBeNull();
  });
});
