import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import { strToU8, unzipSync, zipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClaudeClient } from "@/lib/ai/client";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { sourceDocuments } from "@/lib/db/schema";
import { LinkedInExportError, readLinkedInExport } from "@/lib/ingest/linkedin";
import { FactMatcher } from "@/lib/services/fact-dedupe";
import {
  descriptionLines,
  importLinkedInExport,
  importLinkedInPdf,
  linkedInCandidates,
  redactContactDetails,
} from "@/lib/services/linkedin-import";
import { addFact, deleteFacts, listFacts } from "@/lib/services/profile";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

const FIXTURE_DIR = path.join(__dirname, "..", "fixtures", "linkedin-export");

/** The synthetic export as a ZIP, optionally under a top-level folder as some downloads are. */
function fixtureZip(prefix = ""): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  for (const name of readdirSync(FIXTURE_DIR).filter((n) => n.endsWith(".csv"))) {
    files[`${prefix}${name}`] = new Uint8Array(readFileSync(path.join(FIXTURE_DIR, name)));
  }
  return zipSync(files);
}

const usage = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0 };
function fakeClient(parsed: unknown) {
  const parse = vi.fn(async (_req: { messages: { content: string }[] }) => ({ stop_reason: "end_turn", parsed_output: parsed, model: "claude-opus-5-5", usage }));
  return { client: new ClaudeClient({ sdk: { beta: { messages: { parse } } } as unknown as Anthropic }), parse };
}
const sentText = (parse: ReturnType<typeof fakeClient>["parse"]) => JSON.stringify(parse.mock.calls);

describe("LinkedIn export reader", () => {
  it("reads the profile files and never the rest", () => {
    const p = readLinkedInExport(fixtureZip());
    expect(p.headline).toContain("Product operations lead");
    expect(p.positions.map((x) => x.company)).toEqual(["Halcyon Freight", "Brightwater Parcel"]);
    expect(p.skills).toEqual(["SQL", "Process Mapping", "Vendor Evaluation", "Forecasting (fictional)"]);
    expect(p.recommendations).toHaveLength(1);
    expect(p.recommendations[0]?.author).toBe("Jordan Avery");
    expect(p.filesRead).not.toContain("messages.csv");
    expect(JSON.stringify(p)).not.toContain("PRIVATE MESSAGE");
    expect(JSON.stringify(p)).not.toContain("alex@example.com");
  });

  it("accepts files one folder down, matches names case-insensitively, and ignores traversal paths", () => {
    expect(readLinkedInExport(fixtureZip("Basic_LinkedInDataExport_01-01-2027/")).positions).toHaveLength(2);
    const odd = zipSync({ "positions.CSV": strToU8("Company Name,Title\nAcme (fictional),Analyst"), "../Profile.csv": strToU8("Headline\nEvil") });
    const p = readLinkedInExport(odd);
    expect(p.positions[0]?.company).toBe("Acme (fictional)");
    expect(p.headline).toBe("");
    const deep = zipSync({ "a/b/c/Positions.csv": strToU8("Company Name,Title\nAcme,Analyst") });
    expect(() => readLinkedInExport(deep)).toThrow(LinkedInExportError);
  });

  it("rejects non-ZIP data, unrelated ZIPs and oversized profile files", () => {
    expect(() => readLinkedInExport(strToU8("not a zip"))).toThrow(LinkedInExportError);
    expect(() => readLinkedInExport(zipSync({ "notes.txt": strToU8("hi") }))).toThrow(/No Profile.csv/);
    const big = zipSync({ "Positions.csv": new Uint8Array(6 * 1024 * 1024).fill(65) }, { level: 9 });
    expect(() => readLinkedInExport(big)).toThrow(/too large/);
  });
});

