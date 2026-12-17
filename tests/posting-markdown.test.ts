import { strToU8, zipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { roles, sourceDocuments } from "@/lib/db/schema";
import {
  docxToMarkdown,
  htmlToMarkdown,
  looksLikeMarkdown,
  organizePlainText,
  pdfToMarkdown,
  postingToMarkdown,
} from "@/lib/ingest/posting-markdown";
import { highlightPostingBlocks, inlinePieces, parsePosting, postingFileName, type PostingBlock } from "@/lib/jobs/posting";
import { createJob } from "@/lib/services/jobs";
import { attachJobDescription, jobDescriptionMarkdown, organizeJobDescription, postingNeedsOrganizing } from "@/lib/services/targeting";
import { eq } from "drizzle-orm";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

/** The words of a posting with every Markdown marker taken out, to check organizing never changes the wording. */
const wordsOf = (s: string) =>
  s
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*(?:[-*•]|\d+[.)])\s+/gm, "")
    .replace(/\*\*|__/g, "")
    .split(/\s+/)
    .filter(Boolean);

// A made-up posting pasted from a careers page: no bullet marks survived the copy.
const PASTED = [
  "We're looking for a Head of Field Engineering to",
  "build and lead the Field Engineering team at Quillfeather Systems.",
  "",
  "Your team gets customers into a trial quickly and guides them through a smooth evaluation.",
  "",
  "What You'll Do",
  "",
  "Lead managers and engineers. Hire, coach and grow a team twice its current size.",
  "Own the path into trial.",
  "Set one way to scope requirements and finish the preparation needed to launch on time.",
  "Earn trust with technical champions.",
  "Give customer IT and security teams clear, accurate answers.",
  "",
  "What You'll Bring",
  "",
  "• 8+ years in solutions or field engineering",
  "• Experience leading managers",
  "",
].join("\n");

describe("organizing pasted text", () => {
  it("adds headings, bullets and bold lead-ins without changing a word", () => {
    const md = organizePlainText(PASTED);
    expect(md).toContain("We're looking for a Head of Field Engineering to build and lead the Field Engineering team");
    expect(md).toContain("## What You'll Do");
    expect(md).toContain("## What You'll Bring");
    expect(md).toContain("- **Lead managers and engineers.** Hire, coach and grow a team twice its current size.");
    expect(md).toContain("- **Own the path into trial.** Set one way to scope requirements");
    expect(md).toContain("- **Earn trust with technical champions.** Give customer IT and security teams clear, accurate answers.");
    expect(md).toContain("- 8+ years in solutions or field engineering");
    expect(wordsOf(md)).toEqual(wordsOf(PASTED.replace(/•/g, "")));
  });

  it("keeps Markdown as written and spots it", () => {
    const md = "# Fictional role\n\n## You will\n- Plan\n- Ship\n";
    expect(looksLikeMarkdown(md)).toBe(true);
    expect(organizePlainText(md)).toBe(md);
    expect(looksLikeMarkdown(PASTED)).toBe(false);
  });

  it("leaves separate paragraphs as paragraphs and plain lists as bullets", () => {
    const md = organizePlainText("Quillfeather builds tools for field teams.\nWe are remote first.\n\nBenefits\n\nHealth cover\nLearning budget\nFour-day weeks\n");
    expect(md).toContain("Quillfeather builds tools for field teams.\n\nWe are remote first.");
    expect(md).toContain("## Benefits\n\n- Health cover\n- Learning budget\n- Four-day weeks");
  });
});

