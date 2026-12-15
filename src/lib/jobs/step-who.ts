import { normalizeText } from "../services/similar";

/*
 * Who a round is with, kept as text on the round: one name per entry,
 * separated by semicolons ("Dana Okafor; Product lead"). An entry that names
 * someone at the job's company links to that person when it is shown; any
 * other entry is just a name. Linking by name matches how interviews link
 * their interviewers, so booking the round carries the same people over.
 */

export const WHO_SEPARATOR = "; ";
/** Longest "who" text a round keeps. */
export const WHO_MAX = 400;
/** Most names on one round. */
export const WHO_MAX_ENTRIES = 12;

/** A person at the job's company, as the round picker and detail show them. */
export interface CompanyPerson {
  id: string;
  name: string;
  /** Their part in the hiring process, such as "Hiring manager". */
  role: string | null;
  title: string | null;
}

/** One entry of a round's "who": a person at the company, or just a name. */
export interface WhoEntry {
  name: string;
  person: CompanyPerson | null;
}

const key = (name: string) => normalizeText(name);

/** The entries of a "who" text, in order, without blanks or repeats. */
export function splitWho(who: string | null | undefined): string[] {
  if (!who) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of who.split(";")) {
    const name = raw.trim().replace(/\s+/g, " ");
    const k = key(name);
    if (!name || !k || seen.has(k)) continue;
    seen.add(k);
    out.push(name);
  }
  return out;
}

/** Joins names into a "who" text, or null when there are none. Repeats are dropped. */
export function joinWho(names: readonly string[]): string | null {
  const list = splitWho(names.map((n) => n.replaceAll(";", ",")).join(";")).slice(0, WHO_MAX_ENTRIES);
  if (list.length === 0) return null;
  const text = list.join(WHO_SEPARATOR);
  return text.length > WHO_MAX ? text.slice(0, WHO_MAX).trim() : text;
}

/** The person at the company with this name, ignoring case and punctuation. */
export function personNamed(name: string, people: readonly CompanyPerson[]): CompanyPerson | null {
  const k = key(name);
  return k ? (people.find((p) => key(p.name) === k) ?? null) : null;
}

/** A round's "who" as entries, each linked to its person at the company when there is one. */
export function whoEntries(who: string | null | undefined, people: readonly CompanyPerson[]): WhoEntry[] {
  return splitWho(who).map((name) => {
    const person = personNamed(name, people);
    return { name: person?.name ?? name, person };
  });
}

/**
 * A "who" text after a person was renamed or merged: their entry takes the new
 * name, and a repeat of someone already listed is dropped. Returns the text
 * unchanged when they are not on it.
 */
export function renameInWho(who: string | null, from: string, to: string): string | null {
  const names = splitWho(who);
  const k = key(from);
  if (!names.some((n) => key(n) === k)) return who;
  return joinWho(names.map((n) => (key(n) === k ? to : n)));
}

/** "Hiring manager · VP Sales": what a person does, for pickers and chips. */
export function personDetail(p: Pick<CompanyPerson, "role" | "title">): string {
  return [p.role, p.title].filter(Boolean).join(" · ");
}
