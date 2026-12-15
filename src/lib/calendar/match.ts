import type { FeedEvent, FeedPerson } from "./parse";

/*
 * Spots calendar events that look like interviews and suggests which job one
 * belongs to. Suggestions only: an event is never assigned without the user
 * choosing the job.
 */

const INTERVIEW_WORDS = [
  "interview",
  "screen",
  "screening",
  "recruiter",
  "recruiting",
  "hiring manager",
  "hiring",
  "panel",
  "onsite",
  "on-site",
  "final round",
  "technical round",
  "case study",
  "take-home",
  "presentation round",
  "chat with",
  "conversation with",
  "intro call",
  "introductory call",
  "meet the team",
  "talent acquisition",
  "candidate",
];

/** Applicant tracking and interview scheduling services that send interview invites. */
const SCHEDULER_DOMAINS = [
  "greenhouse.io",
  "lever.co",
  "ashbyhq.com",
  "goodtime.io",
  "modernloop.io",
  "gem.com",
  "calendly.com",
  "myworkday.com",
  "workday.com",
  "icims.com",
  "smartrecruiters.com",
  "jobvite.com",
  "paradox.ai",
  "workable.com",
  "bamboohr.com",
  "teamtailor.com",
  "rippling.com",
  "hirevue.com",
  "codesignal.com",
  "hackerrank.com",
  "karat.com",
];

/** Mail providers and services whose domain says nothing about the company. */
const GENERIC_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "google.com",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "msn.com",
  "yahoo.com",
  "icloud.com",
  "me.com",
  "aol.com",
  "proton.me",
  "protonmail.com",
  "gmx.com",
  "zoho.com",
  "calendar.google.com",
  ...SCHEDULER_DOMAINS,
]);

const COMPANY_SUFFIXES = /\b(inc|incorporated|llc|ltd|limited|corp|corporation|co|company|gmbh|plc|ag|sa|bv|pty|group|holdings)\b\.?/g;

