import { z } from "zod";
import { EXTRACTED_FACT_TYPES } from "../db/schema";
import type { ClaudeClient, Effort } from "./client";

export const extractedFactSchema = z.object({
  type: z.enum(EXTRACTED_FACT_TYPES),
  /** One self-contained, checkable statement in the third person. */
  text: z.string().min(1),
  /** The source words it came from, copied exactly. */
  sourceQuote: z.string(),
});
export const factExtractionSchema = z.object({ facts: z.array(extractedFactSchema) });
export type ExtractedFact = z.infer<typeof extractedFactSchema>;

const SYSTEM = `You turn a candidate's CV or LinkedIn profile into a list of atomic, checkable facts.

These facts are the only claims the candidate's practice answers may cite, so precision matters more than coverage. Rules:
- One fact per claim. Split "grew the team from 6 to 14 and cut ramp from 8 to 5 months" into two facts.
- Keep every number, date, scope and employer exactly as written. Never round, convert or infer a number.
- Name the employer and role in each fact so it stands alone: "At Halcyon Freight, as Director of Sales Engineering, grew the Americas SE team from 6 to 14."
- type: role (title, employer, dates), achievement (an outcome without a number), metric (an outcome with a number), skill, education (degrees, certifications), other (awards, publications, languages).
- sourceQuote: the exact words from the source the fact rests on.
- Never add facts that are not stated in the source, and never merge facts from different roles.`;

/** Extracts facts from one CV or profile. The text is sent to the Claude API. */
export async function extractFacts(client: ClaudeClient, sourceText: string, effort: Effort = "high"): Promise<ExtractedFact[]> {
  if (sourceText.trim().length === 0) return [];
  const { data } = await client.generateStructured({
    feature: "extract-facts",
    system: SYSTEM,
    input: `<source>\n${sourceText}\n</source>`,
    schema: factExtractionSchema,
    effort,
    maxTokens: 32_000,
  });
  // Drop exact duplicates the model sometimes repeats across sections.
  const seen = new Set<string>();
  return data.facts.filter((f) => {
    const key = f.text.trim().toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
