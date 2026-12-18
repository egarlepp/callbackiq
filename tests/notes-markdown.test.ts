import { describe, expect, it } from "vitest";
import { organizeNotes } from "@/lib/jobs/notes-markdown";

describe("organizeNotes", () => {
  it("turns label lines into bold bullets and title-case lines into headings over their list", () => {
    const md = organizeNotes(
      ["Base salary: $150,000 to $170,000", "Bonus: 10% target", "Extra Benefits", "Remote first", "Home office budget", "", "Why it matters", "It is the team lead step I want."].join("\n"),
    );
    expect(md).toBe(
      [
        "- **Base salary:** $150,000 to $170,000",
        "- **Bonus:** 10% target",
        "",
        "### Extra Benefits",
        "",
        "- Remote first",
        "- Home office budget",
        "",
        "### Why it matters",
        "",
        "It is the team lead step I want.",
      ].join("\n"),
    );
  });

  it("keeps sentences as paragraphs", () => {
    expect(organizeNotes("Northwind is hiring a lead.\nReports to the VP.")).toBe("Northwind is hiring a lead.\n\nReports to the VP.");
  });

  it("keeps Markdown as written", () => {
    expect(organizeNotes("## Pay\n- **Base:** fine")).toBe("## Pay\n- **Base:** fine");
  });
});
