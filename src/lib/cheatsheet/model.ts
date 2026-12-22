import type { CheatSheetContent, CheatSheetMode, SheetFlag, SheetItem, SheetSource } from "../db/schema";
import { CUSTOM_DEFAULT_TITLE, CUSTOM_KEY, normalizeExtras } from "./extras";
import { PLAN_KINDS, PLAN_TITLES, type PlanKind } from "./stage";

/*
 * The cheat sheet's fixed shape. Every way of making a sheet (generated in the
 * app, brought back from claude.ai, or built from the app's own data) fills
 * the same sections, so one template shows and prints them all.
 *
 * Each section has a kind that decides which rule its lines follow:
 * - you: claims about the user. They must rest on verified facts.
 * - company: claims about the company or industry. A line with a number needs a source.
 * - plan: the user's own plan (questions to ask, how the time will go). No rule.
 * - people: the interviewers, from the profiles the user uploaded. No rule.
 */

export type SectionKind = "you" | "company" | "plan" | "people";

export interface SectionDef {
  key: string;
  title: string;
  kind: SectionKind;
  /** Where it sits on the printed page: 1 to 3, or "band" for the full-width strip at the bottom. */
  column: 1 | 2 | 3 | "band";
  /** What the label column holds, if the section uses one. */
  label: string | null;
  maxItems: number;
  /** Longest text per line, in characters. */
  maxChars: number;
  /** One line for the prompts: what goes in this section. */
  guidance: string;
  /** True for a section that is on a generated sheet only when the user added it (see extras.ts). */
  optional?: true;
}

/** The most words in the 20-second intro, all its lines together. */
export const INTRO_MAX_WORDS = 55;
/** The most figures in it: more than two cannot be taken in by ear. */
export const INTRO_MAX_NUMBERS = 2;

