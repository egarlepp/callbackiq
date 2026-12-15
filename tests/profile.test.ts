import type Anthropic from "@anthropic-ai/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClaudeClient } from "@/lib/ai/client";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { FACT_TYPES, sourceDocuments } from "@/lib/db/schema";
import { FACT_TYPE_ORDER, groupFacts, type FactView } from "@/app/profile/fact-types";
import { addFact, deleteFact, listFacts, runFactExtraction, updateFact, verifyAllFrom, verifyFacts } from "@/lib/services/profile";
import { listSources, storeProfileDocument } from "@/lib/services/sources";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

const usage = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0 };
function fakeClient(parsed: unknown) {
  const parse = vi.fn(async () => ({ stop_reason: "end_turn", parsed_output: parsed, model: "claude-opus-5-5", usage }));
  return new ClaudeClient({ sdk: { beta: { messages: { parse } } } as unknown as Anthropic });
}

const cvText = "Sam Rivera (fictional). Operations Manager, Halcyon Freight, 2020 to present. Cut invoice disputes 28%.";
const extracted = {
  facts: [
    { type: "role", text: "Operations Manager at Halcyon Freight since 2020.", sourceQuote: "Operations Manager, Halcyon Freight, 2020 to present" },
    { type: "metric", text: "At Halcyon Freight, cut invoice disputes by 28%.", sourceQuote: "Cut invoice disputes 28%" },
    { type: "metric", text: "At Halcyon Freight, cut invoice disputes by 28%.", sourceQuote: "duplicate" },
  ],
};

describe("profile facts", () => {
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

  const store = () =>
    storeProfileDocument(ctx, { kind: "cv", title: "CV", fileName: "cv.pdf", original: Buffer.from("%PDF-fake"), text: cvText });

  it("stores the original encrypted and keeps CVs out of the transcript list", async () => {
    const id = await store();
    const doc = ctx.database.db.select().from(sourceDocuments).get()!;
    expect(doc.id).toBe(id);
    expect(doc.format).toBe("pdf");
    expect((await ctx.files.read(doc.fileId!)).toString()).toBe("%PDF-fake");
    expect(listSources(ctx.database.db)).toHaveLength(0);
    expect(listSources(ctx.database.db, ["cv", "linkedin"])).toHaveLength(1);
    await expect(
      storeProfileDocument(ctx, { kind: "cv", title: "Empty", fileName: "e.pdf", original: Buffer.from("x"), text: "  " }),
    ).rejects.toThrow(/No readable text/);
  });

  it("extracts facts unverified, de-duplicated, and runs only once per document", async () => {
    const id = await store();
    expect(await runFactExtraction(ctx, fakeClient(extracted), id)).toEqual({ ok: true, added: 2, same: 0, similar: 0 });
    const list = listFacts(ctx.database.db);
    expect(list).toHaveLength(2);
    expect(list.every((f) => !f.verified && f.sourceTitle === "CV")).toBe(true);
    expect(list.find((f) => f.type === "metric")?.sourceQuote).toBe("Cut invoice disputes 28%");
    expect(await runFactExtraction(ctx, fakeClient(extracted), id)).toEqual({ ok: false, code: "ALREADY_REVIEWED" });
  });

  it("only the user's edits verify facts; typed facts are verified; delete removes", async () => {
    const id = await store();
    await runFactExtraction(ctx, fakeClient(extracted), id);
    const [first, second] = listFacts(ctx.database.db);
    updateFact(ctx.database.db, first!.id, { text: "Ops Manager, Halcyon Freight, 2020 to now.", type: "role", verified: true });
    expect(listFacts(ctx.database.db, { verified: true }).map((f) => f.text)).toEqual(["Ops Manager, Halcyon Freight, 2020 to now."]);
    expect(() => updateFact(ctx.database.db, first!.id, { text: "", type: "role", verified: true })).toThrow();

    const typed = addFact(ctx.database.db, { text: "Speaks Spanish fluently (fictional).", type: "other" });
    expect(listFacts(ctx.database.db, { verified: true }).some((f) => f.id === typed)).toBe(true);

    deleteFact(ctx.database.db, second!.id);
    expect(verifyAllFrom(ctx.database.db, id)).toBe(0);
    expect(listFacts(ctx.database.db, { verified: false })).toHaveLength(0);
    expect(ctx.database.db.select().from(sourceDocuments).get()?.status).toBe("reviewed");
  });

  it("verifies only the ticked facts and marks the document reviewed once none are left", async () => {
    const id = await store();
    await runFactExtraction(ctx, fakeClient(extracted), id);
    const [first, second] = listFacts(ctx.database.db);
    const typed = addFact(ctx.database.db, { text: "Speaks Spanish fluently (fictional).", type: "other" });

    // Duplicates and already-verified ids are ignored in the count.
    expect(verifyFacts(ctx.database.db, [first!.id, first!.id, typed])).toBe(1);
    expect(listFacts(ctx.database.db, { verified: false }).map((f) => f.id)).toEqual([second!.id]);
    expect(ctx.database.db.select().from(sourceDocuments).get()?.status).toBe("parsed");

    expect(verifyFacts(ctx.database.db, [second!.id])).toBe(1);
    expect(listFacts(ctx.database.db, { verified: false })).toHaveLength(0);
    expect(ctx.database.db.select().from(sourceDocuments).get()?.status).toBe("reviewed");
    // Text is never changed by a bulk verify.
    expect(listFacts(ctx.database.db).find((f) => f.id === second!.id)?.text).toBe(second!.text);
  });

  it("rejects an empty or oversized bulk selection and ignores unknown ids", () => {
    expect(() => verifyFacts(ctx.database.db, [])).toThrow(/at least one/);
    expect(() => verifyFacts(ctx.database.db, Array.from({ length: 1001 }, (_, i) => `id-${i}`))).toThrow(/at most/);
    expect(verifyFacts(ctx.database.db, ["no-such-fact"])).toBe(0);
  });

  it("keeps only an error code when extraction fails", async () => {
    const id = await store();
    expect(await runFactExtraction(ctx, fakeClient({ wrong: true }), id)).toEqual({ ok: false, code: "INVALID_OUTPUT" });
    expect(listFacts(ctx.database.db)).toHaveLength(0);
  });
});

describe("fact groups on the Profile page", () => {
  const fact = (id: string, type: FactView["type"], verified: boolean): FactView => ({
    id,
    type,
    text: `Fictional fact ${id}`,
    sourceQuote: null,
    sourceTitle: null,
    verified,
  });

  it("lists every schema fact type in its display order", () => {
    expect([...FACT_TYPE_ORDER].sort()).toEqual([...FACT_TYPES].sort());
  });

  it("groups by type in display order, unverified first, skipping empty types", () => {
    const groups = groupFacts([fact("a", "metric", true), fact("b", "achievement", false), fact("c", "metric", false)]);
    expect(groups.map((g) => g.type)).toEqual(["achievement", "metric"]);
    expect(groups[1]!.facts.map((f) => f.id)).toEqual(["c", "a"]);
    expect(groups[1]!.open).toEqual(["c"]);
  });
});
