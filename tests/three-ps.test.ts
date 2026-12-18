import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { groupLinks, isGroup, NAV } from "@/components/nav";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { answerLibrary, questions } from "@/lib/db/schema";
import { GUIDE_STEPS } from "@/lib/guide/steps";
import { LOOP_WEEKS, progressLoop } from "@/lib/services/progress-loop";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only.
describe("Prepare, Practice, Prove across the app", () => {
  it("gives every menu page a part of the loop", () => {
    const missing = NAV.filter(isGroup)
      .flatMap(groupLinks)
      .filter((l) => !l.p)
      .map((l) => l.href);
    expect(missing).toEqual([]);
  });

  it("groups every working step of the guide under a part of the loop, in loop order", () => {
    const use = GUIDE_STEPS.filter((s) => s.section === "use");
    expect(use.every((s) => s.p)).toBe(true);
    const order = { prepare: 0, practice: 1, prove: 2 } as const;
    const ranks = use.map((s) => order[s.p ?? "prepare"]);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
  });
});

describe("Progress by the loop", () => {
  let runtime: AppRuntime;
  let ctx: UnlockedContext;
  let cleanup: () => void;
  const NOW = new Date("2026-12-14T12:00:00");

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

  it("counts prepared questions by when they were first verified", () => {
    const { db } = ctx.database;
    const [a, b] = db
      .insert(questions)
      .values([
        { text: "Walk us through a demo you rebuilt.", category: "behavioral" },
        { text: "Why this company?", category: "behavioral" },
      ])
      .returning({ id: questions.id })
      .all();
    db.insert(answerLibrary)
      .values({ questionId: a!.id, answer: "A fictional answer.", status: "verified", verifiedAt: new Date("2026-12-10T09:00:00") } as never)
      .run();
    const rows = progressLoop(db, [], NOW);
    const prepare = rows.find((r) => r.key === "prepare")!;
    expect(prepare.headline).toBe("1 of 2 questions prepared");
    expect(prepare.stat).toBe("50%");
    expect(prepare.bars).toHaveLength(LOOP_WEEKS);
    expect(prepare.bars.at(-1)).toBe(1);
    expect(prepare.bars[0]).toBe(0);
    expect(b).toBeTruthy();
    const practice = rows.find((r) => r.key === "practice")!;
    expect(practice.headline).toBe("No scored answers yet");
    expect(rows.find((r) => r.key === "prove")!.headline).toBe("0 questions proven");
  });
});