export const SECTIONS: readonly SectionDef[] = [
  {
    key: "intro",
    title: "Tell me about yourself (20 seconds)",
    kind: "you",
    column: 1,
    label: null,
    maxItems: 4,
    maxChars: 260,
    guidance: `A spoken 20-second answer: at most ${INTRO_MAX_WORDS} words in total and at most two numbers, split into 2 to 4 sentences, in the first person, tied to this role.`,
  },
  {
    key: "lead",
    title: "Lead with",
    kind: "you",
    column: 1,
    label: null,
    maxItems: 3,
    maxChars: 160,
    guidance: "The three proof points to land early, each one line.",
  },
  {
    key: "snapshot",
    title: "Company snapshot",
    kind: "company",
    column: 1,
    label: "Item",
    maxItems: 9,
    maxChars: 200,
    guidance: "Founded, leaders, funding, scale, customers, offices: label plus a short value.",
  },
  {
    key: "news",
    title: "Latest news",
    kind: "company",
    column: 1,
    label: "When",
    maxItems: 5,
    maxChars: 220,
    guidance: "Dated news from the last six months, newest first; label is the date.",
  },
  {
    key: "sells",
    title: "What they sell, in plain terms",
    kind: "company",
    column: 2,
    label: "Product",
    maxItems: 6,
    maxChars: 220,
    guidance: "Each product or offer in one plain line; label is its name.",
  },
  {
    key: "rivals",
    title: "Who buys, and against whom",
    kind: "company",
    column: 2,
    label: null,
    maxItems: 4,
    maxChars: 240,
    guidance: "Who the buyers are, and the main competitors with one line on each.",
  },
  {
    key: "terms",
    title: "Terms to use correctly",
    kind: "company",
    column: 2,
    label: "Term",
    maxItems: 10,
    maxChars: 140,
    guidance: "Industry terms the interviewer may use; label is the term, text is a plain definition.",
  },
  {
    key: "competitors",
    title: "Competitors",
    kind: "company",
    column: 2,
    label: "Competitor",
    maxItems: 4,
    maxChars: 240,
    optional: true,
    guidance: "Each main competitor (label is its name): how it differs from this company, and the line the candidate can use when it comes up.",
  },
  {
    key: "customers",
    title: "Their customers",
    kind: "company",
    column: 1,
    label: "Customer",
    maxItems: 5,
    maxChars: 200,
    optional: true,
    guidance: "Customers the company names publicly (label is the customer): what they use the product for and any result the source gives.",
  },
  {
    key: "language",
    title: "Their language",
    kind: "company",
    column: 2,
    label: "Phrase",
    maxItems: 6,
    maxChars: 160,
    optional: true,
    guidance: "Names, phrases and values wording the company itself uses (label is the phrase as written): what it means there, so the candidate can use it correctly.",
  },
  {
    key: "compliance",
    title: "Compliance and regulation",
    kind: "company",
    column: 2,
    label: "Rule",
    maxItems: 5,
    maxChars: 200,
    optional: true,
    guidance:
      "Frameworks, certifications and laws that apply to the company or its buyers (label is the name): what it asks for and why it matters in a deal. Only what the research states; never guess that a rule applies.",
  },
  {
    key: "stack",
    title: "Their tech stack",
    kind: "company",
    column: 2,
    label: "Area",
    maxItems: 5,
    maxChars: 180,
    optional: true,
    guidance: "The technologies, platforms and integrations the company names publicly (label is the area, such as Data or Integrations).",
  },
  {
    key: "numbers",
    title: "Numbers to know",
    kind: "company",
    column: 3,
    label: "Whose",
    maxItems: 6,
    maxChars: 160,
    optional: true,
    guidance:
      "The few figures worth having ready. Label is \"Theirs\" for a company figure from the research (cite it) or \"Yours\" for one of the candidate's figures (tag the verified fact, and give the figure exactly as the fact does).",
  },
  {
    key: "topics",
    title: "Topics and depth",
    kind: "plan",
    column: 1,
    label: "Topic",
    maxItems: 6,
    maxChars: 160,
    optional: true,
    guidance:
      "What this round is likely to test, from the job description, the interviewer's background and the role profile. Label is the topic; text starts with Deep, Medium or Light and says why, and where the candidate's strongest proof is. No claims about the candidate beyond the verified facts.",
  },
  {
    key: "fundamentals",
    title: "Fundamentals to refresh",
    kind: "plan",
    column: 2,
    label: "Topic",
    maxItems: 6,
    maxChars: 160,
    optional: true,
    guidance: "The basics this kind of round assumes, for the candidate to refresh beforehand. Label is the topic; text is what to be able to explain or do, in one line. A study list, not facts about the company.",
  },
  {
    key: CUSTOM_KEY,
    title: CUSTOM_DEFAULT_TITLE,
    kind: "company",
    column: 3,
    label: "Item",
    maxItems: 5,
    maxChars: 220,
    optional: true,
    guidance: "The section the candidate asked for, in their words (see \"Section the candidate added\"). Company and industry lines cite the research; label is a short lead-in, or empty.",
  },
  {
    key: "people",
    title: "Who you're meeting",
    kind: "people",
    column: 2,
    label: "Name",
    maxItems: 6,
    maxChars: 300,
    guidance: "Each interviewer: role, background and what they will care about.",
  },
  {
    key: "read",
    title: "How to read them",
    kind: "plan",
    column: 2,
    label: null,
    maxItems: 3,
    maxChars: 240,
    guidance:
      "What each interviewer's background suggests they will test, and what they are likely not expert in. Rests on their profile plus the research; say \"inferred\" when it is. Leave empty when no interviewer has a profile.",
  },
  {
    key: "org",
    title: "What their team likely owns",
    kind: "company",
    column: 2,
    label: "Team",
    maxItems: 5,
    maxChars: 200,
    guidance:
      "What the interviewer's team or org owns, from the research marked as theirs: each function or role in it (label), what it does and how it is measured, and how it works with the candidate's role. Say \"inferred from job posts\" when it is.",
  },
  {
    key: "common",
    title: "Common ground",
    kind: "you",
    column: 2,
    label: null,
    maxItems: 3,
    maxChars: 220,
    guidance: "Where the candidate's professional background overlaps an interviewer's: employers, industries, customers, tools, kinds of team.",
  },
  {
    key: "stories",
    title: "Your stories (2 minutes each)",
    kind: "you",
    column: 3,
    label: "Story",
    maxItems: 5,
    maxChars: 340,
    guidance:
      "On an interviewer sheet: the verified stories to tell, each told for this interviewer's concerns. Label is a short name (\"Coverage when demand jumps\"); text is the outline: the situation, what the candidate did, the verified numbers, the line to land. With no verified fact for a story the round needs, keep the card and say what to prepare.",
  },
  {
    key: "risks",
    title: "Knockout risks, own them first",
    kind: "you",
    column: 3,
    label: "Risk",
    maxItems: 3,
    maxChars: 320,
    guidance: "Gaps against the role's must-haves; label is the gap, text is how to answer it honestly.",
  },
  {
    key: "said",
    title: "Check what you said",
    kind: "you",
    column: 3,
    label: null,
    maxItems: 3,
    maxChars: 260,
    guidance:
      "Numbers or claims from the candidate's earlier rounds that conflict with a verified fact, and claims no verified fact supports; most serious first. Empty when nothing conflicts.",
  },
  {
    key: "expected",
    title: "Expected questions",
    kind: "you",
    column: 3,
    label: "Question",
    maxItems: 8,
    maxChars: 300,
    guidance:
      "Likely questions, the role's core competencies first; label is the question, text is a short answer outline that names the verified story it uses. With no fitting story, say what to prepare.",
  },
  {
    key: "ask",
    title: "Questions to ask",
    kind: "plan",
    column: 3,
    label: null,
    maxItems: 8,
    maxChars: 200,
    guidance: "Questions for this interviewer, grounded in the research and their role.",
  },
  {
    key: "flow",
    title: "How it will go",
    kind: "plan",
    column: 3,
    label: "When",
    maxItems: 6,
    maxChars: 160,
    guidance: "The likely run of the interview by minute; label is the time span.",
  },
  {
    key: "basics",
    title: "Industry basics",
    kind: "company",
    column: "band",
    label: "Topic",
    maxItems: 4,
    maxChars: 420,
    guidance: "How the industry makes money, who buys, what security or regulation asks; label is the topic.",
  },
  {
    key: "plan",
    title: "First 90 days",
    kind: "plan",
    column: "band",
    label: "When",
    maxItems: 4,
    maxChars: 220,
    guidance:
      "Only when the interview's stage asks for it. For a hiring-manager or later round: days 1-30, 31-60 and 61-90 (label is the span) and the metrics the candidate would report, in the interviewer's terms. For a case-study round: the likely prompt and a structure for answering it. Forward-looking only.",
  },
  {
    key: "maps",
    title: "Maps to you",
    kind: "you",
    column: "band",
    label: null,
    maxItems: 1,
    maxChars: 360,
    guidance: "One line linking the candidate's strengths to what the company needs.",
  },
];

