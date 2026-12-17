/*
 * Extra topics a research brief can dig into, on top of its standard
 * sections, plus a phrase the user types. Ids are stored on brief additions:
 * never rename one, only add.
 */

export const BRIEF_TOPICS = {
  products: { label: "Products and pricing", ask: "their main products or services, who they are for and how they are priced, where public" },
  competitors: { label: "Competitors", ask: "their main competitors and how they position against them" },
  customers: { label: "Customers and case studies", ask: "named customers, case studies and the industries they sell into" },
  financials: { label: "Funding and financials", ask: "funding rounds, investors, revenue or growth figures and, for a public company, recent results" },
  leadership: { label: "Leadership changes", ask: "executive hires, departures and reorganizations in the last 18 months" },
  layoffs: { label: "Layoffs and restructuring", ask: "layoffs, hiring freezes or restructuring in the last 18 months, with dates" },
  gtm: { label: "Sales and go-to-market", ask: "how they sell (direct, partners, product-led), their sales and presales organization, and go-to-market changes" },
  tech: { label: "Engineering and tech stack", ask: "their technology, platform architecture, engineering blog topics and tools they are known to use" },
  reviews: { label: "Employee reviews and culture", ask: "what current and former employees say publicly about working there, themes rather than single reviews" },
  deals: { label: "Partnerships and acquisitions", ask: "notable partnerships, acquisitions they made and any talk of being acquired" },
  legal: { label: "Legal and regulatory", ask: "lawsuits, regulatory actions, compliance certifications and policy issues that affect them" },
  ai: { label: "AI strategy", ask: "how they use or sell AI, AI product launches and what their leaders say about AI" },
} as const satisfies Record<string, { label: string; ask: string }>;
export type BriefTopic = keyof typeof BRIEF_TOPICS;
export const BRIEF_TOPIC_KEYS = Object.keys(BRIEF_TOPICS) as BriefTopic[];

export const MAX_TOPICS = 4;
export const PHRASE_MAX = 160;

export const isBriefTopic = (v: unknown): v is BriefTopic => typeof v === "string" && Object.hasOwn(BRIEF_TOPICS, v);

/** The phrase's section heading on the brief. */
export const phraseHeading = (phrase: string) => `Search: ${phrase}`;

/** Cleans the typed phrase: one line, plain, short. Empty means none. */
export function cleanPhrase(value: string | null | undefined): string | null {
  const v = (value ?? "")
    .replace(/[<>#*_`]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, PHRASE_MAX);
  return v || null;
}

/** The picked topics: known ids only, no repeats, at most MAX_TOPICS. */
export function cleanTopics(values: readonly unknown[]): BriefTopic[] {
  return [...new Set(values.filter(isBriefTopic))].slice(0, MAX_TOPICS);
}
