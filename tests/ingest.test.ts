import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { csvRecords, parseCsv } from "@/lib/ingest/csv";
import { LinkedInExportError, linkedInToMarkdown } from "@/lib/ingest/linkedin";
import { extractDocumentText, UnsupportedFileError } from "@/lib/ingest/parse";

/** A minimal one-paragraph .docx, built in memory (fictional content). */
function makeDocx(text: string): Buffer {
  const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`;
  return Buffer.from(
    zipSync({
      "[Content_Types].xml": strToU8(
        `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
      ),
      "_rels/.rels": strToU8(
        `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
      ),
      "word/document.xml": strToU8(doc),
    }),
  );
}

/** A minimal one-page PDF with one line of text, built by hand with a correct xref table. */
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
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) out += `${String(off).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

describe("csv", () => {
  it("handles quotes, escaped quotes, commas and newlines inside fields, CRLF and a BOM", () => {
    const csv = '﻿Name,Description\r\n"Acme, Inc","Led the ""Phoenix"" launch\nacross 3 regions"\r\nPlain,ok\n';
    expect(parseCsv(csv)).toEqual([
      ["Name", "Description"],
      ["Acme, Inc", 'Led the "Phoenix" launch\nacross 3 regions'],
      ["Plain", "ok"],
    ]);
    expect(csvRecords(csv)[1]).toEqual({ Name: "Plain", Description: "ok" });
  });
});

describe("LinkedIn export", () => {
  const zip = (files: Record<string, string>) => zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])));

  it("reads only the profile files into Markdown", () => {
    const md = linkedInToMarkdown(
      zip({
        "Profile.csv": "First Name,Headline,Summary\nSam,Operations lead (fictional),Builds teams.",
        "Positions.csv": "Company Name,Title,Description,Location,Started On,Finished On\nHalcyon Freight,Ops Manager,Cut disputes 28%,Leeds,Jan 2020,\n",
        "Skills.csv": "Name\nForecasting\nSQL",
        "messages.csv": "FROM,TO,CONTENT\nsecret,secret,private message",
      }),
    );
    expect(md).toContain("### Ops Manager at Halcyon Freight");
    expect(md).toContain("Jan 2020 to present");
    expect(md).toContain("Cut disputes 28%");
    expect(md).toContain("Forecasting, SQL");
    expect(md).not.toContain("private message");
  });

  it("rejects ZIPs that are not a LinkedIn export, and non-ZIP data", () => {
    expect(() => linkedInToMarkdown(zip({ "notes.txt": "hi" }))).toThrow(LinkedInExportError);
    expect(() => linkedInToMarkdown(strToU8("not a zip"))).toThrow(LinkedInExportError);
  });
});

describe("document text", () => {
  it("reads text, Markdown, .docx and .pdf", async () => {
    expect(await extractDocumentText(Buffer.from("# CV"), "cv.md")).toEqual({ format: "markdown", text: "# CV" });
    expect((await extractDocumentText(makeDocx("Fictional CV for Sam Rivera"), "cv.docx")).text).toContain("Fictional CV for Sam Rivera");
    const pdf = await extractDocumentText(makePdf("Fictional CV for Sam Rivera"), "cv.PDF");
    expect(pdf.format).toBe("pdf");
    expect(pdf.text).toContain("Fictional CV for Sam Rivera");
  });

  it("rejects unknown types and corrupt files", async () => {
    await expect(extractDocumentText(Buffer.from("x"), "cv.pages")).rejects.toThrow(UnsupportedFileError);
    await expect(extractDocumentText(Buffer.from("not a docx"), "cv.docx")).rejects.toThrow(UnsupportedFileError);
    await expect(extractDocumentText(Buffer.from("not a pdf"), "cv.pdf")).rejects.toThrow(UnsupportedFileError);
  });
});