export const SECTION_KEYS = SECTIONS.map((s) => s.key);
export const sectionByKey = new Map(SECTIONS.map((s) => [s.key, s]));

/** The longest band heading a role profile may give. */
export const PLAN_TITLE_MAX = 48;

/** The band's heading on one sheet: the job's role profile's own, or else the round kind's. */
export function planTitle(content: Pick<CheatSheetContent, "planKind" | "planTitle">): string {
  return content.planTitle?.trim() || PLAN_TITLES[content.planKind ?? "ninety"];
}

/** A section's heading on one sheet: the plan's follows the round and the role profile, and the custom section's is the user's own. */
export function sectionTitle(def: Pick<SectionDef, "key" | "title">, content: Pick<CheatSheetContent, "planKind" | "planTitle" | "custom">): string {
  if (def.key === "plan" && (content.planKind || content.planTitle)) return planTitle(content);
  if (def.key === CUSTOM_KEY && content.custom?.title) return content.custom.title;
  return def.title;
}

/** True when a sheet has at least one line about the company or its industry. */
export function hasCompanyLines(content: { sections: Record<string, readonly unknown[]> }): boolean {
  return SECTIONS.some((d) => d.kind === "company" && (content.sections[d.key] ?? []).length > 0);
}

/** Imported text that fits no section lands here, so nothing is lost. */
export const OTHER_SECTION: SectionDef = {
  key: "other",
  title: "Other notes",
  kind: "plan",
  column: "band",
  label: null,
  maxItems: 20,
  maxChars: 600,
  guidance: "Anything that fits no other section.",
};