describe("LinkedIn facts", () => {
  const profile = () => readLinkedInExport(fixtureZip());

  it("builds roles, education, skills and attributed recommendations", () => {
    const c = linkedInCandidates(profile(), { includeFreeText: true });
    const texts = c.map((x) => `${x.type}: ${x.text}`);
    expect(texts).toContain("role: Senior Product Operations Manager at Halcyon Freight, Mar 2022 to present (Leeds, United Kingdom).");
    expect(texts).toContain("role: Product Operations Analyst at Brightwater Parcel, Jun 2019 to Feb 2022 (Manchester, United Kingdom).");
    expect(texts).toContain("education: BSc Industrial Engineering, Lakeshore Polytechnic (2015 to 2019).");
    expect(texts).toContain("skill: Skill: Forecasting (fictional)");
    expect(texts).toContain("skill: Language: Spanish (Professional working proficiency)");
    expect(texts.some((t) => t.startsWith("metric: At Halcyon Freight, as Senior Product Operations Manager: Led the migration"))).toBe(true);
    expect(texts.some((t) => t.startsWith("achievement: At Halcyon Freight, as Senior Product Operations Manager: Coached analysts"))).toBe(true);
    const rec = c.find((x) => x.type === "recommendation");
    expect(rec?.text).toMatch(/^Jordan Avery, VP Operations at Halcyon Freight wrote in a LinkedIn recommendation \(04\/12\/23\): "Sam turned/);
    expect(c.some((x) => x.text.includes("hidden recommendation"))).toBe(false);
  });

  it("leaves job descriptions out when Claude will read them", () => {
    const c = linkedInCandidates(profile(), { includeFreeText: false });
    expect(c.some((x) => x.type === "metric" || x.type === "achievement")).toBe(false);
  });

  it("splits descriptions into bullets", () => {
    expect(descriptionLines("• Grew revenue 20% in a year • Hired a team of five people\n- Short\n1. Opened the Leeds depot on time")).toEqual([
      "Grew revenue 20% in a year",
      "Hired a team of five people",
      "Opened the Leeds depot on time",
    ]);
  });

  it("removes contact details before text leaves the computer", () => {
    const out = redactContactDetails("Contact sam.rivera@example.com +44 7700 900123 www.linkedin.com/in/sam-rivera-fictional\n2019 - 2022 grew 6 to 14");
    expect(out).not.toMatch(/example\.com|7700|linkedin\.com/);
    expect(out).toContain("2019 - 2022 grew 6 to 14");
  });
});

describe("fact de-duplication", () => {
  const d = () =>
    new FactMatcher([
      { type: "role", text: "Served as Senior Product Operations Manager at Halcyon Freight from 2022 to present." },
      { type: "skill", text: "Skilled in SQL, process mapping and stakeholder management." },
      { type: "metric", text: "At Halcyon Freight, cut invoice disputes by 28% in two quarters." },
      { type: "education", text: "BSc Industrial Engineering from Lakeshore Polytechnic, 2019." },
    ]);

  it("skips facts the CV already gave, worded differently", () => {
    const x = d();
    expect(x.isDuplicate({ type: "role", text: "Senior Product Operations Manager at Halcyon Freight, Mar 2022 to present.", keys: ["Senior Product Operations Manager", "Halcyon Freight"] })).toBe(true);
    expect(x.isDuplicate({ type: "skill", text: "Skill: SQL", keys: ["SQL"] })).toBe(true);
    expect(x.isDuplicate({ type: "skill", text: "Skill: Process Mapping", keys: ["Process Mapping"] })).toBe(true);
    expect(x.isDuplicate({ type: "education", text: "BSc Industrial Engineering, Lakeshore Polytechnic (2015 to 2019).", keys: ["BSc Industrial Engineering", "Lakeshore Polytechnic"] })).toBe(true);
    expect(x.isDuplicate({ type: "metric", text: "At Halcyon Freight cut invoice disputes by 28% in two quarters" })).toBe(true);
  });

  it("keeps new facts, including look-alikes of another type or employer", () => {
    const x = d();
    expect(x.isDuplicate({ type: "skill", text: "Skill: Forecasting", keys: ["Forecasting"] })).toBe(false);
    expect(x.isDuplicate({ type: "skill", text: "Skill: PostgreSQL", keys: ["PostgreSQL"] })).toBe(false);
    expect(x.isDuplicate({ type: "role", text: "Product Operations Analyst at Brightwater Parcel, 2019 to 2022.", keys: ["Product Operations Analyst", "Brightwater Parcel"] })).toBe(false);
    expect(x.isDuplicate({ type: "metric", text: "At Brightwater Parcel, returns handling cost fell 12% year over year." })).toBe(false);
  });

  it("calls word-for-word repeats the same and rewordings similar, with the fact they match", () => {
    const x = d();
    expect(x.match({ type: "metric", text: "At Halcyon Freight, cut invoice disputes by 28% in two quarters." })).toMatchObject({ level: "same", score: 1 });
    expect(x.match({ type: "skill", text: "Skill: SQL", keys: ["SQL"] })).toMatchObject({
      level: "similar",
      existing: { text: "Skilled in SQL, process mapping and stakeholder management." },
    });
    expect(x.match({ type: "skill", text: "Skill: Forecasting", keys: ["Forecasting"] })).toBeNull();
  });
});

describe("LinkedIn import", () => {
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

  it("imports the ZIP without Claude, unverified, flagging facts like ones already in the profile", async () => {
    const { db } = ctx.database;
    const typed = addFact(db, { type: "skill", text: "Skilled in SQL and process mapping." });
    const first = await importLinkedInExport(ctx, { fileName: "export.zip", data: fixtureZip() }, null);
    // "Skill: SQL" and "Skill: Process Mapping" look like the typed fact: added, but flagged against it.
    expect(first.skipped).toBe(0);
    expect(first.similar).toBe(2);
    expect(first.added).toBeGreaterThan(8);
    const imported = listFacts(db).filter((f) => f.sourceDocId === first.docId);
    expect(imported.filter((f) => f.similarToId === typed).map((f) => f.text)).toEqual(["Skill: SQL", "Skill: Process Mapping"]);
    expect(imported.every((f) => !f.verified)).toBe(true);
    expect(imported.find((f) => f.type === "recommendation")?.sourceQuote).toContain("weekly rhythm");
    expect(imported[0]?.sourceTitle).toMatch(/^LinkedIn export/);

    // The stored original holds only the profile files.
    const doc = db.select().from(sourceDocuments).get()!;
    expect(doc.kind).toBe("linkedin");
    expect(doc.status).toBe("parsed");
    const stored = unzipSync(new Uint8Array(await ctx.files.read(doc.fileId!)));
    expect(Object.keys(stored)).not.toContain("messages.csv");
    expect(Object.keys(stored)).not.toContain("Connections.csv");
    expect(doc.parsedText).not.toContain("PRIVATE MESSAGE");

    // Importing the same export again adds nothing: every line is there word for word.
    const again = await importLinkedInExport(ctx, { fileName: "export.zip", data: fixtureZip() }, null);
    expect(again.added).toBe(0);
    expect(again.skipped).toBe(first.added);
    const second = db.select().from(sourceDocuments).all().find((d) => d.id === again.docId);
    expect(second?.status).toBe("reviewed");
  });

  it("sends only job descriptions and the About section to Claude, and keeps its non-role facts", async () => {
    const { client, parse } = fakeClient({
      facts: [
        { type: "metric", text: "At Halcyon Freight, cut invoice disputes by 28% in two quarters.", sourceQuote: "cut invoice disputes by 28% in two quarters" },
        { type: "role", text: "Senior Product Operations Manager at Halcyon Freight.", sourceQuote: "Senior Product Operations Manager" },
      ],
    });
    const result = await importLinkedInExport(ctx, { fileName: "export.zip", data: fixtureZip() }, client);
    expect(result.claudeFailed).toBe(false);
    const sent = sentText(parse);
    expect(sent).toContain("Led the migration of carrier invoicing");
    expect(sent).toContain("I make product teams faster");
    expect(sent).not.toContain("weekly rhythm"); // recommendations stay local
    expect(sent).not.toContain("Lakeshore");
    expect(sent).not.toContain("PRIVATE MESSAGE");
    const imported = listFacts(ctx.database.db).filter((f) => f.sourceDocId === result.docId);
    expect(imported.filter((f) => f.type === "role")).toHaveLength(2); // from the CSV, not Claude
    expect(imported.some((f) => f.text === "At Halcyon Freight, cut invoice disputes by 28% in two quarters.")).toBe(true);
    expect(imported.some((f) => f.text.startsWith("At Halcyon Freight, as Senior"))).toBe(false);
  });

  it("falls back to splitting by line when Claude fails", async () => {
    const parse = vi.fn(async () => {
      throw Object.assign(new Error("overloaded"), { status: 529 });
    });
    const client = new ClaudeClient({ sdk: { beta: { messages: { parse } } } as unknown as Anthropic });
    const result = await importLinkedInExport(ctx, { fileName: "export.zip", data: fixtureZip() }, client);
    expect(result.claudeFailed).toBe(true);
    expect(listFacts(ctx.database.db).some((f) => f.text.startsWith("At Halcyon Freight, as Senior"))).toBe(true);
  });

  it("deletes ticked facts in bulk and marks their document reviewed when none are left open", async () => {
    const result = await importLinkedInExport(ctx, { fileName: "export.zip", data: fixtureZip() }, null);
    const ids = listFacts(ctx.database.db).map((f) => f.id);
    expect(deleteFacts(ctx.database.db, ids)).toBe(result.added);
    const doc = ctx.database.db.select().from(sourceDocuments).get()!;
    expect(doc.status).toBe("reviewed");
    expect(() => deleteFacts(ctx.database.db, [])).toThrow();
  });

  it("imports the profile PDF through Claude with contact details removed", async () => {
    const pdf = makePdf("Sam Rivera sam.rivera@example.com Senior Product Operations Manager Halcyon Freight");
    const { client, parse } = fakeClient({
      facts: [{ type: "role", text: "Senior Product Operations Manager at Halcyon Freight.", sourceQuote: "Senior Product Operations Manager Halcyon Freight" }],
    });
    const result = await importLinkedInPdf(ctx, { fileName: "Profile.pdf", data: pdf }, client);
    expect(result.added).toBe(1);
    expect(sentText(parse)).not.toContain("sam.rivera@example.com");
    expect(listFacts(ctx.database.db)[0]?.sourceTitle).toMatch(/^LinkedIn profile PDF/);
  });
});

/** A minimal one-page PDF with one line of text (fictional content). */
function makePdf(text: string): Buffer {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    "",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  const stream = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`;
  objects[3] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}
