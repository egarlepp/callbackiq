import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buttonsWithoutHoverText, scanFile } from "./button-scan";

describe("every button has hover text", () => {
  it("the scanner finds buttons, including ones styled with buttonClass and multi-line tags", () => {
    const sample = [
      `<Button title="Save it" icon={<X />}>Save</Button>`,
      `<button`,
      `  type="button"`,
      `  onClick={() => setOpen((o) => !o && a > b)}`,
      `>Open</button>`,
      `<label className={buttonClass("secondary")}>Pick</label>`,
      `<Link href="/x" className="plain">Not a button</Link>`,
    ].join("\n");
    const sites = scanFile("sample.tsx", sample);
    expect(sites.map((s) => [s.tag, s.line])).toEqual([
      ["Button", 1],
      ["button", 2],
      ["label", 6],
    ]);
    expect(sites.filter((s) => !/\stitle=/.test(s.opening)).map((s) => s.tag)).toEqual(["button", "label"]);
  });

  it("no button in the app is missing a title (the browser's hover text)", () => {
    const missing = buttonsWithoutHoverText("src").map((s) => `${s.file}:${s.line} <${s.tag}>`);
    expect(missing).toEqual([]);
  });

  it("delete icons are red everywhere", () => {
    const css = readFileSync("src/app/globals.css", "utf8");
    expect(css).toMatch(/\.lucide-trash-2,\s*\.lucide-trash\s*\{\s*color:\s*var\(--color-danger\)/);
  });
});
