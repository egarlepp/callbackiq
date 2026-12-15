import { describe, expect, it } from "vitest";
import { briefPeople, MAX_BRIEF_PEOPLE, splitBriefLead } from "../src/lib/companies/brief-people";

const BRIEF = `## What they do
Contract review software.

## Recent news
- Nov 2026: launched a thing.

## Key people
- Ada Lovelace: Chief Executive Officer
- **Grace Hopper**, VP Engineering
- Alan Turing (Head of Research)
- Katherine Johnson – Director, Solutions Engineering
- ada lovelace: CEO again
- None found
- The team grew fast this year: 30 people
- Linus
`;

describe("splitBriefLead", () => {
  it("keeps the first section as the lead and the rest after it", () => {
    const { lead, rest } = splitBriefLead(BRIEF);
    expect(lead).toBe("## What they do\nContract review software.");
    expect(rest.startsWith("## Recent news")).toBe(true);
    expect(rest).toContain("## Key people");
  });

  it("keeps text above the first heading in the lead", () => {
    expect(splitBriefLead("Intro line.\n\n## A\nOne.\n## B\nTwo.")).toEqual({ lead: "Intro line.\n\n## A\nOne.", rest: "## B\nTwo." });
  });

  it("returns no rest for a one-section or heading-less brief", () => {
    expect(splitBriefLead("## Only\nText.").rest).toBe("");
    expect(splitBriefLead("Just text.")).toEqual({ lead: "Just text.", rest: "" });
  });
});

describe("briefPeople", () => {
  it("reads names and titles in the formats Claude writes, once each", () => {
    expect(briefPeople(BRIEF)).toEqual([
      { name: "Ada Lovelace", title: "Chief Executive Officer" },
      { name: "Grace Hopper", title: "VP Engineering" },
      { name: "Alan Turing", title: "Head of Research" },
      { name: "Katherine Johnson", title: "Director, Solutions Engineering" },
    ]);
  });

  it("gives nothing for briefs without a Key people section", () => {
    expect(briefPeople("## What they do\n- Ada Lovelace: CEO")).toEqual([]);
  });

  it("leaves no tag behind from nested markup", () => {
    expect(briefPeople("## Key people\n- Ada <<b>script>Lovelace: <<i>img src=x>CEO")).toEqual([{ name: "Ada Lovelace", title: "CEO" }]);
  });

  it("strips markup and links from web-derived text and caps the list", () => {
    const many = Array.from({ length: 20 }, (_, i) => `- Person Number${String.fromCharCode(65 + i)}: Title <b>x</b>`).join("\n");
    const out = briefPeople(`## Key people\n- [Ada Lovelace](https://x.example): <i>CEO</i>\n${many}`);
    expect(out[0]).toEqual({ name: "Ada Lovelace", title: "CEO" });
    expect(out).toHaveLength(MAX_BRIEF_PEOPLE);
  });
});
