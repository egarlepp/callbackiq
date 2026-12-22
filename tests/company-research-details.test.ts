import type Anthropic from "@anthropic-ai/sdk";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClaudeClient } from "@/lib/ai/client";
import { extraHeadings, researchInput, searchBudget, MAX_SEARCHES } from "@/lib/ai/research-company";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { cleanWebsite, detailDifferences, detailsToFill, emptyDetails, splitBriefDetails } from "@/lib/companies/company-details";
import { loadConfig } from "@/lib/config";
import { companies, researchBriefAdditions } from "@/lib/db/schema";
import { COMPANY_ICON_KEYS, COMPANY_ICONS, iconForIndustry } from "@/lib/jobs/company-look";
import { briefSections, matchSections } from "@/lib/research/brief-sections";
import { cleanPhrase, cleanTopics, MAX_TOPICS } from "@/lib/research/brief-topics";
import { applyFoundDetails, applyResearchDetails, CompanyError, findOrCreateCompany, foundDetailsFor, updateCompany } from "@/lib/services/companies";
import { addToBrief, deleteBrief, deleteBriefAddition, fillCompanyDetails, getCompanyResearch, ResearchError, writeBrief } from "@/lib/services/research";
import { finishRun, insertRun, lastRun, lastRunNote, recordLastRun } from "@/lib/services/ai-runs";
import { COMPANY_ICON_COMPONENTS } from "@/components/company-badge";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: fictional companies, people and places.

const HEADER = [
  "Headquarters: Lisbon, Portugal",
  "Website: quillmark.example",
  "Industry: Legal",
  "What they do: Court filing software for small practices.",
  "Founded: 2017",
  "Employees: about 400 (2026)",
  "Ownership: Private; Series C in 2025 led by Fictional Ventures",
  "CEO: Dana Okafor",
].join("\n");

describe("company spaces", () => {
  it("has an icon component for every space, and Legal among them", () => {
    for (const key of COMPANY_ICON_KEYS) expect(COMPANY_ICON_COMPONENTS[key]).toBeTruthy();
    expect(COMPANY_ICONS.scale.label).toBe("Legal");
    expect(COMPANY_ICON_KEYS.length).toBeGreaterThanOrEqual(38);
  });

  it("maps an industry name to its space", () => {
    expect(iconForIndustry("Legal")).toBe("scale");
    expect(iconForIndustry("legal tech")).toBe("scale");
    expect(iconForIndustry("Insurance")).toBe("umbrella");
    expect(iconForIndustry("Real estate & property")).toBe("house");
    expect(iconForIndustry("Software and AI")).toBe("cpu");
    expect(iconForIndustry("Basket weaving")).toBeNull();
    expect(iconForIndustry("")).toBeNull();
  });
});

describe("details at the top of a brief", () => {
  it("takes every detail line off the top and keeps the brief", () => {
    const { markdown, details } = splitBriefDetails(`${HEADER}\n\n## What they do\nContracts.`);
    expect(markdown).toBe("## What they do\nContracts.");
    expect(details).toEqual({
      hq: "Lisbon, Portugal",
      website: "https://quillmark.example/",
      industry: "scale",
      summary: "Court filing software for small practices.",
      founded: "2017",
      employees: "about 400 (2026)",
      ownership: "Private; Series C in 2025 led by Fictional Ventures",
      ceo: "Dana Okafor",
    });
  });

  it("reads not found as empty, ignores lines in the body and keeps values plain", () => {
    const { details, markdown } = splitBriefDetails("CEO: not found\nFounded: <b>2019</b>\n## Recent news\nCEO: Someone Else");
    expect(details.ceo).toBeNull();
    expect(details.founded).toBe("2019");
    expect(markdown).toContain("CEO: Someone Else");
  });

  it("refuses websites that are not plain web addresses", () => {
    expect(cleanWebsite("javascript:alert(1)")).toBeNull();
    expect(cleanWebsite("not a site")).toBeNull();
    expect(cleanWebsite("https://user:pw@quillmark.example")).toBeNull();
    expect(cleanWebsite("www.quillmark.example.")).toBe("https://www.quillmark.example/");
  });

  it("fills only empty details and lists the ones that differ", () => {
    const found = { ...emptyDetails(), hq: "Lisbon, Portugal", ceo: "Dana Okafor", industry: "scale" as const, website: "https://www.quillmark.example/" };
    const company = { hq: "Porto, Portugal", website: "https://quillmark.example", icon: null, summary: null, founded: null, employees: null, ownership: null, ceo: null };
    expect(detailsToFill(company, found)).toEqual({ ceo: "Dana Okafor", icon: "scale" });
    const diff = detailDifferences({ ...company, icon: "cpu" }, found, (i) => i);
    expect(diff.map((d) => d.key)).toEqual(["hq", "industry", "ceo"]);
    // Same website host, different spelling: not a difference.
    expect(diff.some((d) => d.key === "website")).toBe(false);
  });
});

