import { describe, expect, it } from "vitest";
import { briefSections, slugify } from "../src/lib/research/brief-sections";

describe("briefSections", () => {
  it("splits a brief at its ## headings with page-unique anchors", () => {
    const parts = briefSections("Intro line.\n\n## What they do\nSoftware.\n\n## Recent news\n- **May 2026:** a launch.\n## Recent news\nAgain.");
    expect(parts.intro).toBe("Intro line.");
    expect(parts.sections).toEqual([
      { id: "brief-what-they-do", title: "What they do", body: "Software." },
      { id: "brief-recent-news", title: "Recent news", body: "- **May 2026:** a launch." },
      { id: "brief-recent-news-2", title: "Recent news", body: "Again." },
    ]);
  });

  it("keeps ### subheadings inside their section and takes a prefix for older briefs", () => {
    const { sections } = briefSections("## Strategy\n### Agents\nText.", "brief-ab12cd34");
    expect(sections).toEqual([{ id: "brief-ab12cd34-strategy", title: "Strategy", body: "### Agents\nText." }]);
  });

  it("cleans Markdown out of headings and gives none for a brief without headings", () => {
    expect(briefSections("## **What** [they](https://x.example) do\nx").sections[0]?.title).toBe("What they do");
    expect(briefSections("Just a paragraph.")).toEqual({ intro: "Just a paragraph.", sections: [] });
  });
});

describe("slugify", () => {
  it("keeps letters and digits in any script", () => {
    expect(slugify("What this means for your interview")).toBe("what-this-means-for-your-interview");
    expect(slugify("Café & Q3 2026")).toBe("cafe-q3-2026");
    expect(slugify("***")).toBe("section");
  });
});
