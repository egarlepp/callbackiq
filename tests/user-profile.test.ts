import { readFileSync } from "node:fs";
import path from "node:path";
import { sql } from "drizzle-orm";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { initials } from "@/components/app-header";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { encryptedFiles, facts, sourceDocuments } from "@/lib/db/schema";
import { parsePlaybookHtml } from "@/lib/ingest/playbook";
import { addImportedFacts } from "@/lib/services/fact-import";
import { addRound, createJob } from "@/lib/services/jobs";
import {
  normalizeGithubUrl,
  normalizePortfolioUrl,
  careerTimeline,
  factsToVerifyCount,
  getUserProfile,
  listProofPoints,
  profileEditSchema,
  profileImports,
  profilePhotoFile,
  profileStats,
  removeProfilePhoto,
  roleRecency,
  saveUserProfile,
  setProfilePhoto,
  PHOTO_SIZE,
  sniffImageType,
  squarePhoto,
} from "@/lib/services/user-profile";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// The first bytes of a PNG, a JPEG and a WebP, for the sniffing test. Synthetic.
const PNG = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000", "hex");
const JPEG = Buffer.from("ffd8ffe000104a464946", "hex");
const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBPVP8 ")]);

/** A synthetic portrait: red top quarter ("head"), blue below. */
function portrait(format: "png" | "jpeg", width = 1200, height = 2400): Promise<Buffer> {
  const head = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#0000ff"/><rect width="100%" height="${height / 4}" fill="#ff0000"/></svg>`);
  const img = sharp(head);
  return (format === "png" ? img.png() : img.jpeg()).toBuffer();
}

