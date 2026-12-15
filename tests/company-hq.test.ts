import type Anthropic from "@anthropic-ai/sdk";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClaudeClient } from "@/lib/ai/client";
import { HQ_MAX, splitHeadquarters, toPlainText } from "@/lib/ai/research-company";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { companies } from "@/lib/db/schema";
import { applyResearchHq, CompanyError, findOrCreateCompany, getCompanyPage, listCompanies, updateCompany } from "@/lib/services/companies";
import { getCompanyResearch, writeBrief } from "@/lib/services/research";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: fictional companies and places.

describe("toPlainText", () => {
  it("strips nested and split tags until none are left", () => {
    expect(toPlainText("<b>Oslo</b>, Norway")).toBe("Oslo, Norway");
    expect(toPlainText("<scr<b>ipt>alert(1)</scr</b>ipt>Oslo")).toBe("alert(1)Oslo");
    expect(toPlainText("<<b>img src=x onerror=y>>Oslo")).toBe("Oslo");
    expect(toPlainText("a < b > c")).toBe("a c");
    expect(toPlainText("x > y")).toBe("x y");
    expect(toPlainText("**Oslo**   _Norway_")).toBe("Oslo Norway");
  });

  it("never leaves an angle bracket behind", () => {
    for (const s of ["<<<x>>>", "<a<b<c>>>", "<", ">", "<<script>script>bad<</script>/script>"]) {
      expect(toPlainText(s)).not.toMatch(/[<>]/);
    }
  });
});

describe("the HQ line on a research brief", () => {
  it("takes the line off the top and keeps the rest of the brief", () => {
    expect(splitHeadquarters("Headquarters: Austin, Texas, USA\n\n## What they do\nAnalytics.")).toEqual({
      markdown: "## What they do\nAnalytics.",
      hq: "Austin, Texas, USA",
    });
    expect(splitHeadquarters("**Headquarters:** Lisbon, Portugal.\n## What they do\nx").hq).toBe("Lisbon, Portugal");
    expect(splitHeadquarters("HQ: Oslo, Norway\n## What they do").hq).toBe("Oslo, Norway");
  });

  it("reads 'not found' as no HQ, and still removes the line", () => {
    expect(splitHeadquarters("Headquarters: not found\n## What they do\nx")).toEqual({ markdown: "## What they do\nx", hq: null });
    expect(splitHeadquarters("Headquarters: Unknown.\n## What they do\nx").hq).toBeNull();
  });

  it("ignores a headquarters sentence inside the brief and a brief without the line", () => {
    const body = "## What they do\nHeadquarters: Paris, France\nMore.";
    expect(splitHeadquarters(body)).toEqual({ markdown: body, hq: null });
    expect(splitHeadquarters("## What they do\nx")).toEqual({ markdown: "## What they do\nx", hq: null });
  });

  it("keeps the value plain and short", () => {
    expect(splitHeadquarters("Headquarters: <b>Austin</b>, `Texas`\n## A").hq).toBe("Austin, Texas");
    expect(splitHeadquarters(`Headquarters: ${"x".repeat(400)}\n## A`).hq).toHaveLength(HQ_MAX);
  });
});

describe("company HQ", () => {
  let runtime: AppRuntime;
  let ctx: UnlockedContext;
  let cleanup: () => void;

  beforeEach(async () => {
    const tmp = makeTempDir();
    cleanup = tmp.cleanup;
    runtime = new AppRuntime(loadConfig({ CALLBACKIQ_DATA_DIR: tmp.dir }));
    await runtime.setup(PASSPHRASE, FAST_KDF);
    ctx = runtime.require();
  });
  afterEach(() => {
    runtime.lock();
    cleanup();
  });

  const usage = { input_tokens: 10, output_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
  function briefClient(text: string) {
    const create = vi.fn(async () => ({
      model: "claude-opus-5-5",
      usage: { ...usage, server_tool_use: { web_search_requests: 1 } },
      stop_reason: "end_turn",
      content: [{ type: "text", text, citations: null }] as Anthropic.Beta.BetaContentBlock[],
    }));
    return new ClaudeClient({ sdk: { beta: { messages: { create } } } as unknown as Anthropic });
  }
  const hqOf = (id: string) => ctx.database.db.select({ hq: companies.hq }).from(companies).where(eq(companies.id, id)).get()?.hq;

  it("is typed when adding and editing a company, and a form without the field leaves it alone", () => {
    const { db } = ctx.database;
    const { id } = findOrCreateCompany(db, "Northwind Ledger", { hq: "  Austin,   Texas " });
    expect(hqOf(id)).toBe("Austin, Texas");
    updateCompany(db, id, { name: "Northwind Ledger" });
    expect(hqOf(id)).toBe("Austin, Texas");
    updateCompany(db, id, { name: "Northwind Ledger", hq: "Denver, Colorado, USA" });
    expect(listCompanies(db)[0]?.hq).toBe("Denver, Colorado, USA");
    expect(getCompanyPage(db, id, "2026-12-14")?.hq).toBe("Denver, Colorado, USA");
    updateCompany(db, id, { name: "Northwind Ledger", hq: "" });
    expect(hqOf(id)).toBeNull();
  });

  it("is filled by a research brief while empty, never over one the user typed", async () => {
    const { db } = ctx.database;
    const empty = findOrCreateCompany(db, "Fabrikam").id;
    await writeBrief(db, briefClient("Headquarters: Lisbon, Portugal\n\n## What they do\nRobots."), empty, null);
    expect(hqOf(empty)).toBe("Lisbon, Portugal");
    const brief = getCompanyResearch(db, empty)!.briefs[0]!;
    expect(brief).toMatchObject({ hq: "Lisbon, Portugal", markdown: "## What they do\nRobots." });

    const typed = findOrCreateCompany(db, "Contoso Health", { hq: "Seattle, Washington, USA" }).id;
    await writeBrief(db, briefClient("Headquarters: Redmond, Washington, USA\n## What they do\nCare."), typed, null);
    expect(hqOf(typed)).toBe("Seattle, Washington, USA");
    const found = getCompanyResearch(db, typed)!.briefs[0]!;
    expect(found.hq).toBe("Redmond, Washington, USA");

    applyResearchHq(db, typed, found.id);
    expect(hqOf(typed)).toBe("Redmond, Washington, USA");
    // A brief from another company cannot be applied here.
    expect(() => applyResearchHq(db, typed, brief.id)).toThrow(CompanyError);
  });

  it("stays empty when the brief found none", async () => {
    const { db } = ctx.database;
    const id = findOrCreateCompany(db, "Tailspin Toys").id;
    await writeBrief(db, briefClient("Headquarters: not found\n## What they do\nToys."), id, null);
    expect(hqOf(id)).toBeNull();
    expect(getCompanyResearch(db, id)!.briefs[0]?.hq).toBeNull();
  });
});
