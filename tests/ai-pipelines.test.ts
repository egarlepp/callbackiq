import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";
import { ClaudeClient } from "@/lib/ai/client";
import { extractQuestions, validateFollowUps, type ExtractionResult } from "@/lib/ai/extract-questions";
import { assembleScore, rubricPrompt, scoreAnswer } from "@/lib/ai/score-answer";
import { getRubric, loadRubrics } from "@/lib/rubrics";

const usage = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0 };

function clientReturning(parsed: unknown) {
  const parse = vi.fn(async () => ({ stop_reason: "end_turn", parsed_output: parsed, model: "claude-opus-5-5", usage }));
  const client = new ClaudeClient({ sdk: { beta: { messages: { parse } } } as unknown as Anthropic });
  return { client, parse };
}

const behavioral = getRubric(loadRubrics(), "behavioral");

describe("question extraction", () => {
  const sample: ExtractionResult = {
    interviewers: [{ name: "Priya Okafor", title: "VP Product" }],
    candidateQuestions: [{ question: "  Where do   deals stall? ", answer: "In security review.", answeredBy: " Priya Okafor " }, { question: " ", answer: "", answeredBy: null }],
    couldHaveAsked: [{ question: "What changed after the reorg?", why: "Priya mentioned a reorg in passing." }],
    questions: [
      { question: "Tell me about a time...", verbatim: "Tell me about a time...", answer: "At Halcyon I...", askedBy: "Priya Okafor", category: "behavioral", competencies: ["stakeholder management"], followUpOf: null, difficulty: 3, context: "" },
      { question: "What data did you use?", verbatim: "What data did you use?", answer: "", askedBy: "Priya Okafor", category: "behavioral", competencies: [], followUpOf: 0, difficulty: 3, context: "" },
    ],
  };

  it("sends the source inside tags with its metadata, and returns validated questions", async () => {
    const { client, parse } = clientReturning(sample);
    const result = await extractQuestions(client, "transcript body", { format: "markdown", company: "Fernbrook" });
    expect(result.questions).toHaveLength(2);
    expect(result.candidateQuestions).toEqual([{ question: "Where do deals stall?", answer: "In security review.", answeredBy: "Priya Okafor" }]);
    expect(result.couldHaveAsked).toHaveLength(1);
    const body = (parse.mock.calls[0] as unknown as [{ messages: { content: string }[] }])[0];
    expect(body.messages[0]?.content).toContain("<source>\ntranscript body\n</source>");
    expect(body.messages[0]?.content).toContain("Company: Fernbrook");
  });

  it("skips the API for empty sources", async () => {
    const { client, parse } = clientReturning(sample);
    expect(await extractQuestions(client, "  \n", { format: "text" })).toEqual({ questions: [], interviewers: [], candidateQuestions: [], couldHaveAsked: [] });
    expect(parse).not.toHaveBeenCalled();
  });

  it("drops follow-up links that point forward or at themselves", () => {
    const bad = structuredClone(sample);
    bad.questions[0]!.followUpOf = 1;
    bad.questions[1]!.followUpOf = 1;
    const fixed = validateFollowUps(bad);
    expect(fixed.questions.map((q) => q.followUpOf)).toEqual([null, null]);
  });
});

describe("answer scoring", () => {
  const allDims = (score: number) =>
    behavioral.dimensions.map((d) => ({ key: d.key, score, rationale: `r-${d.key}`, fix: `f-${d.key}` }));

  it("puts every dimension and its anchors in the cached rubric prompt", () => {
    const prompt = rubricPrompt(behavioral);
    for (const d of behavioral.dimensions) {
      expect(prompt).toContain(d.key);
      expect(prompt).toContain(d.anchors["5"]);
    }
  });

  it("keeps the classic prompt free of demo framing, and adds it for demo rubrics", () => {
    const rubrics = loadRubrics();
    const classic = rubricPrompt(behavioral);
    expect(classic.startsWith("You are a strict, consistent interview coach scoring one spoken answer against a fixed rubric.\n\nRubric:")).toBe(true);
    expect(classic).not.toContain("live demo");
    expect(classic.endsWith("do not grade on a curve.")).toBe(true);
    const demo = rubricPrompt(getRubric(rubrics, "behavioral", { methodology: "demo" }));
    expect(demo).toContain("live demo of the candidate");
    expect(demo).toContain("Engagement is about moderation");
  });

  it("sends prior interviewer turns ahead of the question and records the methodology", async () => {
    const demo = getRubric(loadRubrics(), "closing", { methodology: "demo" });
    const dims = demo.dimensions.map((d) => ({ key: d.key, score: 4, rationale: "r", fix: "f" }));
    const { client, parse } = clientReturning({ dimensions: dims, redFlags: [] });
    const result = await scoreAnswer(client, { rubric: demo, question: "Any questions?", answer: "A", priorTurns: "Launches keep slipping." });
    expect(result.methodology).toBe("demo");
    expect(result.rubricId).toBe("closing_demo");
    const body = (parse.mock.calls[0] as unknown as [{ messages: { content: string }[] }])[0];
    expect(body.messages[0]?.content).toMatch(/^<prior_turns>\nLaunches keep slipping\.\n<\/prior_turns>/);
  });

  it("computes the overall score and buckets in code, with red flags as Ugly", () => {
    const dims = allDims(4);
    dims[0]!.score = 1;
    dims[1]!.score = 3;
    const result = assembleScore(behavioral, { dimensions: dims, redFlags: ["Blames others for a failure"] });
    expect(result.rubricId).toBe("behavioral");
    expect(result.rubricVersion).toBe(1);
    expect(result.ugly[0]).toBe("Blames others for a failure");
    expect(result.ugly).toHaveLength(2);
    expect(result.bad).toHaveLength(1);
    expect(result.good).toHaveLength(4);
    expect(result.overall).toBeGreaterThan(0);
    expect(result.overall).toBeLessThan(75);
  });

  it("fails loudly if the scorer leaves out a dimension", () => {
    expect(() => assembleScore(behavioral, { dimensions: allDims(3).slice(1), redFlags: [] })).toThrow(/omitted/);
  });

  it("passes delivery metrics and role competencies to the model", async () => {
    const { client, parse } = clientReturning({ dimensions: allDims(5), redFlags: [] });
    const result = await scoreAnswer(client, {
      rubric: behavioral,
      question: "Q",
      answer: "A",
      roleCompetencies: ["team leadership"],
      delivery: { durationSeconds: 100, wordsPerMinute: 150, fillersPerMinute: 1.2 },
    });
    expect(result.overall).toBe(100);
    const body = (parse.mock.calls[0] as unknown as [{ messages: { content: string }[] }])[0];
    expect(body.messages[0]?.content).toContain("team leadership");
    expect(body.messages[0]?.content).toContain("150 words per minute");
  });
});
