/*
 * Where each kind of record lives in the app, so every table links a cell to
 * the same page. Ids are encoded; anchors match the ids on those pages.
 */

const enc = encodeURIComponent;

/** The site a web address is on, without "www.". */
export const linkHost = (url: string) => new URL(url).hostname.replace(/^www\./, "");

export const companyHref = (companyId: string) => `/companies/${enc(companyId)}`;
export const jobHref = (roleId: string) => `/jobs/${enc(roleId)}`;
/** The CV check for a job, with a CV picked (else the job's own, else the newest). */
export const cvCheckHref = (roleId: string, cvDocId?: string | null) => `${jobHref(roleId)}/cv-check${cvDocId ? `?cv=${enc(cvDocId)}` : ""}`;
/** The Jobs page's Job Fit tab, with a job picked (and a view, else the last one used). */
export function jobFitHref(roleId?: string | null, opts: { view?: string; hash?: string } = {}): string {
  const q = new URLSearchParams({ tab: "fit" });
  if (roleId) q.set("job", roleId);
  if (opts.view) q.set("view", opts.view);
  return `/jobs?${q.toString()}${opts.hash ? `#${opts.hash}` : ""}`;
}
/** A job's Offer tab, with one part of it open to change: the terms, an ask (its id, or "new"), or a new update. */
export function offerHref(roleId: string, opts: { edit?: "terms" | "update"; ask?: string; term?: string; more?: boolean } = {}): string {
  const q = new URLSearchParams({ tab: "offer" });
  if (opts.edit) q.set("edit", opts.edit);
  if (opts.ask) q.set("ask", opts.ask);
  if (opts.term) q.set("term", opts.term);
  if (opts.more) q.set("more", "1");
  return `${jobHref(roleId)}?${q}#${opts.more ? "more-time" : opts.edit === "update" ? "offer-log" : "offer"}`;
}
/** Where a negotiation practice is set up, with what is already known picked. */
export function practiceSetupHref(opts: { job?: string; call?: string; manner?: string } = {}): string {
  const q = new URLSearchParams(Object.entries(opts).filter((e): e is [string, string] => Boolean(e[1])));
  return `/jobs/offers/practice${q.size ? `?${q}` : ""}`;
}
export const practiceCallHref = (practiceId: string) => `/jobs/offers/practice/${enc(practiceId)}`;
export const interviewHref = (roleId: string, roundId: string) => `/jobs/${enc(roleId)}/interview/${enc(roundId)}`;
/** A round on the job page's Rounds strip, opened. */
export const stepHref = (roleId: string, stepId: string) => `/jobs/${enc(roleId)}?step=${enc(stepId)}#step-${enc(stepId)}`;
/** A person's card on their company's page, opened. */
export const personHref = (companyId: string, personId: string) => `/companies/${enc(companyId)}?person=${enc(personId)}#person-${enc(personId)}`;
export const sheetHref = (sheetId: string) => `/cheat-sheets/${enc(sheetId)}`;
export const sourceHref = (sourceId: string) => `/sources/${enc(sourceId)}`;
export const thankYouHref = (roundId: string) => `/thank-you-notes/${enc(roundId)}`;

/** "Acme's", or "Northwind Systems'" for a name ending in s. */
export function possessive(name: string): string {
  const n = name.trim();
  return /s$/i.test(n) ? `${n}'` : `${n}'s`;
}

/** Back-link text for a job: "Back to Acme's job", or "Back to the job" with no company. */
export function backToJobLabel(company: string | null | undefined): string {
  return company?.trim() ? `Back to ${possessive(company)} job` : "Back to the job";
}

/** Back-link text for an interview page: "Back to Interview 2", or a generic label without a number. */
export function backToInterviewLabel(number?: number | null): string {
  return number ? `Back to Interview ${number}` : "Back to the interview page";
}

/** The trail above a job's nested pages: Jobs › Company › Job title. */
export function jobCrumbs(job: { id: string; title: string; company?: string | null; companyId?: string | null }, opts: { includeJob?: boolean } = {}) {
  const crumbs: { label: string; href?: string }[] = [{ label: "Jobs", href: "/jobs" }];
  if (job.company) crumbs.push({ label: job.company, href: job.companyId ? companyHref(job.companyId) : undefined });
  if (opts.includeJob !== false) crumbs.push({ label: job.title, href: jobHref(job.id) });
  return crumbs;
}