describe("Dig deeper picks", () => {
  it("keeps known topics, no repeats, at most four, and a plain one-line phrase", () => {
    expect(cleanTopics(["competitors", "nope", "competitors", "layoffs", "gtm", "tech", "ai"])).toEqual(["competitors", "layoffs", "gtm", "tech"].slice(0, MAX_TOPICS));
    expect(cleanPhrase("  their <b>SOC 2</b>\n audit ")).toBe("their b SOC 2 /b audit");
    expect(cleanPhrase("   ")).toBeNull();
  });

  it("sends the topics and phrase with the company and role, and allows a few more searches", () => {
    const extras = { topics: cleanTopics(["competitors"]), phrase: "EMEA expansion" };
    const input = researchInput({ company: "Quillmark", roleTitle: "Solutions Engineer", extras });
    expect(input).toContain("Extra topic: Competitors");
    expect(input).toContain('Search phrase, titled "Search: EMEA expansion": EMEA expansion');
    expect(extraHeadings(extras)).toEqual(["Competitors", "Search: EMEA expansion"]);
    expect(searchBudget(extras)).toBe(MAX_SEARCHES + 2);
    expect(searchBudget(undefined)).toBe(MAX_SEARCHES);
  });
});

describe("searching a brief", () => {
  it("finds the sections that mention a phrase, ignoring case and Markdown marks", () => {
    const { sections } = briefSections("## What they do\nContract **review** software.\n## Recent news\nA review of 2026.\n## Key people\n- None found");
    const hits = matchSections(sections, "Review");
    expect([...hits.entries()]).toEqual([
      ["brief-what-they-do", 1],
      ["brief-recent-news", 1],
    ]);
    expect(matchSections(sections, "  ").size).toBe(0);
  });
});

