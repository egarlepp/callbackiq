import http from "node:http";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ClaudeClient } from "@/lib/ai/client";
import { fitPack, MAX_PACK_ITEM_CHARS, resolvePackHighlights, type PackOutput } from "@/lib/ai/pack-highlights";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { companyPackAssessments, companyPackItems, encryptedFiles } from "@/lib/db/schema";
import { allowsFraming, safeDownload, SafeFetchError, type SafeDownload } from "@/lib/ingest/safe-fetch";
import { findOrCreateCompany } from "@/lib/services/companies";
import {
  addToPack,
  assessPack,
  companyPack,
  deleteCompanyAndPack,
  deletePackItem,
  packCounts,
  packFile,
  packText,
  packUrl,
  readPackLinkAgain,
  type PackFetcher,
} from "@/lib/services/company-pack";
import { createJob } from "@/lib/services/jobs";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// A made-up company and guide only.
const GUIDE = "# Fernbrook candidate guide\n\nWe hold four conversations. Bring one project you are proud of.\nWe reply within 3 working days.";
const PAGE = `<html><head><title>How we hire</title></head><body><h1>How we hire</h1><p>${"We look for curious people who write things down. ".repeat(3)}</p></body></html>`;

const page = (over: Partial<SafeDownload> = {}): SafeDownload => ({
  url: "https://fernbrook.example/hiring",
  status: 200,
  contentType: "text/html; charset=utf-8",
  frameable: true,
  body: Buffer.from(PAGE),
  ...over,
});
const fetcher = (result: Partial<SafeDownload> | Error): PackFetcher => async () => {
  if (result instanceof Error) throw result;
  return page(result);
};
const none = { title: "", files: [], links: [], text: "" };
const guide = (name = "guide.md", text = GUIDE) => ({ name, data: Buffer.from(text) });

const answer = (over: Partial<PackOutput> = {}): PackOutput => ({
  summary: "Four conversations.",
  stages: [{ name: "Craft chat", text: "Walk through a project", bring: "One project", quote: "Bring one project you are proud of." }],
  lookFor: [],
  prepare: [],
  practical: [{ text: "They reply in 3 working days", quote: "we reply within 3 working days" }],
  company: [],
  questions: ["What makes the fourth conversation different?"],
  ...over,
});