describe("Word documents", () => {
  it("turns mammoth's HTML into Markdown, nested lists, bold headings and links included", () => {
    const md = htmlToMarkdown(
      "<h1>Field Engineer</h1><p><strong>About the role</strong></p><p>Join <em>Quillfeather</em> &amp; help <a href=\"https://example.com/jobs\">customers</a>.</p>" +
        "<ul><li>Run demos<ul><li>Live builds</li></ul></li><li><strong>Own</strong> trials</li></ul><ol><li>Apply</li><li>Interview</li></ol>" +
        "<table><tr><td>Level</td><td>Band</td></tr><tr><td>Senior</td><td>L5</td></tr></table>",
    );
    expect(md).toBe(
      [
        "# Field Engineer",
        "",
        "## About the role",
        "",
        "Join _Quillfeather_ & help [customers](https://example.com/jobs).",
        "",
        "- Run demos",
        "   - Live builds",
        "- **Own** trials",
        "1. Apply",
        "2. Interview",
        "",
        "| Level | Band |",
        "| --- | --- |",
        "| Senior | L5 |",
      ].join("\n"),
    );
  });

  it("escapes backslashes and pipes in table cells, and the view reads them back", () => {
    const md = htmlToMarkdown("<table><tr><td>Path</td><td>Note</td></tr><tr><td>C:\\jobs\\</td><td>a | b</td></tr></table>");
    expect(md).toContain("| C:\\\\jobs\\\\ | a \\| b |");
    const table = parsePosting(md)[0] as Extract<PostingBlock, { kind: "table" }>;
    expect(table.rows[1]?.map((c) => c.map((p) => p.text).join(""))).toEqual(["C:\\jobs\\", "a | b"]);
  });

  it("reads Word's heading styles and bold section titles from a real .docx", async () => {
    const p = (text: string, style?: string, bold = false) =>
      `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ""}<w:r>${bold ? "<w:rPr><w:b/></w:rPr>" : ""}<w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
    const body = p("Field Engineer", "Heading1") + p("Responsibilities", undefined, true) + p("Run technical evaluations for new customers.");
    const md = await docxToMarkdown(makeDocx(body));
    expect(md).toBe("# Field Engineer\n\n## Responsibilities\n\nRun technical evaluations for new customers.");
  });
});

describe("PDFs", () => {
  it("rebuilds headings from larger text and bullets from bullet marks", async () => {
    const md = await pdfToMarkdown(
      makePdf([
        { font: "F2", size: 18, y: 740, text: "Field Engineer" },
        { font: "F1", size: 11, y: 712, text: "Quillfeather Systems is hiring a field engineer to run" },
        { font: "F1", size: 11, y: 698, text: "evaluations for new customers." },
        { font: "F2", size: 11, y: 668, text: "Responsibilities" },
        { font: "F1", size: 11, y: 646, text: "\\225 Run technical evaluations" },
        { font: "F1", size: 11, y: 632, text: "\\225 Answer security questionnaires" },
        { font: "F1", size: 11, y: 40, text: "2" },
      ]),
    );
    expect(md).toContain("# Field Engineer");
    expect(md).toContain("Quillfeather Systems is hiring a field engineer to run evaluations for new customers.");
    expect(md).toMatch(/#+ Responsibilities/);
    expect(md).toContain("- Run technical evaluations\n- Answer security questionnaires");
    expect(md).not.toMatch(/^2$/m);
  });
});

describe("the posting view", () => {
  it("parses headings, lists, tables and inline styles", () => {
    const blocks = parsePosting("## You will\n\n- **Own** the plan\n   - with _care_\n1. Apply\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\nSee [jobs](https://example.com) or [x](javascript:alert(1)).");
    expect(blocks.map((b) => b.kind)).toEqual(["heading", "list", "list", "table", "p"]);
    const list = blocks[1] as Extract<PostingBlock, { kind: "list" }>;
    expect(list.items.map((i) => i.level)).toEqual([0, 1]);
    expect(list.items[0]?.pieces[0]).toEqual({ text: "Own", bold: true });
    expect(inlinePieces("See [x](javascript:alert(1)).").find((p) => p.text === "x")?.href).toBeUndefined();
  });

  it("marks evidence even across bold markers, bullets and line breaks", () => {
    const md = organizePlainText(PASTED);
    const blocks = highlightPostingBlocks(md, ["Own the path into trial. Set one way to scope requirements", "“…Experience leading managers…”", "not in it"]);
    const hits = (c: number) =>
      blocks
        .flatMap((b) => (b.kind === "list" ? b.items.flatMap((i) => i.pieces) : b.kind === "heading" || b.kind === "p" ? b.pieces : []))
        .filter((p) => p.competency === c)
        .map((p) => p.text)
        .join("");
    expect(hits(0)).toBe("Own the path into trial. Set one way to scope requirements");
    expect(hits(1)).toBe("Experience leading managers");
    expect(hits(2)).toBe("");
  });

  it("names the download after the company and job", () => {
    expect(postingFileName("Quillfeather Systems", "Head of Field Engineering")).toBe("Quillfeather Systems - Head of Field Engineering - job description.md");
    expect(postingFileName(null, "SE / Lead")).toBe("SE Lead - job description.md");
  });
});

describe("storing a job description", () => {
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

  it("keeps the posting as Markdown, downloads it as .md and organizes older flat postings", async () => {
    const { db } = ctx.database;
    const job = await createJob(ctx, { company: "Quillfeather Systems", role: "Head of Field Engineering", pay: null, stage: "applied" });
    await attachJobDescription(ctx, job, { text: PASTED, fileName: null });
    const dl = jobDescriptionMarkdown(db, job);
    expect(dl?.fileName).toBe("Quillfeather Systems - Head of Field Engineering - job description.md");
    expect(dl?.markdown).toContain("## What You'll Do");
    expect(postingNeedsOrganizing(dl?.markdown ?? null)).toBe(false);

    // A posting stored before this change is flat text.
    const docId = db.select({ id: roles.jobDescriptionDocId }).from(roles).where(eq(roles.id, job)).get()?.id as string;
    db.update(sourceDocuments).set({ parsedText: PASTED }).where(eq(sourceDocuments.id, docId)).run();
    expect(postingNeedsOrganizing(PASTED)).toBe(true);
    expect(await organizeJobDescription(ctx, job)).toBe(true);
    expect(jobDescriptionMarkdown(db, job)?.markdown).toContain("- **Own the path into trial.**");
    expect(await organizeJobDescription(ctx, job)).toBe(false);
  });

  it("reads a Word upload's structure from the original file", async () => {
    const job = await createJob(ctx, { company: "Quillfeather Systems", role: "Field Engineer", pay: null, stage: "applied" });
    const body = `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Field Engineer</w:t></w:r></w:p><w:p><w:r><w:t>Run technical evaluations for new customers across the region.</w:t></w:r></w:p>`;
    await attachJobDescription(
      ctx,
      job,
      { text: "Field Engineer\n\nRun technical evaluations for new customers across the region.", fileName: "posting.docx" },
      makeDocx(body),
    );
    expect(jobDescriptionMarkdown(ctx.database.db, job)?.markdown).toBe("# Field Engineer\n\nRun technical evaluations for new customers across the region.\n");
    expect(await postingToMarkdown("x".repeat(60), "notes.txt")).toBe(`${"x".repeat(60)}\n`);
  });
});

/** A .docx with a document body and the Heading 1 style, built in memory (fictional content). */
function makeDocx(body: string): Buffer {
  const W = `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"`;
  return Buffer.from(
    zipSync({
      "[Content_Types].xml": strToU8(
        `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`,
      ),
      "_rels/.rels": strToU8(
        `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
      ),
      "word/_rels/document.xml.rels": strToU8(
        `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
      ),
      "word/styles.xml": strToU8(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles ${W}><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style></w:styles>`,
      ),
      "word/document.xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${W}><w:body>${body}</w:body></w:document>`),
    }),
  );
}

/** A one-page PDF with lines in Helvetica (F1) and Helvetica-Bold (F2) at given sizes and heights. */
function makePdf(lines: { font: "F1" | "F2"; size: number; y: number; text: string }[]): Buffer {
  const stream = lines.map((l) => `BT /${l.font} ${l.size} Tf 72 ${l.y} Td (${l.text}) Tj ET`).join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) out += `${String(off).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}
