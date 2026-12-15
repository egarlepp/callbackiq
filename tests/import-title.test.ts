import { describe, expect, it } from "vitest";
import { activeTitleSource, fileTitle, MAX_TITLE, suggestedTitle, titleAvailable, titleText } from "@/lib/ingest/import-title";

// Synthetic data only: no real companies, people or interviews.
describe("the Import page's title", () => {
  it("suggests the company and the interview's name", () => {
    expect(suggestedTitle("Fernbrook", "Priya Shah - Hiring manager interview")).toBe("Fernbrook: Priya Shah - Hiring manager interview");
    expect(suggestedTitle(null, "  Panel  ")).toBe("Panel");
    expect(suggestedTitle("Fernbrook", "   ")).toBeNull();
    expect(suggestedTitle("Fernbrook", null)).toBeNull();
    expect(suggestedTitle("Fernbrook", "x".repeat(400))).toHaveLength(MAX_TITLE);
  });

  it("uses the file name without its folder or extension, as the import saves it", () => {
    expect(fileTitle("2026-12-15 13_30_49.m4a")).toBe("2026-12-15 13_30_49");
    expect(fileTitle("C:\\fakepath\\panel notes.final.docx")).toBe("panel notes.final");
    expect(fileTitle("")).toBeNull();
    expect(fileTitle(null)).toBeNull();
    expect(fileTitle(".txt")).toBeNull();
  });

  it("starts on the suggestion, then the file name, then typing", () => {
    const all = { suggestion: "Fernbrook: Panel", file: "recording", typed: "" };
    expect(activeTitleSource(null, all)).toBe("suggestion");
    expect(activeTitleSource(null, { ...all, suggestion: null })).toBe("file");
    expect(activeTitleSource(null, { suggestion: null, file: null, typed: "" })).toBe("typed");
  });

  it("keeps the user's pick while it has something to offer", () => {
    const all = { suggestion: "Fernbrook: Panel", file: "recording", typed: "My notes" };
    expect(activeTitleSource("file", all)).toBe("file");
    expect(activeTitleSource("typed", all)).toBe("typed");
    // The file was cleared, so the pick falls back to the suggestion.
    expect(activeTitleSource("file", { ...all, file: null })).toBe("suggestion");
    expect(titleAvailable("typed", { suggestion: null, file: null, typed: "" })).toBe(true);
  });

  it("shows the exact text the import will save", () => {
    const all = { suggestion: "Fernbrook: Panel", file: "recording", typed: "My notes" };
    expect(titleText("suggestion", all)).toBe("Fernbrook: Panel");
    expect(titleText("file", all)).toBe("recording");
    expect(titleText("typed", all)).toBe("My notes");
  });
});