describe("company interview pack", () => {
  let runtime: AppRuntime;
  let cleanup: () => void;
  let ctx: UnlockedContext;
  let companyId: string;

  beforeEach(async () => {
    let dir: string;
    ({ dir, cleanup } = makeTempDir());
    runtime = new AppRuntime(loadConfig({ CALLBACKIQ_DATA_DIR: dir }));
    await runtime.setup(PASSPHRASE, FAST_KDF);
    ctx = runtime.require();
    companyId = findOrCreateCompany(ctx.database.db, "Fernbrook").id;
  });
  afterEach(() => {
    runtime.lock();
    cleanup();
  });
  const items = () => companyPack(ctx.database.db, companyId).items;

  it("adds files, links and text in one go, and skips what is already there", async () => {
    const input = { ...none, files: [guide()], links: ["fernbrook.example/hiring", ""], text: "Dana from recruiting\nAsk for the side door." };
    expect(await addToPack(ctx, companyId, input, fetcher({}))).toEqual({ added: 3, skipped: 0 });
    expect(items().map((i) => [i.kind, i.title, i.view, i.hasText])).toEqual([
      ["file", "guide", "text", true],
      ["link", "How we hire", "link", true],
      ["text", "Dana from recruiting", "text", true],
    ]);
    expect(packText(ctx.database.db, companyId, items()[1]!.id)?.match(/How we hire/g)).toHaveLength(1);
    expect(await addToPack(ctx, companyId, { ...input, text: "" }, fetcher({}))).toEqual({ added: 0, skipped: 2 });
    expect(packCounts(ctx.database.db).get(companyId)).toBe(3);
    expect(ctx.database.db.select().from(encryptedFiles).all()).toHaveLength(1);
  });

  it("uses the title only when one thing is added, and refuses an empty form", async () => {
    await addToPack(ctx, companyId, { ...none, title: "Candidate guide", files: [guide()] });
    expect(items()[0]?.title).toBe("Candidate guide");
    await expect(addToPack(ctx, companyId, none)).rejects.toThrow("Choose a file");
  });

  it("saves a copy of a PDF behind a link, so it opens like an uploaded one", async () => {
    const body = Buffer.from("%PDF-1.4 not a real document");
    await addToPack(ctx, companyId, { ...none, links: ["https://fernbrook.example/files/Candidate%20Guide.pdf"] }, fetcher({ url: "https://fernbrook.example/files/Candidate%20Guide.pdf", contentType: "application/octet-stream", body }));
    const [item] = items();
    expect(item).toMatchObject({ kind: "link", view: "pdf", title: "Candidate Guide", hasText: false });
    expect(await packFile(ctx, companyId, item!.id)).toMatchObject({ inline: true, mimeType: "application/pdf", data: body });
  });

  it("keeps a link it cannot read or frame, with the reason", async () => {
    await addToPack(ctx, companyId, { ...none, links: ["https://a.example"] }, fetcher({ frameable: false }));
    await addToPack(ctx, companyId, { ...none, links: ["https://b.example"] }, fetcher(new SafeFetchError("HTTP_STATUS", "b.example answered 403", 403)));
    await addToPack(ctx, companyId, { ...none, links: ["https://c.example"] }, fetcher({ body: Buffer.from("<html><body><div id=app></div></body></html>") }));
    const [blocked, failed, empty] = items();
    expect(blocked).toMatchObject({ frameable: false, hasText: true, readNote: null });
    expect(failed).toMatchObject({ title: "b.example", frameable: null, hasText: false, readNote: "The app could not read this link. b.example answered 403." });
    expect(empty).toMatchObject({ frameable: true, hasText: false });
  });

  it("never fetches or keeps an address on this computer or network", async () => {
    for (const link of ["http://127.0.0.1:3000/", "localhost:3000", "http://192.168.1.4/", "javascript:alert(1)", "file:///etc/passwd"]) {
      await expect(addToPack(ctx, companyId, { ...none, links: [link] }), link).rejects.toBeInstanceOf(SafeFetchError);
    }
    expect(items()).toHaveLength(0);
    expect(packUrl("fernbrook.example/hiring")).toBe("https://fernbrook.example/hiring");
  });

  it("only shows PDFs and pictures inline, whatever an upload claims to be", async () => {
    await addToPack(ctx, companyId, { ...none, files: [guide("page.html", "<script>alert(1)</script><p>Hi</p>"), guide("drawing.svg", "<svg/>")] });
    for (const i of items()) expect((await packFile(ctx, companyId, i.id))?.inline).toBe(false);
  });

  it("reads a link again, but keeps the saved copy when the page is gone", async () => {
    await addToPack(ctx, companyId, { ...none, links: ["https://a.example"] }, fetcher({}));
    const id = items()[0]!.id;
    await readPackLinkAgain(ctx, companyId, id, fetcher({ body: Buffer.from(PAGE.replaceAll("curious", "careful")) }));
    expect(packText(ctx.database.db, companyId, id)).toContain("careful");
    await expect(readPackLinkAgain(ctx, companyId, id, fetcher(new SafeFetchError("HTTP_STATUS", "a.example answered 404", 404)))).rejects.toThrow("The copy saved before is kept");
    expect(packText(ctx.database.db, companyId, id)).toContain("careful");
  });

  it("keeps one company's items out of reach of another's address", async () => {
    await addToPack(ctx, companyId, { ...none, files: [guide()] });
    const other = findOrCreateCompany(ctx.database.db, "Halcyon Freight").id;
    const id = items()[0]!.id;
    expect(await packFile(ctx, other, id)).toBeNull();
    expect(packText(ctx.database.db, other, id)).toBeNull();
    await expect(deletePackItem(ctx, other, id)).rejects.toThrow("no longer in the pack");
  });

  it("deletes the encrypted file with its item, and every file with the company", async () => {
    const { db } = ctx.database;
    await addToPack(ctx, companyId, { ...none, files: [guide(), guide("second.md", "Another page")] });
    const [first] = db.select().from(encryptedFiles).all();
    const item = db.select().from(companyPackItems).where(eq(companyPackItems.fileId, first!.id)).get()!;
    await deletePackItem(ctx, companyId, item.id);
    await expect(ctx.files.read(first!.id)).rejects.toThrow();
    const [left] = db.select().from(encryptedFiles).all();
    await deleteCompanyAndPack(ctx, companyId);
    expect(db.select().from(encryptedFiles).all()).toHaveLength(0);
    expect(db.select().from(companyPackItems).all()).toHaveLength(0);
    await expect(ctx.files.read(left!.id)).rejects.toThrow();
  });

  it("leaves the pack alone when the company cannot be deleted", async () => {
    await addToPack(ctx, companyId, { ...none, files: [guide()] });
    await createJob(ctx, { companyId, role: "Solutions Engineer" });
    await expect(deleteCompanyAndPack(ctx, companyId)).rejects.toThrow();
    expect((await packFile(ctx, companyId, items()[0]!.id))?.data.toString()).toBe(GUIDE);
  });

  it("saves the assessment, marks it out of date after a change, and drops it with the last item", async () => {
    const { db } = ctx.database;
    let input = "";
    const client = { generateStructured: async (r: { input: string }) => ((input = r.input), { data: answer(), model: "test-model" }) } as unknown as ClaudeClient;
    await expect(assessPack(db, client, companyId)).rejects.toThrow("Nothing in this pack has text");
    await addToPack(ctx, companyId, { ...none, files: [guide()] });
    await assessPack(db, client, companyId);
    expect(input).toContain('<document title="guide">');
    const first = companyPack(db, companyId).assessment!;
    expect(first).toMatchObject({ outdated: false, model: "test-model" });
    expect(first.highlights.practical[0]).toMatchObject({ from: "guide" });
    await addToPack(ctx, companyId, { ...none, text: "Parking is behind the building" });
    expect(companyPack(db, companyId).assessment?.outdated).toBe(true);
    await assessPack(db, client, companyId);
    expect(companyPack(db, companyId).assessment?.outdated).toBe(false);
    for (const i of items()) await deletePackItem(ctx, companyId, i.id);
    expect(db.select().from(companyPackAssessments).all()).toHaveLength(0);
  });
});