/** How a sheet was made, as shown to the user. */
export const MODE_LABELS: Record<CheatSheetMode, string> = {
  generate: "Generated in the app",
  prompt_pack: "Brought back from claude.ai",
  app_data: "Built from what's in the app",
  attached: "Attached by you",
};

/** Short form for tables. */
export const MODE_SHORT: Record<CheatSheetMode, string> = { generate: "Generated", prompt_pack: "From claude.ai", app_data: "From the app", attached: "Attached" };

/**
 * Whether an imported sheet reads best as its original file: more than a
 * tenth of its lines did not fit the one-page layout, as in a study guide.
 * One the AI shortened reads as the short version.
 */
export function opensAsFile(content: { imported?: CheatSheetContent["imported"] }): boolean {
  const from = content.imported;
  return Boolean(from && !from.shortened && (from.fileOnly || from.kept < from.lines * 0.9));
}

/** "62 of 321 lines", for a sheet that opens as its file. */
export function layoutFit(content: { imported?: CheatSheetContent["imported"] }): string {
  return content.imported ? `${content.imported.kept} of ${content.imported.lines} lines` : "";
}

/** Lines on a sheet that carry a flag (fill in, not from a verified fact, no source, estimate). */
export function markedLines(content: { sections: Record<string, readonly { flag: unknown }[]>; imported?: CheatSheetContent["imported"] }): number {
  if (opensAsFile(content)) return 0;
  return Object.values(content.sections).reduce((n, items) => n + items.filter((it) => it.flag != null && it.flag !== "estimate").length, 0);
}

export const FLAG_LABELS: Record<SheetFlag, string> = {
  fill_in: "fill in",
  unverified: "not from a verified fact",
  unsourced: "no source",
  estimate: "estimate",
  unconfirmed: "unconfirmed: not on their LinkedIn PDF",
  inferred: "inferred",
};

export const MAX_HEADLINE_CHARS = 300;
export const MAX_PILLS = 4;
export const MAX_PILL_CHARS = 40;
export const MAX_SOURCES = 30;

