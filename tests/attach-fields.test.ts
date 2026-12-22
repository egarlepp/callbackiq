import { describe, expect, it } from "vitest";
import { attachFields, MAX_SHEET_NAME, suggestedSheetName } from "@/lib/cheatsheet/attach-fields";

const untouched = { title: null, date: null };
const panel = { name: "Team panel", date: "2026-12-24", fixedDate: false };
const chat = { name: "Founder chat", date: null, fixedDate: false };
const interview = { name: "Hiring manager", date: "2026-12-17", fixedDate: true };

describe("attach form fields", () => {
  it("fills the name and date from the round picked, and follows the pick", () => {
    expect(attachFields(panel, untouched)).toEqual({ title: "Team panel cheat sheet", date: "2026-12-24", dateFixed: false });
    expect(attachFields(chat, untouched)).toEqual({ title: "Founder chat cheat sheet", date: "", dateFixed: false });
    expect(attachFields(null, untouched)).toEqual({ title: "", date: "", dateFixed: false });
  });

  it("keeps what the user typed, including a field they cleared", () => {
    expect(attachFields(panel, { title: "My notes", date: "2026-12-01" })).toMatchObject({ title: "My notes", date: "2026-12-01" });
    expect(attachFields(chat, { title: "", date: null }).title).toBe("");
  });

  it("always shows an interview's own date", () => {
    expect(attachFields(interview, { title: null, date: "2026-12-01" })).toEqual({ title: "Hiring manager cheat sheet", date: "2026-12-17", dateFixed: true });
  });

  it("does not repeat the words and stays within the limit", () => {
    expect(suggestedSheetName("Panel Cheat Sheet")).toBe("Panel Cheat Sheet");
    const long = suggestedSheetName("x".repeat(300));
    expect(long).toHaveLength(MAX_SHEET_NAME);
    expect(long.endsWith(" cheat sheet")).toBe(true);
  });
});