describe("profile helpers", () => {
  it("knows images by their first bytes, not their name", () => {
    expect(sniffImageType(PNG)).toBe("image/png");
    expect(sniffImageType(JPEG)).toBe("image/jpeg");
    expect(sniffImageType(WEBP)).toBe("image/webp");
    expect(sniffImageType(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"))).toBeNull();
    expect(sniffImageType(Buffer.from("GIF89a"))).toBeNull();
  });

  it("stores a sharp 512px square photo framed from the top, upright, with no metadata", async () => {
    // A landscape JPEG tagged "rotate 90" with GPS-like metadata: comes out upright, square, clean.
    const tagged = await sharp(await portrait("jpeg", 2400, 1200))
      .withMetadata({ orientation: 6 })
      .withExifMerge({ IFD0: { Copyright: "Synthetic test", ImageDescription: "secret place" } })
      .jpeg()
      .toBuffer();
    const out = await squarePhoto(tagged);
    const meta = await sharp(out).metadata();
    expect(meta).toMatchObject({ format: "webp", width: PHOTO_SIZE, height: PHOTO_SIZE });
    expect(meta.exif).toBeUndefined();
    expect(meta.orientation).toBeUndefined();
    expect(out.includes(Buffer.from("secret place"))).toBe(false);

    // A tall portrait keeps its top: the red "head" band shows in the top rows.
    const tall = await squarePhoto(await portrait("png"));
    const { data, info } = await sharp(tall).raw().toBuffer({ resolveWithObject: true });
    const px = (y: number) => [...data.subarray((y * info.width + 256) * info.channels, (y * info.width + 256) * info.channels + 3)];
    expect(px(20)[0]).toBeGreaterThan(200); // red at the top: head kept
    expect(px(500)[2]).toBeGreaterThan(200); // blue lower down

    await expect(squarePhoto(Buffer.from("not an image"))).rejects.toMatchObject({ code: "NOT_AN_IMAGE" });
  });

  it("orders roles by the latest year they mention, current job first", () => {
    expect(roleRecency("Director at Northwind, Jan 2021 to present.")).toBe(9999);
    expect(roleRecency("Manager at Bluepeak, 2017 to 2021.")).toBe(2021);
    expect(roleRecency("Engineer at Harbor Systems.")).toBe(0);
  });

  it("makes initials from a name", () => {
    expect(initials("Jordan Avery")).toBe("JA");
    expect(initials("Jordan Q. Avery")).toBe("JA");
    expect(initials("jordan")).toBe("J");
    expect(initials(null)).toBe("");
  });

  it("checks the profile form", () => {
    const ok = profileEditSchema.parse({ name: " Jordan Avery ", headline: "", location: "Denver", regions: ["NAM"], targetRole: "", about: "" });
    expect(ok).toEqual({ name: "Jordan Avery", headline: null, location: "Denver", regions: ["NAM"], targetRole: null, about: null, githubUrl: null, portfolioUrl: null });
    expect(profileEditSchema.safeParse({ name: "x".repeat(121), headline: "", location: "", regions: [], targetRole: "", about: "" }).success).toBe(false);
  });

  it("normalizes GitHub and portfolio links and refuses anything else", () => {
    for (const typed of ["octo-cat", "@octo-cat", "github.com/octo-cat", "https://github.com/octo-cat/", "http://www.github.com/octo-cat"]) {
      expect(normalizeGithubUrl(typed), typed).toBe("https://github.com/octo-cat");
    }
    for (const bad of ["https://gitlab.com/octo", "https://github.com/octo/repo", "github.com.evil.dev/octo", "-bad-", "javascript:alert(1)"]) {
      expect(normalizeGithubUrl(bad), bad).toBeNull();
    }
    expect(normalizePortfolioUrl("jordan-avery.dev")).toBe("https://jordan-avery.dev/");
    expect(normalizePortfolioUrl("https://example.com/work#top")).toBe("https://example.com/work");
    for (const bad of ["javascript:alert(1)", "file:///etc/passwd", "ftp://example.com", "https://user:pw@example.com", "localhost"]) {
      expect(normalizePortfolioUrl(bad), bad).toBeNull();
    }
    const parsed = profileEditSchema.safeParse({ name: "", headline: "", location: "", regions: [], targetRole: "", about: "", githubUrl: "gitlab.com/x" });
    expect(parsed.success).toBe(false);
  });
});

describe("user profile", () => {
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

  it("saves the card at the top of the page, regions without repeats", () => {
    const { db } = ctx.database;
    expect(getUserProfile(db)).toMatchObject({ name: null, regions: [], hasPhoto: false, photoVersion: null });
    saveUserProfile(db, { name: "Jordan Avery", headline: "Director of SE", location: null, regions: ["NAM", "EMEA", "NAM"], targetRole: null, about: "Hi.", githubUrl: null, portfolioUrl: null });
    saveUserProfile(db, { ...getUserProfile(db), location: "Denver" });
    expect(getUserProfile(db)).toMatchObject({ name: "Jordan Avery", location: "Denver", regions: ["NAM", "EMEA"], about: "Hi." });
  });

  it("keeps the photo encrypted, replaces it cleanly and refuses non-images", async () => {
    const { db } = ctx.database;
    await setProfilePhoto(ctx, await portrait("png"));
    const first = profilePhotoFile(db)!;
    expect(first.mimeType).toBe("image/webp");
    const stored = await ctx.files.read(first.fileId);
    expect(sniffImageType(stored)).toBe("image/webp");
    expect(readFileSync(ctx.files.pathFor(first.fileId)).includes(Buffer.from("WEBPVP8"))).toBe(false);
    expect(getUserProfile(db).hasPhoto).toBe(true);

    await setProfilePhoto(ctx, await portrait("jpeg"));
    const second = profilePhotoFile(db)!;
    expect(second.mimeType).toBe("image/webp");
    expect(db.select().from(encryptedFiles).all().map((f) => f.id)).toEqual([second.fileId]);
    await expect(ctx.files.read(first.fileId)).rejects.toThrow();

    await expect(setProfilePhoto(ctx, Buffer.from("not an image"))).rejects.toMatchObject({ code: "NOT_AN_IMAGE" });
    // Right first bytes, broken body: sharp refuses it, nothing is stored.
    await expect(setProfilePhoto(ctx, JPEG)).rejects.toMatchObject({ code: "NOT_AN_IMAGE" });
    await expect(setProfilePhoto(ctx, Buffer.alloc(0))).rejects.toMatchObject({ code: "EMPTY" });
    await expect(setProfilePhoto(ctx, Buffer.concat([PNG, Buffer.alloc(20 * 1024 * 1024)]))).rejects.toMatchObject({ code: "TOO_LARGE" });
    expect(profilePhotoFile(db)?.fileId).toBe(second.fileId);

    await removeProfilePhoto(ctx);
    expect(profilePhotoFile(db)).toBeNull();
    expect(db.select().from(encryptedFiles).all()).toHaveLength(0);
    expect(getUserProfile(db).hasPhoto).toBe(false);
  });

  it("counts facts, proof points, jobs and the average round reached", async () => {
    const { db } = ctx.database;
    const empty = profileStats(db, "2026-12-14");
    expect(empty).toEqual({ verifiedFacts: 0, factsToVerify: 0, proofPoints: 0, bestAnswers: 0, jobsApplied: 0, avgRound: null });

    const a = await createJob(ctx, { company: "Larkspur Data", role: "Director of SE", stage: "screen", round: { name: "Recruiter screen", date: "2026-12-01", time: null, interviewers: [], notes: null } });
    addRound(db, a, { name: "Hiring manager", date: "2026-12-08", time: null, interviewers: [], notes: null });
    await createJob(ctx, { company: "Quillon Labs", role: "VP Solutions", stage: "applied" });
    addImportedFacts(db, null, [
      { type: "metric", text: "RAMP: SE ramp cut from 8 to 5 months", proofLabel: "RAMP" },
      { type: "skill", text: "Skill: Discovery" },
    ]);
    const stats = profileStats(db, "2026-12-14");
    expect(stats).toMatchObject({ verifiedFacts: 0, factsToVerify: 2, proofPoints: 1, jobsApplied: 2, avgRound: 1 });
    expect(factsToVerifyCount(db)).toBe(2);
  });

  it("keeps proof point labels from a playbook, and labels a plain fact that repeats one", () => {
    const { db } = ctx.database;
    addImportedFacts(db, null, [{ type: "metric", text: "WIN RATES: POC win rate 41% to 55%" }]);
    const result = addImportedFacts(db, null, [
      { type: "metric", text: "WIN RATES: POC win rate 41% to 55%", proofLabel: "WIN RATES", proofNew: false },
      { type: "metric", text: "TEAM SCALE: 6 to 14 SEs across two regions", proofLabel: "TEAM SCALE", proofNew: true },
    ]);
    expect(result).toMatchObject({ added: 1, same: 1 });
    expect(listProofPoints(db)).toEqual([
      expect.objectContaining({ label: "WIN RATES", text: "POC win rate 41% to 55%", isNew: false }),
      expect.objectContaining({ label: "TEAM SCALE", text: "6 to 14 SEs across two regions", isNew: true }),
    ]);
  });

  it("reads the playbook's new marker", () => {
    const data = {
      sections: [{ title: "Motivation", qs: [{ q: "Why this role?", src: "Recruiter screen", a: "Because it fits the work I like most." }] }],
      proof: [["TEAM SCALE", "6 to 14 SEs", true], ["RAMP", "8 to 5 months"]],
    };
    const html = `<html><head><title>Playbook (fictional)</title></head><body><script>const DATA = ${JSON.stringify(data)};</script></body></html>`;
    expect(parsePlaybookHtml(html).proof).toEqual([
      { label: "TEAM SCALE", text: "6 to 14 SEs", isNew: true },
      { label: "RAMP", text: "8 to 5 months", isNew: false },
    ]);
  });

  it("gives proof points imported before this version their labels back", () => {
    const { db } = ctx.database;
    const doc = db
      .insert(sourceDocuments)
      .values({ kind: "answers", format: "html", title: "Playbook (fictional)", parsedText: "x", status: "reviewed" })
      .returning({ id: sourceDocuments.id })
      .get().id;
    const cv = db
      .insert(sourceDocuments)
      .values({ kind: "cv", format: "text", title: "CV", parsedText: "x", status: "reviewed" })
      .returning({ id: sourceDocuments.id })
      .get().id;
    db.insert(facts).values([
      { type: "metric", text: "LABS: POCs 11 days shorter", sourceDocId: doc },
      { type: "metric", text: "No label here at all", sourceDocId: doc },
      { type: "metric", text: "Skill: Discovery", sourceDocId: cv },
    ]).run();
    const migration = readFileSync(path.join(process.cwd(), "drizzle/0031_profile_page.sql"), "utf8");
    const backfill = migration.split("--> statement-breakpoint").find((s) => s.includes("UPDATE `facts`"))!;
    db.run(sql.raw(backfill));
    expect(listProofPoints(db).map((p) => [p.label, p.text])).toEqual([["LABS", "POCs 11 days shorter"]]);
  });

  it("lists the current role first and the newest import first", () => {
    const { db } = ctx.database;
    addImportedFacts(db, null, [
      { type: "role", text: "Engineer at Harbor Systems, 2012 to 2017." },
      { type: "role", text: "Director at Northwind Analytics, Jan 2021 to present." },
      { type: "role", text: "Manager at Bluepeak Software, 2017 to 2021." },
    ]);
    expect(careerTimeline(db).map((c) => c.text.split(" at ")[0])).toEqual(["Director", "Manager", "Engineer"]);

    const older = db.insert(sourceDocuments).values({ kind: "cv", format: "text", title: "CV", parsedText: "x", status: "parsed", createdAt: new Date("2026-11-01") }).returning({ id: sourceDocuments.id }).get().id;
    db.insert(sourceDocuments).values({ kind: "linkedin", format: "linkedin_zip", title: "LinkedIn export", parsedText: "x", status: "reviewed", createdAt: new Date("2026-12-12") }).run();
    db.insert(sourceDocuments).values({ kind: "transcript", format: "text", title: "Not a profile import", parsedText: "x", status: "reviewed" }).run();
    addImportedFacts(db, older, [{ type: "skill", text: "Skill: Negotiation" }]);
    const imports = profileImports(db);
    expect(imports.map((i) => [i.kind, i.facts])).toEqual([["linkedin", 0], ["cv", 1]]);
  });
});