describe("pack highlights", () => {
  const docs = [{ id: "1", title: "Guide", text: GUIDE }];

  it("keeps a quote only when the pack really says it", () => {
    const h = resolvePackHighlights(answer({ company: [{ text: "Founded in 1911", quote: "founded in 1911" }] }), docs);
    expect(h.stages[0]).toMatchObject({ from: "Guide" });
    expect(h.company[0]).toEqual({ text: "Founded in 1911", quote: "", from: "" });
  });

  it("drops repeats across the lists", () => {
    const line = { text: "Bring one project", quote: "" };
    const h = resolvePackHighlights(answer({ prepare: [line, line], practical: [line] }), docs);
    expect(h.prepare).toHaveLength(1);
    expect(h.practical).toHaveLength(0);
  });

  it("cuts a long item and says so", () => {
    const [long] = fitPack([{ id: "1", title: "Long", text: "a".repeat(MAX_PACK_ITEM_CHARS + 1) }]);
    expect(long).toMatchObject({ cut: true });
    expect(long?.text).toHaveLength(MAX_PACK_ITEM_CHARS);
  });
});

describe("framing and downloads", () => {
  it("follows the site's framing headers", () => {
    expect(allowsFraming({})).toBe(true);
    expect(allowsFraming({ "x-frame-options": "SAMEORIGIN" })).toBe(false);
    expect(allowsFraming({ "content-security-policy": "default-src 'self'; frame-ancestors 'self'" })).toBe(false);
    expect(allowsFraming({ "content-security-policy": "frame-ancestors https:" })).toBe(false);
    expect(allowsFraming({ "content-security-policy": "frame-ancestors *", "x-frame-options": "DENY" })).toBe(true);
    expect(allowsFraming({ "content-security-policy": "default-src 'self'" })).toBe(true);
  });

  it("refuses a local server even when it is running", async () => {
    const server = http.createServer((_, res) => res.end("private"));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const { port } = server.address() as { port: number };
    await expect(safeDownload(`http://127.0.0.1:${port}/`)).rejects.toBeInstanceOf(SafeFetchError);
    await new Promise((r) => server.close(r));
  });
});
