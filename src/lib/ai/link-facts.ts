import { z } from "zod";
import type { CitedSentence } from "../db/schema";
import type { ClaudeClient, Effort } from "./client";
import { factAlias, type VerifiedFact } from "./suggest-answer";

/*
 * Links answers the user already wrote (imported from a playbook) to their
 * verified facts. The model only picks fact aliases per sentence; it never
 * rewrites a sentence. Code then keeps only aliases that exist, and the usual
 * citation check runs when the answer is saved.
 */

/** Answers sent in one request, to keep each reply small. */
export const LINK_BATCH = 8;

const linkOutputSchema = z.object({
  answers: z.array(
    z.object({
      /** The answer's key, e.g. "A3". */
      key: z.string(),
      sentences: z.array(z.object({ index: z.number().int(), factRefs: z.array(z.string()) })),
    }),
  ),
});
export type LinkOutput = z.infer<typeof linkOutputSchema>;

export interface LinkRequest {
  /** Stable key per answer, echoed back. */
  key: string;
  question: string;
  sentences: readonly string[];
}

function systemPrompt(facts: readonly VerifiedFact[]): string {
  const factLines = facts.map((f, i) => `${factAlias(i)} [${f.type}] ${f.text}`).join("\n");
  return `You check a job candidate's prepared interview answers against the facts they have verified about themselves.

For every sentence, list the aliases of the verified facts that support what the sentence claims, e.g. ["F2", "F5"].
Rules:
- Cite a fact only when it really supports the claim. Every number in the sentence must match the fact.
- A sentence can cite several facts, or none. Leave factRefs empty when no fact supports it, when it makes no claim, or when it holds a placeholder in square brackets.
- Do not rewrite, add or drop sentences. Return one entry per sentence, by its index.

Verified facts:
${factLines}`;
}

/** Maps each answer key to fact ids per sentence index. Unknown aliases and indexes are dropped. */
export function resolveLinks(output: LinkOutput, facts: readonly VerifiedFact[], requests: readonly LinkRequest[]): Map<string, Map<number, string[]>> {
  const byAlias = new Map(facts.map((f, i) => [factAlias(i).toUpperCase(), f.id]));
  const sizes = new Map(requests.map((r) => [r.key, r.sentences.length]));
  const out = new Map<string, Map<number, string[]>>();
  for (const a of output.answers) {
    const size = sizes.get(a.key);
    if (size === undefined) continue;
    const perSentence = out.get(a.key) ?? new Map<number, string[]>();
    for (const s of a.sentences) {
      if (s.index < 0 || s.index >= size) continue;
      const ids = [...new Set(s.factRefs.map((r) => byAlias.get(r.trim().toUpperCase())).filter((id): id is string => Boolean(id)))];
      if (ids.length) perSentence.set(s.index, ids);
    }
    out.set(a.key, perSentence);
  }
  return out;
}

/** One request for up to LINK_BATCH answers. The answers' text and the verified facts are sent to the Claude API. */
export async function linkFacts(
  client: ClaudeClient,
  requests: readonly LinkRequest[],
  facts: readonly VerifiedFact[],
  effort: Effort = "medium",
): Promise<Map<string, Map<number, string[]>>> {
  if (!requests.length || !facts.length) return new Map();
  const input = requests
    .map((r) => [`<answer key="${r.key}">`, `Question: ${r.question}`, ...r.sentences.map((s, i) => `${i}. ${s}`), "</answer>"].join("\n"))
    .join("\n\n");
  const { data } = await client.generateStructured({ feature: "link-facts", system: systemPrompt(facts), input, schema: linkOutputSchema, effort, maxTokens: 8_000 });
  return resolveLinks(data, facts, requests);
}

/** Applies links to an answer: a cited sentence loses its gap note unless it still holds a placeholder. */
export function applyLinks(sentences: readonly CitedSentence[], links: ReadonlyMap<number, string[]> | undefined): { sentences: CitedSentence[]; linked: number } {
  let linked = 0;
  const out = sentences.map((s, i) => {
    const ids = links?.get(i);
    if (!ids?.length) return s;
    const added = ids.filter((id) => !s.factIds.includes(id));
    if (!added.length) return s;
    linked += 1;
    const placeholder = /\[[^\]]+\]/.test(s.text);
    return { ...s, factIds: [...s.factIds, ...added], gap: placeholder ? s.gap : null };
  });
  return { sentences: out, linked };
}
