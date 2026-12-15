import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { tableWrapClass } from "@/components/ui";

/*
 * A sideways-scrolling table must be `relative`. Screen-reader-only labels
 * (sr-only) are absolutely positioned; without a positioned scroller they
 * escape it and widen the whole page, which then scrolls sideways under the
 * pinned header.
 */
function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? sourceFiles(full) : full.endsWith(".tsx") || full.endsWith(".ts") ? [full] : [];
  });
}

describe("sideways-scrolling tables", () => {
  it("are positioned, so nothing inside widens the page", () => {
    expect(tableWrapClass.split(" ")).toContain("relative");
    const offenders: string[] = [];
    for (const file of sourceFiles(path.join(process.cwd(), "src"))) {
      for (const m of readFileSync(file, "utf8").matchAll(/(?:className|wrapClassName)="([^"]*\boverflow-x-auto\b[^"]*)"/g)) {
        const classes = m[1]!.split(/\s+/);
        // Code blocks (<pre>) scroll text only.
        if (!classes.includes("relative") && !classes.includes("font-mono")) offenders.push(`${path.relative(process.cwd(), file)}: ${m[1]}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
