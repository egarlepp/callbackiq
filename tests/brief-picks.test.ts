import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { researchBriefAdditions, researchBriefs, roles } from "@/lib/db/schema";
import {
  cleanOff,
  companySections,
  pickedMarkdown,
  sectionKeys,
} from "@/lib/research/brief-picks";
import { briefResearch, sheetOffFor } from "@/lib/services/cheat-sheets";
import {
  getJobBrief,
  setBriefSectionUse,
  updateBriefSettings,
} from "@/lib/services/job-prep";
import { createJob } from "@/lib/services/jobs";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: Northwind Ledger is not a real company.

const BRIEF = [
  "Northwind Ledger sells close software to finance teams.",
  "",
  "## What they sell",
  "- A month-end close product for mid-market controllers.",
  "- An audit trail add-on sold to the same buyer.",
  "",
  "## Key people",
  "- Robin Hale leads sales engineering.",
  "",
  "## Sources",
  "- https://example.com/1",
].join("\n");
const ADDED = [
  "## Competitors",
  "- Fernbrook Books competes on price in the mid-market.",
  "- Halcyon Close wins larger finance teams with consolidation.",
  "",
  "## What they sell",
  "- A new forecasting module announced this quarter.",
].join("\n");

describe("the company brief as sections to choose from", () => {
  it("keys sections by title and numbers a repeated title", () => {
    expect(
      sectionKeys(["What they sell", "Key people", "What they sell"]),
    ).toEqual(["what-they-sell", "key-people", "what-they-sell-2"]);
  });

  it("lists the brief's sections, then what Dig deeper added, without Sources", () => {
    const parts = companySections(BRIEF, [
      { markdown: ADDED, note: "Added Dec 17" },
    ]);
    expect(parts.intro).toContain("close software");
    expect(parts.sections.map((s) => [s.key, s.added, s.part])).toEqual([
      ["what-they-sell", null, 0],
      ["key-people", null, 0],
      ["competitors", "Added Dec 17", 1],
      ["what-they-sell-2", "Added Dec 17", 1],
    ]);
  });

  it("leaves out the sections that are off and forgets keys that no longer exist", () => {
    const parts = companySections(BRIEF, [{ markdown: ADDED, note: null }]);
    expect(
      cleanOff(["key-people", "gone", "key-people"], parts.sections),
    ).toEqual(["key-people"]);
    const text = pickedMarkdown(parts, ["key-people", "what-they-sell-2"]);
    expect(text).toContain("## Competitors");
    expect(text).toContain("month-end close product");
    expect(text).not.toContain("Robin Hale");
    expect(text).not.toContain("forecasting module");
    expect(text).not.toContain("example.com");
    expect(
      pickedMarkdown(
        { intro: "", sections: parts.sections },
        parts.sections.map((s) => s.key),
      ),
    ).toBe("");
  });
});

describe("which brief sections a job uses", () => {
  let cleanup: () => void;
  let runtime: AppRuntime;
  let ctx: UnlockedContext;
  let roleId: string;
  let companyId: string;

  beforeEach(async () => {
    let dir: string;
    ({ dir, cleanup } = makeTempDir());
    runtime = new AppRuntime(loadConfig({ CALLBACKIQ_DATA_DIR: dir }));
    await runtime.setup(PASSPHRASE, FAST_KDF);
    ctx = runtime.require();
    const { db } = ctx.database;
    roleId = await createJob(ctx, {
      company: "Northwind Ledger",
      role: "Director of Solutions Engineering",
    });
    companyId =
      db.select().from(roles).where(eq(roles.id, roleId)).get()?.companyId ??
      "";
    const briefId = db
      .insert(researchBriefs)
      .values({
        companyId,
        briefMarkdown: BRIEF,
        sources: [
          { title: "Northwind", url: "https://example.com/1", cited: true },
        ],
      })
      .returning({ id: researchBriefs.id })
      .get().id;
    db.insert(researchBriefAdditions)
      .values({
        briefId,
        topics: ["competitors"],
        phrase: null,
        markdown: ADDED,
        sources: [
          { title: "Rivals", url: "https://example.com/2", cited: true },
        ],
      })
      .run();
  });
  afterEach(() => {
    runtime.lock();
    cleanup();
  });

  const research = () => {
    const sec = getJobBrief(ctx.database.db, roleId)?.sections.find(
      (s) => s.key === "research",
    );
    return sec ? { ...sec, text: sec.lines.join("\n") } : undefined;
  };

  it("sends what Dig deeper added, and drops a section the job turns off", () => {
    const { db } = ctx.database;
    updateBriefSettings(db, roleId, { notes: "", modes: { research: "full" } });
    expect(research()?.text).toContain("Fernbrook Books");
    expect(research()?.parts?.map((p) => [p.key, p.on])).toEqual([
      ["what-they-sell", true],
      ["key-people", true],
      ["competitors", true],
      ["what-they-sell-2", true],
    ]);
    setBriefSectionUse(db, roleId, "claude", "competitors", false);
    expect(research()?.text).not.toContain("Fernbrook Books");
    expect(research()?.text).toContain("month-end close product");
    expect(research()?.parts?.find((p) => p.key === "competitors")?.on).toBe(
      false,
    );
    // The cheat sheet switch is separate, and saving the other settings keeps both.
    expect(sheetOffFor(db, roleId)).toEqual([]);
    setBriefSectionUse(db, roleId, "sheet", "key-people", false);
    updateBriefSettings(db, roleId, {
      notes: "A note",
      modes: { research: "full" },
    });
    expect(sheetOffFor(db, roleId)).toEqual(["key-people"]);
    expect(research()?.text).not.toContain("Fernbrook Books");
    setBriefSectionUse(db, roleId, "claude", "competitors", true);
    setBriefSectionUse(db, roleId, "claude", "not-a-section", false);
    expect(research()?.text).toContain("Fernbrook Books");
    expect(
      db.select().from(roles).where(eq(roles.id, roleId)).get()?.briefSettings
        ?.researchOff,
    ).toBeUndefined();
  });

  it("turns the brief into cheat sheet research, section by section, with no search", () => {
    const { db } = ctx.database;
    const all = briefResearch(db, companyId);
    expect(all?.sections).toEqual([
      "What they sell",
      "Key people",
      "Competitors",
      "What they sell",
    ]);
    expect(all?.research.searchCount).toBe(0);
    expect(all?.research.extras).toEqual(["competitors"]);
    const rival = all?.research.items.find((i) => i.text.includes("Fernbrook"));
    expect(rival?.text.startsWith("Competitors: ")).toBe(true);
    expect(rival?.urls).toEqual(["https://example.com/2"]);
    expect(
      all?.research.items.find((i) => i.text.includes("month-end"))?.urls,
    ).toEqual(["https://example.com/1"]);

    const fewer = briefResearch(db, companyId, ["competitors", "key-people"]);
    expect(fewer?.sections).toEqual(["What they sell", "What they sell"]);
    expect(fewer?.research.extras).toBeUndefined();
    expect(
      fewer?.research.items.some((i) => i.text.includes("Robin Hale")),
    ).toBe(false);
    expect(fewer?.research.brief).not.toBe(all?.research.brief);
    expect(briefResearch(db, null)).toBeNull();
  });
});
