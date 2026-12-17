import { COMPANY_ICONS, iconForIndustry, type CompanyIcon } from "../jobs/company-look";

/*
 * The "About the company" details a research brief can fill in: where the
 * company is, its website, its space (the icon), what it does, when it was
 * founded, its size, who owns or funds it and who runs it. Claude writes them
 * as "Label: value" lines above the brief's first heading; they are web
 * content, so every value is cut short and kept as plain text.
 *
 * A brief fills only the company's empty details. Any detail the user typed is
 * never replaced: the company page lists what the research found differently
 * and the user ticks the ones to use.
 */

/** Text details stored on the company, in the order the About card shows them. */
export const COMPANY_TEXT_DETAILS = {
  summary: { label: "What they do", max: 300, hint: "one or two sentences" },
  founded: { label: "Founded", max: 40, hint: "year" },
  employees: { label: "Size", max: 60, hint: "employees, roughly" },
  ownership: { label: "Ownership and funding", max: 160, hint: "public (ticker), private, latest round" },
  ceo: { label: "CEO", max: 120, hint: "who runs it" },
} as const;
export type CompanyTextDetail = keyof typeof COMPANY_TEXT_DETAILS;
export const COMPANY_TEXT_DETAIL_KEYS = Object.keys(COMPANY_TEXT_DETAILS) as CompanyTextDetail[];

/** Every detail a brief can find, as stored on research_briefs.details. */
export interface ResearchDetails {
  hq: string | null;
  website: string | null;
  /** The COMPANY_ICONS key for the space the company is in. */
  industry: CompanyIcon | null;
  summary: string | null;
  founded: string | null;
  employees: string | null;
  ownership: string | null;
  ceo: string | null;
}
export type ResearchDetailKey = keyof ResearchDetails;

export const RESEARCH_DETAIL_LABELS: Record<ResearchDetailKey, string> = {
  hq: "HQ",
  website: "Website",
  industry: "Space",
  summary: COMPANY_TEXT_DETAILS.summary.label,
  founded: COMPANY_TEXT_DETAILS.founded.label,
  employees: COMPANY_TEXT_DETAILS.employees.label,
  ownership: COMPANY_TEXT_DETAILS.ownership.label,
  ceo: COMPANY_TEXT_DETAILS.ceo.label,
};
export const RESEARCH_DETAIL_KEYS = Object.keys(RESEARCH_DETAIL_LABELS) as ResearchDetailKey[];

export const HQ_MAX = 120;

export const emptyDetails = (): ResearchDetails => ({
  hq: null,
  website: null,
  industry: null,
  summary: null,
  founded: null,
  employees: null,
  ownership: null,
  ceo: null,
});

/**
 * Makes a model-written line plain text: strips tags until none are left (one
 * pass would turn "<scr<b>ipt>" into "<script>"), then drops any leftover
 * angle bracket or Markdown emphasis character.
 */
