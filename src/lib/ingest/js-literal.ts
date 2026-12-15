/*
 * A small reader for JavaScript object literals: objects, arrays, strings in
 * single, double or back quotes, numbers, true, false, null, unquoted keys,
 * comments and trailing commas. It never runs code: a template string with
 * ${...} in it, a function call or any other expression is an error. Used to
 * read the data block of an interview playbook saved as HTML.
 */

export class LiteralSyntaxError extends Error {
  constructor(
    message: string,
    readonly at: number,
  ) {
    super(`${message} at position ${at}`);
    this.name = "LiteralSyntaxError";
  }
}

export type LiteralValue = string | number | boolean | null | LiteralValue[] | { [key: string]: LiteralValue };

const MAX_DEPTH = 32;
const MAX_NODES = 200_000;
const IDENT_START = /[A-Za-z_$]/;
const IDENT_PART = /[A-Za-z0-9_$]/;

/** Reads one literal starting at `start` (whitespace and comments first are skipped). Returns the value and the index just after it. */
export function readLiteral(source: string, start = 0): { value: LiteralValue; end: number } {
  let i = start;
  let nodes = 0;

  const fail = (msg: string): never => {
    throw new LiteralSyntaxError(msg, i);
  };

  function skip(): void {
    for (;;) {
      const c = source[i];
      if (c === " " || c === "\t" || c === "\n" || c === "\r" || c === "﻿" || c === " ") {
        i += 1;
      } else if (c === "/" && source[i + 1] === "/") {
        const nl = source.indexOf("\n", i);
        i = nl < 0 ? source.length : nl + 1;
      } else if (c === "/" && source[i + 1] === "*") {
        const close = source.indexOf("*/", i + 2);
        if (close < 0) fail("Unclosed comment");
        i = close + 2;
      } else {
        return;
      }
    }
  }

  function readString(): string {
    const quote = source[i];
    i += 1;
    let out = "";
    for (;;) {
      if (i >= source.length) fail("Unclosed string");
      const c = source[i] as string;
      if (c === quote) {
        i += 1;
        return out;
      }
      if (quote === "`" && c === "$" && source[i + 1] === "{") fail("Template expressions are not allowed");
      if ((quote === '"' || quote === "'") && (c === "\n" || c === "\r")) fail("Line break in a string");
      if (c === "\\") {
        const e = source[i + 1];
        i += 2;
        switch (e) {
          case "n":
            out += "\n";
            break;
          case "t":
            out += "\t";
            break;
          case "r":
            out += "\r";
            break;
          case "b":
            out += "\b";
            break;
          case "f":
            out += "\f";
            break;
          case "v":
            out += "\v";
            break;
          case "0":
            out += "\0";
            break;
          case "u": {
            if (source[i] === "{") {
              const close = source.indexOf("}", i);
              const hex = close < 0 ? "" : source.slice(i + 1, close);
              if (!/^[0-9a-fA-F]{1,6}$/.test(hex)) fail("Bad unicode escape");
              const code = parseInt(hex, 16);
              if (code > 0x10ffff) fail("Bad unicode escape");
              out += String.fromCodePoint(code);
              i = close + 1;
            } else {
              const hex = source.slice(i, i + 4);
              if (!/^[0-9a-fA-F]{4}$/.test(hex)) fail("Bad unicode escape");
              out += String.fromCharCode(parseInt(hex, 16));
              i += 4;
            }
            break;
          }
          case "x": {
            const hex = source.slice(i, i + 2);
            if (!/^[0-9a-fA-F]{2}$/.test(hex)) fail("Bad hex escape");
            out += String.fromCharCode(parseInt(hex, 16));
            i += 2;
            break;
          }
          case "\r":
            if (source[i] === "\n") i += 1;
            break;
          case "\n":
            break;
          case undefined:
            fail("Unclosed string");
            break;
          default:
            out += e;
        }
        continue;
      }
      out += c;
      i += 1;
    }
  }

  function readIdent(): string {
    const from = i;
    if (!IDENT_START.test(source[i] ?? "")) fail("Expected a name");
    while (i < source.length && IDENT_PART.test(source[i] as string)) i += 1;
    return source.slice(from, i);
  }

  function readNumber(): number {
    const m = /^-?(?:0[xX][0-9a-fA-F]+|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/.exec(source.slice(i, i + 64));
    if (!m) fail("Bad number");
    const text = (m as RegExpExecArray)[0];
    i += text.length;
    const n = Number(text);
    if (!Number.isFinite(n)) fail("Bad number");
    return n;
  }

  function readValue(depth: number): LiteralValue {
    if (depth > MAX_DEPTH) fail("Nested too deeply");
    nodes += 1;
    if (nodes > MAX_NODES) fail("Too many values");
    skip();
    const c = source[i];
    if (c === "{") {
      i += 1;
      const obj: { [key: string]: LiteralValue } = Object.create(null) as { [key: string]: LiteralValue };
      for (;;) {
        skip();
        if (source[i] === "}") {
          i += 1;
          return { ...obj };
        }
        const k = source[i];
        const key = k === '"' || k === "'" || k === "`" ? readString() : /[0-9]/.test(k ?? "") ? String(readNumber()) : readIdent();
        skip();
        if (source[i] !== ":") fail("Expected ':'");
        i += 1;
        const value = readValue(depth + 1);
        if (key !== "__proto__") obj[key] = value;
        skip();
        if (source[i] === ",") i += 1;
        else if (source[i] !== "}") fail("Expected ',' or '}'");
      }
    }
    if (c === "[") {
      i += 1;
      const arr: LiteralValue[] = [];
      for (;;) {
        skip();
        if (source[i] === "]") {
          i += 1;
          return arr;
        }
        arr.push(readValue(depth + 1));
        skip();
        if (source[i] === ",") i += 1;
        else if (source[i] !== "]") fail("Expected ',' or ']'");
      }
    }
    if (c === '"' || c === "'" || c === "`") return readString();
    if (c === "-" || c === "." || /[0-9]/.test(c ?? "")) return readNumber();
    if (c && IDENT_START.test(c)) {
      const word = readIdent();
      if (word === "true") return true;
      if (word === "false") return false;
      if (word === "null") return null;
      fail(`Unexpected name "${word.slice(0, 40)}"`);
    }
    return fail(c === undefined ? "Unexpected end of input" : `Unexpected character "${c}"`);
  }

  const value = readValue(0);
  return { value, end: i };
}
