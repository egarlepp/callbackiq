import path from "node:path";
import { linkedInToMarkdown } from "./linkedin";

export const DOCUMENT_EXTENSIONS = [".txt", ".md", ".markdown", ".docx", ".pdf"] as const;
export type ParsedFormat = "markdown" | "text" | "docx" | "pdf" | "linkedin_zip";

export class UnsupportedFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsupportedFileError";
  }
}

/** Plain text from an uploaded document. Runs locally; nothing leaves the machine. */
export async function extractDocumentText(data: Buffer, fileName: string): Promise<{ format: ParsedFormat; text: string }> {
  const ext = path.extname(fileName).toLowerCase();
  switch (ext) {
    case ".txt":
      return { format: "text", text: data.toString("utf8") };
    case ".md":
    case ".markdown":
      return { format: "markdown", text: data.toString("utf8") };
    case ".docx": {
      const mammoth = await import("mammoth");
      try {
        const { value } = await mammoth.extractRawText({ buffer: data });
        return { format: "docx", text: value };
      } catch {
        throw new UnsupportedFileError("That .docx file could not be read");
      }
    }
    case ".pdf": {
      const { extractText, getDocumentProxy } = await import("unpdf");
      try {
        const pdf = await getDocumentProxy(new Uint8Array(data));
        const { text } = await extractText(pdf, { mergePages: true });
        return { format: "pdf", text };
      } catch {
        throw new UnsupportedFileError("That PDF could not be read. Scanned PDFs need OCR first.");
      }
    }
    case ".zip":
      return { format: "linkedin_zip", text: linkedInToMarkdown(new Uint8Array(data)) };
    default:
      throw new UnsupportedFileError("Use a .txt, .md, .docx or .pdf file, or a LinkedIn export .zip");
  }
}