export function toPlainText(value: string): string {
  let out = value;
  let prev: string;
  do {
    prev = out;
    out = out.replace(/<[^<>]*>/g, "");
  } while (out !== prev);
  return out.replace(/[*_`<>]/g, "").replace(/\s+/g, " ").trim();
}

const NOT_FOUND = /^(?:not found|unknown|n\/?a|none|not available|-+|–)?\.?$/i;

/** An http(s) address, with https:// added when the model wrote a bare domain. */
export function cleanWebsite(value: string): string | null {
  const v = value.trim().replace(/[.,;)]+$/, "");
  if (!v || /\s/.test(v)) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(v) ? v : `https://${v}`);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (!url.hostname.includes(".") || url.username || url.password) return null;
    return url.toString().slice(0, 500);
  } catch {
    return null;
  }
}

/** The labels Claude may write, mapped to the detail each one fills. */
const LINE_KEYS: Record<string, ResearchDetailKey> = {
  headquarters: "hq",
  hq: "hq",
  website: "website",
  industry: "industry",
  space: "industry",
  "what they do": "summary",
  summary: "summary",
  founded: "founded",
  employees: "employees",
  size: "employees",
  ownership: "ownership",
  "ownership and funding": "ownership",
  ceo: "ceo",
};

const LINE = /^\s*(?:[-*]\s*)?(?:\*\*)?([A-Za-z][A-Za-z ]{1,30}?)(?:\*\*)?\s*:\s*(?:\*\*)?\s*(.*?)\s*$/;

function cleanValue(key: ResearchDetailKey, raw: string): ResearchDetails[ResearchDetailKey] {
  if (key === "website") return cleanWebsite(toPlainText(raw));
  const text = toPlainText(raw).replace(/\.$/, key === "summary" ? "." : "");
  if (NOT_FOUND.test(text)) return null;
  if (key === "industry") return iconForIndustry(text);
  const max = key === "hq" ? HQ_MAX : COMPANY_TEXT_DETAILS[key].max;
  return text.slice(0, max);
}

/**
 * Takes the "Label: value" lines off the top of a brief. Only lines before the
 * first heading count, so a sentence in the body is never read as one. A
 * brief from before these lines existed has at most a Headquarters line.
 */
export function splitBriefDetails(text: string): { markdown: string; details: ResearchDetails } {
  const details = emptyDetails();
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const kept: string[] = [];
  let inBody = false;
  for (const line of lines) {
    if (!inBody && /^\s*#/.test(line)) inBody = true;
    if (inBody) {
      kept.push(line);
      continue;
    }
    const m = LINE.exec(line);
    const key = m ? LINE_KEYS[(m[1] ?? "").trim().toLowerCase()] : undefined;
    if (!m || !key) {
      kept.push(line);
      continue;
    }
    const value = cleanValue(key, m[2] ?? "");
    if (value !== null && details[key] === null) (details as unknown as Record<string, unknown>)[key] = value;
  }
  return { markdown: kept.join("\n").trim(), details };
}

/** The list of spaces for the prompt, so Claude answers with one of them. */
export function industryChoices(): string {
  return Object.values(COMPANY_ICONS)
    .map((v) => v.label)
    .filter((l) => l !== "General" && l !== "Startup")
    .join("; ");
}

/** Reads stored details defensively: rows from older versions have none, and unknown values are dropped. */
export function readDetails(stored: unknown, hq: string | null = null): ResearchDetails {
  const out = emptyDetails();
  const src = stored && typeof stored === "object" ? (stored as Record<string, unknown>) : {};
  for (const key of RESEARCH_DETAIL_KEYS) {
    const v = src[key];
    if (typeof v !== "string" || !v.trim()) continue;
    if (key === "industry") out.industry = v in COMPANY_ICONS ? (v as CompanyIcon) : null;
    else (out as unknown as Record<string, string>)[key] = v;
  }
  if (!out.hq && hq) out.hq = hq;
  return out;
}

export interface CompanyDetailValues {
  hq: string | null;
  website: string | null;
  icon: string | null;
  summary: string | null;
  founded: string | null;
  employees: string | null;
  ownership: string | null;
  ceo: string | null;
}

const same = (a: string, b: string) => a.trim().toLowerCase().replace(/\s+/g, " ") === b.trim().toLowerCase().replace(/\s+/g, " ");
const host = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return u.toLowerCase();
  }
};

/** What a brief would fill on a company whose details are empty: every found value for an empty field. */
export function detailsToFill(company: CompanyDetailValues, found: ResearchDetails): Partial<CompanyDetailValues> {
  const out: Partial<CompanyDetailValues> = {};
  for (const key of RESEARCH_DETAIL_KEYS) {
    const value = found[key];
    if (!value) continue;
    if (key === "industry") {
      if (!company.icon) out.icon = value;
    } else if (!company[key]?.trim()) out[key] = value;
  }
  return out;
}

export interface DetailDifference {
  key: ResearchDetailKey;
  label: string;
  current: string | null;
  found: string;
}

/** Found values that differ from what the company already has (filled ones only; empty ones were filled already). */
export function detailDifferences(company: CompanyDetailValues, found: ResearchDetails, spaceLabel: (icon: string) => string): DetailDifference[] {
  const out: DetailDifference[] = [];
  for (const key of RESEARCH_DETAIL_KEYS) {
    const value = found[key];
    if (!value) continue;
    if (key === "industry") {
      if (company.icon && company.icon !== value) out.push({ key, label: RESEARCH_DETAIL_LABELS[key], current: spaceLabel(company.icon), found: spaceLabel(value) });
      if (!company.icon) out.push({ key, label: RESEARCH_DETAIL_LABELS[key], current: null, found: spaceLabel(value) });
      continue;
    }
    const current = company[key];
    if (key === "website" ? current && host(current) === host(value) : current && same(current, value)) continue;
    out.push({ key, label: RESEARCH_DETAIL_LABELS[key], current: current?.trim() ? current : null, found: value });
  }
  return out;
}

/** The company columns to set when the user takes some found details. */
export function detailUpdates(found: ResearchDetails, keys: readonly ResearchDetailKey[]): Partial<CompanyDetailValues> {
  const out: Partial<CompanyDetailValues> = {};
  for (const key of keys) {
    const value = found[key];
    if (!value) continue;
    if (key === "industry") out.icon = value;
    else out[key] = value;
  }
  return out;
}
