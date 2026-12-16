/*
 * Sections the user can add to a generated sheet, on top of the ones its
 * page already has: a fixed catalog, plus one section of their own (a title
 * and what they want in it).
 *
 * The choice is the user's and is kept with the sheet, so building it again
 * offers the same sections. Each catalog entry names the section it turns on
 * (see cheatsheet/model.ts, the sections marked optional) and what the web
 * research must cover for it. The custom section's title and request are the
 * user's own words: they go to Claude as a request, the title is printed as
 * typed, and its lines follow the same rules as any company section (a
 * figure needs a source).
 */

export interface ExtraDef {
  /** The section this choice adds (a key in cheatsheet/model.ts SECTIONS). */
  key: string;
  /** How the choice reads on the form. */
  label: string;
  /** One line under the label: what the section holds. */
  hint: string;
  /** What web research is asked to find for it; null when the section needs no search of its own. */
  coverage: string | null;
}

export const EXTRA_SECTIONS: readonly ExtraDef[] = [
  {
    key: "terms",
    label: "Industry terms",
    hint: "The vocabulary of their market, each with a plain meaning.",
    coverage: "Industry terms: the vocabulary a newcomer to this company's market must use correctly, each with a plain definition.",
  },
  {
    key: "language",
    label: "Company language",
    hint: "Their product names, phrases and values wording, as they use them.",
    coverage:
      "Company language: the names, phrases and values wording this company uses for its products, customers and ways of working, from its own site, job posts and blog. Quote each phrase as written and say what it means there.",
  },
  {
    key: "compliance",
    label: "Compliance and regulation",
    hint: "The frameworks and rules that apply to them and their buyers.",
    coverage:
      "Compliance and regulation: the frameworks, certifications and laws that apply to this company and to its buyers (from its trust or security pages, filings and reputable news), and what each asks for in practice. Only what a page states; never guess that a rule applies.",
  },
  {
    key: "customers",
    label: "Their customers",
    hint: "Named customers and what each uses them for.",
    coverage: "Customers: customers the company names publicly (case studies, press releases, logo pages), each with what they use the product for and any result the page gives.",
  },
  {
    key: "stack",
    label: "Their tech stack",
    hint: "The tools, platforms and integrations they name publicly.",
    coverage: "Tech stack: the technologies, platforms and integrations the company names in its job posts, engineering blog, documentation and integration pages.",
  },
  {
    key: "numbers",
    label: "Numbers to know",
    hint: "Their public figures next to your verified ones.",
    coverage: null,
  },
  {
    key: "topics",
    label: "Topics and depth",
    hint: "What a technical round is likely to cover, and how deep.",
    coverage: null,
  },
  {
    key: "fundamentals",
    label: "Fundamentals to refresh",
    hint: "The basics to have ready before a technical round.",
    coverage: null,
  },
  {
    key: "competitors",
    label: "Competitors",
    hint: "Each main competitor: how they differ and the line to use.",
    coverage:
      "Competitors: the company's main competitors, each with how it differs (product, buyer, price, deployment) according to comparison pages, analyst notes and reputable reviews. Say \"estimate\" for third-party figures.",
  },
];

export const EXTRA_KEYS: readonly string[] = EXTRA_SECTIONS.map((e) => e.key);
export const extraByKey = new Map(EXTRA_SECTIONS.map((e) => [e.key, e]));

/** The section key of the user's own section. */
export const CUSTOM_KEY = "custom";
export const CUSTOM_TITLE_MAX = 40;
export const CUSTOM_ASK_MAX = 240;
export const CUSTOM_DEFAULT_TITLE = "Your section";

export interface CustomSection {
  /** The heading, as the user typed it. */
  title: string;
  /** What they want in it, in their words. */
  ask: string;
}

/** What the user added to one sheet. */
export interface SheetExtras {
  /** Catalog keys, in catalog order. */
  keys: string[];
  custom: CustomSection | null;
}

export const NO_EXTRAS: SheetExtras = { keys: [], custom: null };

const oneLine = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max).trim() : "");

/**
 * A choice as it may be kept and used: known catalog keys only, once each and
 * in catalog order; a custom section only when it says what it should hold.
 * Whatever came in (a form, a stored sheet, an import) goes through here.
 */
export function normalizeExtras(input: { keys?: readonly unknown[] | null; custom?: { title?: unknown; ask?: unknown } | null } | null | undefined): SheetExtras {
  const chosen = new Set((input?.keys ?? []).filter((k): k is string => typeof k === "string"));
  const ask = oneLine(input?.custom?.ask, CUSTOM_ASK_MAX);
  const title = oneLine(input?.custom?.title, CUSTOM_TITLE_MAX);
  return {
    keys: EXTRA_KEYS.filter((k) => chosen.has(k)),
    custom: ask ? { title: title || CUSTOM_DEFAULT_TITLE, ask } : null,
  };
}

/** Every section key a choice turns on. */
export function extraSectionKeys(extras: SheetExtras): string[] {
  return [...extras.keys, ...(extras.custom ? [CUSTOM_KEY] : [])];
}

/**
 * What research must have covered for a choice, as the names it is recorded
 * under: a catalog key, or the custom request itself (so a reworded request
 * is searched again).
 */
export function researchTopics(extras: SheetExtras): string[] {
  return [...extras.keys.filter((k) => extraByKey.get(k)?.coverage), ...(extras.custom ? [`${CUSTOM_KEY}:${extras.custom.ask.toLowerCase()}`] : [])];
}

/** The coverage lines for the research prompt, one per chosen section that needs a search. */
export function coverageLines(extras: SheetExtras): string[] {
  return [
    ...extras.keys.flatMap((k) => {
      const c = extraByKey.get(k)?.coverage;
      return c ? [c] : [];
    }),
    ...(extras.custom ? [`The candidate also asked for a section titled "${extras.custom.title}": ${extras.custom.ask} Find what public pages say about this for this company and its market.`] : []),
  ];
}

/** The choice as the page describes it: "Compliance and regulation, Competitors and your section "Partners"". */
export function extrasLabel(extras: SheetExtras): string {
  const names = [...extras.keys.map((k) => extraByKey.get(k)?.label ?? k), ...(extras.custom ? [`your section "${extras.custom.title}"`] : [])];
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/**
 * The sections a sheet's user added that have no lines: research found
 * nothing for them, or every line was dropped for lacking a source. Named as
 * the page shows them.
 */
export function emptyExtras(content: { sections: Record<string, readonly unknown[]>; extras?: readonly string[]; custom?: { title: string; ask: string } }): string[] {
  const extras = normalizeExtras({ keys: content.extras, custom: content.custom });
  return [
    ...extras.keys.filter((k) => !(content.sections[k] ?? []).length).map((k) => extraByKey.get(k)?.label ?? k),
    ...(extras.custom && !(content.sections[CUSTOM_KEY] ?? []).length ? [`"${extras.custom.title}"`] : []),
  ];
}
