import http from "node:http";
import type { AddressInfo } from "node:net";
import type { ExtractionResult } from "@/lib/ai/extract-questions";
import type { SuggestionOutput } from "@/lib/ai/suggest-answer";

/** What the stand-in "finds" in any transcript it is given. */
export const EXTRACTED: ExtractionResult = {
  questions: [
    {
      question: "How do you decide which customer escalations reach the product team?",
      verbatim: "How do you decide which customer escalations reach the product team?",
      answer: "We rank them by revenue at risk every Monday.",
      askedBy: "Riley Okafor",
      category: "behavioral",
      competencies: ["prioritization"],
      categories: [],
      followUpOf: null,
      difficulty: 3,
      context: "",
    },
    {
      question: "What did the last failed proof of concept teach you?",
      verbatim: "What did the last failed proof of concept teach you?",
      answer: "Agree on the success test before the first call.",
      askedBy: "Riley Okafor",
      category: "behavioral",
      competencies: ["learning"],
      categories: [],
      followUpOf: null,
      difficulty: 3,
      context: "",
    },
  ],
  interviewers: [{ name: "Riley Okafor", title: null }],
  candidateQuestions: [],
  couldHaveAsked: [],
};

export const SCORE_RATIONALE = "The answer names the result and who was involved.";
export const SUGGESTED_SENTENCE = "Here is how I would open that story.";

const SUGGESTION: SuggestionOutput = { sentences: [{ text: SUGGESTED_SENTENCE, factRefs: [], gap: null, framing: true, part: null }] };

export const CLEANED_SENTENCE = "Here is the short version.";
const CLEANED: SuggestionOutput = { sentences: [{ text: CLEANED_SENTENCE, factRefs: [], gap: null, framing: true, part: null }] };

export const RECRUITER_LINE = "I hear you. What are you basing that on?";
export const SAY_INSTEAD = "What would need to be true to get there?";

/** One fixed answer per kind of request, told apart by how the app's prompt starts. */
function answerFor(system: string): unknown {
  if (system.startsWith("You extract interview questions")) return EXTRACTED;
  if (system.includes("\nRubric: ")) {
    const keys = [...system.matchAll(/^- ([a-z_]+) \(.+, weight /gm)].map((m) => m[1]);
    return { dimensions: keys.map((key) => ({ key, score: 4, rationale: SCORE_RATIONALE, fix: "" })), redFlags: [] };
  }
  if (system.startsWith("You are an interview coach writing")) return SUGGESTION;
  if (system.startsWith("You are an interview coach tightening")) return CLEANED;
  if (system.startsWith("You play a recruiter")) return { line: RECRUITER_LINE, done: false };
  if (system.startsWith("You coach a candidate after a practice call"))
    return { checks: [{ key: "want-job", result: "yes", quote: "I want to join", note: "You opened with it." }], keep: "You opened warmly.", fix: "Wait after they say no.", say: SAY_INSTEAD };
  return undefined;
}

export interface AiStandIn {
  url: string;
  /** Requests it had no answer for; a test that causes one fails. */
  unanswered: string[];
  /** Keeps every answer back until the returned function is called, so a test can look at the page while the AI works. */
  hold: () => () => void;
  stop: () => Promise<void>;
}

/** A local server that answers like the Claude API, so no test ever calls a real one. */
export async function startAiStandIn(): Promise<AiStandIn> {
  const unanswered: string[] = [];
  let released = Promise.resolve();
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const reply = (status: number, body: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(body));
      };
      let system = "";
      if (req.method === "POST") {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { system?: string | { text: string }[] };
        system = typeof body.system === "string" ? body.system : (body.system ?? []).map((s) => s.text).join("\n");
      }
      const answer = answerFor(system);
      if (answer === undefined) {
        const what = `${req.method ?? ""} ${req.url ?? ""} ${system.slice(0, 80)}`.trim();
        unanswered.push(what);
        reply(400, { type: "error", error: { type: "invalid_request_error", message: `No stand-in answer for: ${what}` } });
        return;
      }
      void released.then(() =>
        reply(200, {
          id: "msg_synthetic",
          type: "message",
          role: "assistant",
          model: "synthetic",
          content: [{ type: "text", text: JSON.stringify(answer) }],
          stop_reason: "end_turn",
          stop_sequence: null,
          usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
        }),
      );
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    unanswered,
    hold: () => {
      let release: () => void = () => undefined;
      released = new Promise((resolve) => {
        release = resolve;
      });
      return release;
    },
    stop: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