export const clip = (s: string, max: number): string => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`;
};

/**
 * The longest run of whole parts of `text` (split at `separator`) that fits
 * in `max` characters, so a long line loses its tail cleanly instead of
 * ending in "…". Empty when even the first part does not fit.
 */
export function fitWhole(text: string, max: number, separator: RegExp, joiner: string): string {
  const parts = text.replace(/\s+/g, " ").trim().split(separator).map((p) => p.trim()).filter(Boolean);
  let out = "";
  for (const part of parts) {
    const next = out ? `${out}${joiner}${part}` : part;
    if (next.length > max) break;
    out = next;
  }
  return out;
}

/** True for text that was cut short somewhere upstream. */
export const isClipped = (s: string): boolean => /(…|\.\.\.)\s*$/.test(s);

export const hasNumber = (s: string): boolean => /\d/.test(s);

export function emptyContent(): CheatSheetContent {
  return { headline: "", pills: [], sections: {} };
}

export function item(text: string, extra: Partial<SheetItem> = {}): SheetItem {
  return { label: "", text, factIds: [], sources: [], flag: null, note: null, ...extra };
}

/** Caps every section and line, drops empty lines and unknown sections, and keeps source numbers in range. */
export function normalizeContent(content: CheatSheetContent, sourceCount: number, strictness: "generated" | "imported" = "imported"): CheatSheetContent {
  const sections: Record<string, SheetItem[]> = {};
  for (const def of [...SECTIONS, OTHER_SECTION]) {
    const list = content.sections[def.key] ?? [];
    const out: SheetItem[] = [];
    for (const it of list) {
      const text = clip(it.text ?? "", def.maxChars);
      const label = clip(it.label ?? "", 120);
      if (!text && !label) continue;
      out.push({
        label,
        text,
        factIds: [...new Set(it.factIds ?? [])],
        sources: [...new Set(it.sources ?? [])].filter((n) => Number.isInteger(n) && n >= 0 && n < sourceCount),
        flag: it.flag ?? null,
        note: it.note ? clip(it.note, 160) : null,
      });
      if (out.length >= def.maxItems) break;
    }
    if (out.length) sections[def.key] = out;
  }
  // A generated intro is cut to what can be said in 20 seconds. One the user wrote or imported is theirs: it is left whole (the sheet's checks say when it runs long).
  if (strictness === "generated" && sections.intro) {
    const capped = capIntro(sections.intro);
    if (capped.length) sections.intro = capped;
    else delete sections.intro;
  }
  const planKind = (PLAN_KINDS as readonly unknown[]).includes(content.planKind) ? (content.planKind as PlanKind) : undefined;
  const bandTitle = typeof content.planTitle === "string" ? clip(content.planTitle.replace(/\s+/g, " ").trim(), PLAN_TITLE_MAX) : "";
  const focus = content.focus === "interviewer" || content.focus === "company" ? content.focus : undefined;
  const person = typeof content.person === "string" && sections.people ? clip(content.person, 80) : "";
  const extras = normalizeExtras({ keys: content.extras, custom: content.custom });
  return {
    headline: clip(content.headline ?? "", MAX_HEADLINE_CHARS),
    pills: (content.pills ?? []).map((p) => clip(p, MAX_PILL_CHARS)).filter(Boolean).slice(0, MAX_PILLS),
    sections,
    ...(planKind && sections.plan ? { planKind } : {}),
    ...(bandTitle && sections.plan ? { planTitle: bandTitle } : {}),
    ...(focus ? { focus } : {}),
    ...(person ? { person } : {}),
    ...(extras.keys.length ? { extras: extras.keys } : {}),
    ...(extras.custom ? { custom: extras.custom } : {}),
    ...(content.imported ? { imported: content.imported } : {}),
  };
}

export const wordCount = (text: string): number => text.trim().split(/\s+/).filter(Boolean).length;

/** The intro's words, all lines together. */
export const introWords = (items: readonly { text: string }[]): number => items.reduce((n, it) => n + wordCount(it.text), 0);

/**
 * Cuts an intro to INTRO_MAX_WORDS, keeping whole sentences in order: lines
 * that fit stay as they are, the first line that does not keeps its leading
 * sentences that do, and the rest is dropped. A single sentence longer than
 * the cap keeps its first words.
 */
export function capIntro(items: readonly SheetItem[], maxWords: number = INTRO_MAX_WORDS): SheetItem[] {
  const out: SheetItem[] = [];
  let left = maxWords;
  for (const it of items) {
    const words = wordCount(it.text);
    if (words <= left) {
      out.push(it);
      left -= words;
      continue;
    }
    const kept: string[] = [];
    for (const sentence of it.text.split(/(?<=[.!?])\s+/)) {
      const n = wordCount(sentence);
      if (n > left) break;
      kept.push(sentence);
      left -= n;
    }
    if (kept.length) out.push({ ...it, text: kept.join(" ") });
    else if (!out.length) out.push({ ...it, text: it.text.trim().split(/\s+/).slice(0, maxWords).join(" ").replace(/[,;:]$/, "") });
    break;
  }
  return out;
}

/** A link as the source list stores it (see normalizeSources), or the text unchanged when it is not a URL. */
export function canonicalUrl(url: string): string {
  try {
    return new URL(url.trim()).toString();
  } catch {
    return url;
  }
}

/** Keeps http(s) links only, without duplicates, capped. Returns the list and each old position's new one. */
export function normalizeSources(sources: readonly SheetSource[], max: number = MAX_SOURCES): { sources: SheetSource[]; remap: (n: number) => number | null } {
  const out: SheetSource[] = [];
  const byUrl = new Map<string, number>();
  const map: (number | null)[] = [];
  for (const s of sources) {
    let url: string | null;
    try {
      const u = new URL(s.url.trim());
      url = u.protocol === "http:" || u.protocol === "https:" ? u.toString() : null;
    } catch {
      url = null;
    }
    if (!url) {
      map.push(null);
      continue;
    }
    const known = byUrl.get(url);
    if (known !== undefined) {
      map.push(known);
      continue;
    }
    if (out.length >= max) {
      map.push(null);
      continue;
    }
    byUrl.set(url, out.length);
    map.push(out.length);
    out.push({ title: clip(s.title || url, 200), url });
  }
  return { sources: out, remap: (n) => map[n] ?? null };
}

/**
 * Drops the sources no line cites and renumbers the rest, so a sheet built
 * from a long research run prints only the pages it actually rests on.
 */
export function pruneSources(content: CheatSheetContent, sources: readonly SheetSource[]): { content: CheatSheetContent; sources: SheetSource[] } {
  const used = [...new Set(Object.values(content.sections).flatMap((list) => list.flatMap((it) => it.sources)))].filter((n) => sources[n]).sort((a, b) => a - b);
  const position = new Map(used.map((n, i) => [n, i]));
  const sections = Object.fromEntries(
    Object.entries(content.sections).map(([k, list]) => [
      k,
      list.map((it) => ({
        ...it,
        sources: it.sources.flatMap((n) => {
          const m = position.get(n);
          return m === undefined ? [] : [m];
        }),
      })),
    ]),
  );
  return { content: { ...content, sections }, sources: used.flatMap((n) => (sources[n] ? [sources[n]] : [])) };
}

/**
 * The checks every sheet gets, whichever way it was made, before it is saved.
 * - In "you" sections, fact ids that are not verified are removed. Generated
 *   lines left with none become fill-in tags (strict); imported ones are
 *   marked unverified (lenient: the user wrote or chose them).
 * - In "company" sections, a line with a number and no source is removed when
 *   generated, and marked unsourced when imported. Estimates keep their label.
 * - "Numbers to know" holds both: a line that rests on a verified fact follows
 *   the first rule, every other line the second.
 */
export function enforceRules(
  content: CheatSheetContent,
  verified: ReadonlySet<string>,
  strictness: "generated" | "imported",
): { content: CheatSheetContent; dropped: number; flagged: number } {
  let dropped = 0;
  let flagged = 0;
  const sections: Record<string, SheetItem[]> = {};
  for (const [key, list] of Object.entries(content.sections)) {
    const def = sectionByKey.get(key) ?? OTHER_SECTION;
    const out: SheetItem[] = [];
    for (const raw of list) {
      const it: SheetItem = { ...raw, factIds: raw.factIds.filter((id) => verified.has(id)) };
      // "Numbers to know" mixes the two: a line resting on a verified fact is the candidate's own figure, any other is the company's.
      const kind = key === "numbers" && it.factIds.length > 0 ? "you" : def.kind;
      if (kind === "you") {
        if (it.factIds.length === 0) {
          if (strictness === "generated") {
            it.flag = "fill_in";
            it.note ??= "the detail only you can supply";
          } else if (it.flag !== "fill_in") {
            it.flag = "unverified";
          }
          flagged += 1;
        } else if (it.flag === "fill_in" || it.flag === "unverified") {
          it.flag = null;
          it.note = null;
        }
      } else if (kind === "company") {
        if (it.sources.length === 0 && hasNumber(`${it.label} ${it.text}`) && it.flag !== "estimate") {
          if (strictness === "generated") {
            dropped += 1;
            continue;
          }
          it.flag = "unsourced";
          flagged += 1;
        }
      }
      out.push(it);
    }
    if (out.length) sections[key] = out;
  }
  return { content: { ...content, sections }, dropped, flagged };
}

/** The words printed on a sheet: every line and label, without headings or sources. */
export function sheetWords(content: Pick<CheatSheetContent, "sections" | "headline">): number {
  return wordCount(content.headline) + Object.values(content.sections).reduce((n, list) => n + list.reduce((m, it) => m + wordCount(`${it.label} ${it.text}`), 0), 0);
}

/** Plain text of a sheet, for search and for the copy box. */
export function sheetToText(content: CheatSheetContent, sources: readonly SheetSource[]): string {
  const lines: string[] = [content.headline];
  if (content.pills.length) lines.push(content.pills.join(" · "));
  for (const def of [...SECTIONS, OTHER_SECTION]) {
    const list = content.sections[def.key];
    if (!list?.length) continue;
    lines.push("", `## ${sectionTitle(def, content)}`);
    for (const it of list) lines.push(`- ${it.label ? `${it.label}: ` : ""}${it.text}`);
  }
  if (sources.length) {
    lines.push("", "## Sources");
    sources.forEach((s, i) => lines.push(`[S${i + 1}] ${s.title} ${s.url}`));
  }
  return lines.join("\n").trim();
}