/** "Larkspur Data, Inc." → "larkspur data". */
export function normalizeCompany(name: string): string {
  return name
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(COMPANY_SUFFIXES, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** The organization part of an email domain: "jane@mail.larkspurdata.co.uk" → "larkspurdata". */
export function domainLabel(email: string | null): string | null {
  if (!email) return null;
  const domain = email.split("@")[1]?.toLowerCase();
  if (!domain || GENERIC_DOMAINS.has(domain) || [...GENERIC_DOMAINS].some((g) => domain.endsWith(`.${g}`))) return null;
  const labels = domain.split(".").filter(Boolean);
  if (labels.length < 2) return null;
  const secondLevel = /^(co|com|org|net|ac|gov|edu)$/.test(labels[labels.length - 2] ?? "") && labels.length >= 3;
  return labels[labels.length - (secondLevel ? 3 : 2)] ?? null;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const hasPhrase = (haystack: string, phrase: string) => phrase.length >= 2 && new RegExp(`(^|[^a-z0-9])${escapeRe(phrase)}([^a-z0-9]|$)`).test(haystack);

export interface InterviewSignal {
  likely: boolean;
  /** Short reasons, such as "says “interview”" or "sent by Greenhouse". */
  reasons: string[];
}

export function interviewSignal(event: FeedEvent): InterviewSignal {
  const reasons: string[] = [];
  const summary = event.summary.toLowerCase();
  const word = INTERVIEW_WORDS.find((w) => hasPhrase(summary, w)) ?? INTERVIEW_WORDS.find((w) => hasPhrase(event.haystack, w));
  if (word) reasons.push(`mentions “${word}”`);
  const scheduler = SCHEDULER_DOMAINS.find((d) => event.haystack.includes(d));
  if (scheduler) reasons.push(`scheduled through ${scheduler}`);
  return { likely: reasons.length > 0, reasons };
}

export interface JobMatchInfo {
  roleId: string;
  title: string;
  company: string | null;
  /** Interviewers already known at this job's company. */
  interviewers: readonly string[];
  open: boolean;
}

export interface JobSuggestion {
  roleId: string;
  reason: string;
  score: number;
}

const people = (event: FeedEvent): FeedPerson[] => [...(event.organizer ? [event.organizer] : []), ...event.attendees];

/**
 * The job this event most likely belongs to, or null. Known interviewer names
 * and the company's email domain count most; the company name in the event's
 * text counts too. Closed jobs are not suggested.
 */
export function suggestJob(event: FeedEvent, jobs: readonly JobMatchInfo[]): JobSuggestion | null {
  const attendeeNames = new Set(people(event).flatMap((p) => { const n = personName(p); return n ? [n.toLowerCase().trim()] : []; }));
  const domains = new Set(people(event).map((p) => domainLabel(p.email)).filter(Boolean) as string[]);
  let best: JobSuggestion | null = null;
  for (const job of jobs) {
    if (!job.open) continue;
    let score = 0;
    const reasons: string[] = [];
    const known = job.interviewers.find((n) => attendeeNames.has(n.toLowerCase().trim()));
    if (known) {
      score += 3;
      reasons.push(`${known} is invited`);
    }
    if (job.company) {
      const company = normalizeCompany(job.company);
      const squashed = company.replace(/ /g, "");
      const firstWord = company.split(" ")[0] ?? "";
      const domain = [...domains].find((d) => d === squashed || (firstWord.length >= 4 && d.startsWith(firstWord)));
      if (domain) {
        score += 3;
        reasons.push(`an invitee's email is at ${domain}`);
      }
      if (company && hasPhrase(event.haystack, company)) {
        score += 2;
        reasons.push(`mentions ${job.company}`);
      }
    }
    if (score > 0 && (!best || score > best.score)) best = { roleId: job.roleId, score, reason: reasons.join("; ") };
  }
  return best;
}

/** Addresses that are machines, not people: no-reply senders, rooms and group calendars. */
const NOT_A_PERSON = /^(no-?reply|do-?not-?reply|notifications?|calendar|scheduling|invites?|recruiting-noreply)([+.@-]|$)|@(resource\.calendar\.google\.com|group\.calendar\.google\.com)$/i;

/**
 * A readable name from an address when the invite gives none, as Google often
 * does: "jane.doe@acme.com" → "Jane Doe". Null for machine addresses.
 */
export function nameFromEmail(email: string | null): string | null {
  if (!email || NOT_A_PERSON.test(email)) return null;
  const local = email.split("@")[0]?.replace(/\+.*$/, "") ?? "";
  const words = local
    .split(/[._-]+/)
    .filter((w) => /^[a-z']+$/i.test(w));
  if (!words.length) return null;
  return words.map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(" ").slice(0, 120);
}

/** The name to show for a person: their display name, else one made from their address. */
export function personName(p: FeedPerson): string | null {
  if (p.email && /@(resource|group)\.calendar\.google\.com$/i.test(p.email)) return null;
  if (p.email && NOT_A_PERSON.test(p.email)) return p.name && !/^(no-?reply|calendar)/i.test(p.name) ? p.name : null;
  return p.name ?? nameFromEmail(p.email);
}

/**
 * Names to pre-fill as interviewers: invitees, without the calendar's owner
 * and machine addresses. Falls back to the organizer when nobody else is listed.
 */
export function suggestedInterviewers(event: FeedEvent, ownerEmails: ReadonlySet<string>): string[] {
  const isOwner = (p: FeedPerson) => (p.email ? ownerEmails.has(p.email) : false);
  const named = event.attendees.flatMap((p) => {
    const name = isOwner(p) ? null : personName(p);
    return name ? [name] : [];
  });
  if (named.length) return [...new Set(named)].slice(0, 12);
  const org = event.organizer;
  const orgName = org && !isOwner(org) ? personName(org) : null;
  return orgName ? [orgName] : [];
}
