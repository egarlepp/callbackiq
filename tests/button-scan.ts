import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

/**
 * Finds every button in the app's JSX that has no hover text.
 *
 * A "button" is a <button>, one of the shared button components (Button, ButtonLink, SubmitButton), or any element
 * styled with buttonClass(...) (labels around file inputs, Links, summaries). Each must carry a `title=` (the
 * browser's hover text) in its opening tag. A plain text scan, not a parser: it walks the opening tag while
 * skipping strings, template literals and {...} expressions, so arrows and comparisons inside props are safe.
 */

export type ButtonSite = { file: string; line: number; tag: string; opening: string };

const SHARED = new Set(["button", "Button", "ButtonLink", "SubmitButton"]);

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = path.join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

/** Index just past the `>` that closes the JSX opening tag starting at `start` (which points at `<`), or -1. */
function openingTagEnd(text: string, start: number): number {
  let depth = 0;
  let i = start + 1;
  while (i < text.length) {
    const c = text[i];
    if (depth === 0 && (c === '"' || c === "'")) {
      const close = text.indexOf(c, i + 1);
      if (close < 0) return -1;
      i = close + 1;
      continue;
    }
    if (depth > 0 && (c === '"' || c === "'" || c === "`")) {
      // Skip a JS string inside an expression; template literal ${...} nesting is handled by the brace counter below
      // only for the common case of no braces inside template text.
      let j = i + 1;
      while (j < text.length && text[j] !== c) j += text[j] === "\\" ? 2 : 1;
      i = j + 1;
      continue;
    }
    if (c === "{") depth++;
    else if (c === "}") depth--;
    else if (c === ">" && depth === 0) return i + 1;
    i++;
  }
  return -1;
}

export function scanFile(file: string, text: string): ButtonSite[] {
  const sites: ButtonSite[] = [];
  const tagRe = /<([A-Za-z][A-Za-z0-9.]*)(?=[\s>/])/g;
  for (let m = tagRe.exec(text); m; m = tagRe.exec(text)) {
    const tag = m[1] ?? "";
    const end = openingTagEnd(text, m.index);
    if (end < 0) continue;
    const opening = text.slice(m.index, end);
    const isButton = SHARED.has(tag) || /className=\{buttonClass\(/.test(opening);
    if (!isButton) continue;
    const line = text.slice(0, m.index).split("\n").length;
    sites.push({ file, line, tag, opening });
  }
  return sites;
}

/** Shared components pass their caller's title through; their own inner <button> is exempt. */
const PASS_THROUGH = new Set([path.join("src", "components", "ui.tsx"), path.join("src", "components", "submit-button.tsx")]);

export function buttonsWithoutHoverText(root = "src"): ButtonSite[] {
  return walk(root)
    .filter((f) => f.endsWith(".tsx"))
    .filter((f) => !PASS_THROUGH.has(f))
    .flatMap((f) => scanFile(f, readFileSync(f, "utf8")))
    .filter((s) => !/\stitle=/.test(s.opening));
}