describe("research with details and additions", () => {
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
    const create = vi.fn(async (_req: unknown) => ({
      model: "claude-opus-5-5",
      usage: { ...usage, server_tool_use: { web_search_requests: 1 } },
      stop_reason: "end_turn",
      content: [{ type: "text", text, citations: null }] as Anthropic.Beta.BetaContentBlock[],
    }));
    return { client: new ClaudeClient({ sdk: { beta: { messages: { create } } } as unknown as Anthropic }), create };
  }
  const companyRow = (id: string) => ctx.database.db.select().from(companies).where(eq(companies.id, id)).get()!;

  it("fills the empty About details from the brief and leaves typed ones", async () => {
    const { db } = ctx.database;
    const id = findOrCreateCompany(db, "Quillmark", { hq: "Porto, Portugal" }).id;
    updateCompany(db, id, { name: "Quillmark", hq: "Porto, Portugal", details: { ceo: "Sam Typed" } });
    await writeBrief(db, briefClient(`${HEADER}\n## What they do\nContracts.`).client, id, null);
    const c = companyRow(id);
    expect(c).toMatchObject({
      hq: "Porto, Portugal",
      ceo: "Sam Typed",
      website: "https://quillmark.example/",
      icon: "scale",
      summary: "Court filing software for small practices.",
      founded: "2017",
      employees: "about 400 (2026)",
    });
    const brief = getCompanyResearch(db, id)!.briefs[0]!;
    expect(brief.details.ceo).toBe("Dana Okafor");

    // The user ticks the CEO: it replaces theirs. Unknown keys are ignored.
    expect(applyResearchDetails(db, id, brief.id, ["ceo", "nonsense"])).toBe(1);
    expect(companyRow(id).ceo).toBe("Dana Okafor");
    const other = findOrCreateCompany(db, "Tailspin Toys").id;
    expect(() => applyResearchDetails(db, other, brief.id, ["ceo"])).toThrow(CompanyError);

    // Editing keeps details the form does not send, and a blank one clears it.
    updateCompany(db, id, { name: "Quillmark", details: { founded: "" } });
    expect(companyRow(id)).toMatchObject({ founded: null, employees: "about 400 (2026)" });
  });

  it("fills details alone for a company whose brief predates them, and lists the ones that differ", async () => {
    const { db } = ctx.database;
    const id = findOrCreateCompany(db, "Quillmark").id;
    updateCompany(db, id, { name: "Quillmark", details: { ceo: "Sam Typed" } });
    expect(foundDetailsFor(db, id)).toBeNull();

    const { client, create } = briefClient(`Here is what I found.\n${HEADER}\n## Extra\nIgnored.`);
    expect(await fillCompanyDetails(db, client, id)).toBeGreaterThanOrEqual(4);
    const sent = JSON.stringify(create.mock.calls[0]?.[0]);
    expect(sent).toContain("Quillmark");
    expect(sent).not.toContain("Sam Typed");
    expect(companyRow(id)).toMatchObject({ ceo: "Sam Typed", founded: "2017", summary: "Court filing software for small practices." });

    const found = foundDetailsFor(db, id)!;
    expect(found.details.ceo).toBe("Dana Okafor");
    expect(applyFoundDetails(db, id, ["ceo", "nonsense"])).toBe(1);
    expect(companyRow(id).ceo).toBe("Dana Okafor");
  });

  it("remembers when each AI run last finished, past the 30-day run list", () => {
    const { db } = ctx.database;
    expect(lastRunNote(lastRun(db, "company-details:c1"))).toBe("Not run with AI yet.");
    const at = new Date("2026-12-17T15:04:00Z");
    const id = insertRun(db, { feature: "company-details", key: "company-details:c1", label: "Company details: Quillmark", href: "/companies/c1#about" });
    finishRun(db, id, { status: "done", message: "Filled.", resultHref: null }, at);
    expect(lastRun(db, "company-details:c1")).toMatchObject({ status: "done" });
    expect(lastRun(db, "company-details:c1")!.at.getTime()).toBe(at.getTime());
    expect(lastRunNote(lastRun(db, "company-details:c1"))).toMatch(/^Last run with AI: .*2026/);

    recordLastRun(db, "company-details:c1", "company-details", "failed", new Date("2026-12-18T09:00:00Z"));
    expect(lastRunNote(lastRun(db, "company-details:c1"))).toMatch(/\(it failed\)/);
  });

  it("adds researched topics to the latest brief, shows them, and removes them", async () => {
    const { db } = ctx.database;
    const id = findOrCreateCompany(db, "Quillmark").id;
    await writeBrief(db, briefClient("Headquarters: not found\n## What they do\nContracts.").client, id, null);
    const briefId = getCompanyResearch(db, id)!.briefs[0]!.id;

    const more = briefClient("Some preamble to drop.\n## Competitors\nFictional Docs.\n## Search: EMEA expansion\nA Dublin office.");
    await addToBrief(db, more.client, id, briefId, { topics: ["competitors"], phrase: "EMEA expansion" });
    const sent = JSON.stringify(more.create.mock.calls[0]?.[0]);
    expect(sent).toContain("Extra topic: Competitors");
    expect(sent).toContain("EMEA expansion");

    const view = getCompanyResearch(db, id)!.briefs[0]!;
    expect(view.additions).toHaveLength(1);
    expect(view.additions[0]).toMatchObject({ asked: ["Competitors", "Search: EMEA expansion"] });
    expect(view.additions[0]!.markdown.startsWith("## Competitors")).toBe(true);

    await expect(addToBrief(db, more.client, id, briefId, { topics: [], phrase: null })).rejects.toBeInstanceOf(ResearchError);
    const other = findOrCreateCompany(db, "Tailspin Toys").id;
    await expect(addToBrief(db, more.client, other, briefId, { topics: ["competitors"], phrase: null })).rejects.toBeInstanceOf(ResearchError);

    // Another company's id cannot remove it; the right one can.
    deleteBriefAddition(db, other, view.additions[0]!.id);
    expect(getCompanyResearch(db, id)!.briefs[0]!.additions).toHaveLength(1);
    deleteBriefAddition(db, id, view.additions[0]!.id);
    expect(getCompanyResearch(db, id)!.briefs[0]!.additions).toHaveLength(0);

    // Deleting a brief takes its additions with it.
    await addToBrief(db, more.client, id, briefId, { topics: ["competitors"], phrase: null });
    deleteBrief(db, briefId);
    expect(db.select().from(researchBriefAdditions).all()).toHaveLength(0);
  });
});
