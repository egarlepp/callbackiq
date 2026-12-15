import { readFileSync } from "node:fs";
import { ClaudeClient } from "../src/lib/ai/client";

/** Loads .env.local if present so ANTHROPIC_API_KEY is available. */
export function loadEnv(): void {
  try {
    process.loadEnvFile(".env.local");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
}

export function claude(): ClaudeClient {
  loadEnv();
  try {
    return new ClaudeClient();
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err));
  }
}

// Show a one-line reason instead of a stack trace for expected failures.
process.on("uncaughtException", (err) => {
  console.error(err instanceof Error ? `${err.name}: ${err.message}` : String(err));
  process.exit(1);
});

export function readText(file: string): string {
  return readFileSync(file, "utf8");
}

export function pct(x: number): string {
  return `${(x * 100).toFixed(0)}%`;
}

export function fail(message: string): never {
  console.error(message);
  process.exit(2);
}

/** Output goes to the terminal only: reports contain your interview content and are not written to disk. */
export function out(line = ""): void {
  process.stdout.write(`${line}\n`);
}
