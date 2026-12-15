import { normalizeText, textSimilarity } from "../services/similar";

/*
 * "Do I already have this company, or this person?" Pure and local, so the
 * add forms can point out a look-alike while the user types. It only ever
 * points things out: the user decides whether to open the existing record or
 * add a new one anyway.
 */

const COMPANY_SUFFIXES = new Set([
  "inc",
  "incorporated",
  "llc",
  "ltd",
  "limited",
  "corp",
  "corporation",
  "co",
  "company",
  "gmbh",
  "plc",
  "ag",
  "sa",
  "bv",
  "pty",
  "group",
  "holdings",
  "the",
  "and",
]);

/** "The Acme Co., Inc." and "acme" share the key "acme". */
export function companyKey(name: string): string {
  return normalizeText(name)
    .split(" ")
    .filter((w) => w && !COMPANY_SUFFIXES.has(w))
    .join(" ");
}

export interface NamedRecord {
  id: string;
  name: string;
}

export interface LookAlike<T extends NamedRecord> {
  item: T;
  /** "same": the same name once case, punctuation and suffixes are ignored. */
  level: "same" | "similar";
}

/** Existing companies that look like `name`, the closest first. At most three. */
export function similarCompanies<T extends NamedRecord>(name: string, existing: readonly T[]): LookAlike<T>[] {
  const key = companyKey(name);
  if (key.length < 2) return [];
  const out: (LookAlike<T> & { score: number })[] = [];
  for (const item of existing) {
    const other = companyKey(item.name);
    if (!other) continue;
    if (other === key) {
      out.push({ item, level: "same", score: 1 });
      continue;
    }
    const contains = (other.length >= 3 && key.split(" ").includes(other)) || (key.length >= 3 && other.split(" ").includes(key));
    const score = Math.max(contains ? 0.8 : 0, textSimilarity(key, other));
    if (score >= 0.6) out.push({ item, level: "similar", score });
  }
  return out
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map(({ item, level }) => ({ item, level }));
}

const nameParts = (name: string) => normalizeText(name).split(" ").filter(Boolean);

/**
 * Existing people at a company who may be `name`: the same name ignoring case
 * and punctuation ("same"), or the same first and last name with a middle name
 * added or dropped, or a first initial ("similar": "Dana Ko" and "Dana J. Ko").
 */
export function similarPeople<T extends NamedRecord>(name: string, existing: readonly T[]): LookAlike<T>[] {
  const parts = nameParts(name);
  if (parts.length === 0) return [];
  const out: LookAlike<T>[] = [];
  for (const item of existing) {
    const other = nameParts(item.name);
    if (other.length === 0) continue;
    if (other.join(" ") === parts.join(" ")) {
      out.push({ item, level: "same" });
      continue;
    }
    if (parts.length < 2 || other.length < 2) continue;
    const firstA = parts[0] as string;
    const firstB = other[0] as string;
    const sameLast = parts[parts.length - 1] === other[other.length - 1];
    const firstMatch = firstA === firstB || (firstA.length === 1 && firstB.startsWith(firstA)) || (firstB.length === 1 && firstA.startsWith(firstB));
    if (sameLast && firstMatch) out.push({ item, level: "similar" });
  }
  return out.sort((a, b) => (a.level === b.level ? 0 : a.level === "same" ? -1 : 1)).slice(0, 3);
}
