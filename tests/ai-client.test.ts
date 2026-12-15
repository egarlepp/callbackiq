import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { AiError, ClaudeClient } from "@/lib/ai/client";

const schema = z.object({ questions: z.array(z.string()) });

function fakeSdk(response: Record<string, unknown>): Anthropic {
  return { beta: { messages: { parse: async () => response } } } as unknown as Anthropic;
}

const usage = { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0 };

describe("ClaudeClient", () => {
  it("requires an API key when no SDK is injected", () => {
    expect(() => new ClaudeClient({ apiKey: "" })).toThrow(AiError);
  });

  it("returns schema-validated data", async () => {
    const client = new ClaudeClient({
      sdk: fakeSdk({ stop_reason: "end_turn", parsed_output: { questions: ["Why us?"] }, model: "claude-opus-5-5", usage }),
    });
    const result = await client.generateStructured({ feature: "extract-questions", system: "s", input: "i", schema });
    expect(result.data.questions).toEqual(["Why us?"]);
  });

  it.each([
    [{ stop_reason: "refusal", parsed_output: null }, "REFUSED"],
    [{ stop_reason: "max_tokens", parsed_output: null }, "TRUNCATED"],
    [{ stop_reason: "end_turn", parsed_output: { questions: "nope" } }, "INVALID_OUTPUT"],
  ])("maps %o to %s", async (partial, code) => {
    const client = new ClaudeClient({ sdk: fakeSdk({ ...partial, model: "m", usage }) });
    await expect(client.generateStructured({ feature: "extract-questions", system: "s", input: "i", schema })).rejects.toSatisfy(
      (e: unknown) => e instanceof AiError && e.code === code,
    );
  });
});
