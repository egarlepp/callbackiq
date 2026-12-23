"use server";

import { startBackgroundRun } from "@/lib/app/background-runs";
import { companyLabel, personLabel } from "@/lib/app/run-labels";
import { redirect } from "@/lib/app/fresh-redirect";
import { claudeClient, friendlyError, requireUnlocked } from "@/lib/app/server";
import { companyColorSchema, companyIconSchema } from "@/lib/jobs/company-look";
import { COMPANY_TEXT_DETAIL_KEYS } from "@/lib/companies/company-details";
import { cleanPhrase, cleanTopics } from "@/lib/research/brief-topics";
import { NO_INSIGHTS, tryPersonInsights } from "@/lib/services/person-insights";
import {
  addPerson,
  applyFoundDetails,
  deletePerson,
  findOrCreateCompany,
  importPersonProfile,
  mergePerson,
  removePersonProfile,
  updateCompany,
  updatePerson,
  type CompanyInput,
  type PersonInput,
} from "@/lib/services/companies";
import { addToPack, assessPack, deleteCompanyAndPack, deletePackItem, readPackLinkAgain } from "@/lib/services/company-pack";
import { MAX_PROFILE_PDF_BYTES } from "@/lib/services/cheat-sheets";
import { addToBrief, deleteBrief, deleteBriefAddition, fillCompanyDetails, writeBrief } from "@/lib/services/research";
import { addDetailSchema, addPersonDetail, deletePersonDetail, setDetailInNotes } from "@/lib/services/person-details";

const str = (form: FormData, key: string): string => {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
};
const withError = (path: string, err: unknown) => {
  const [base, hash] = path.split("#");
  return `${base}${base?.includes("?") ? "&" : "?"}error=${encodeURIComponent(friendlyError(err))}${hash ? `#${hash}` : ""}`;
};
const companyPath = (companyId: string) => `/companies/${encodeURIComponent(companyId)}`;

/** The icon and color, only when the picker was touched; null keeps the current look. */
function lookFrom(form: FormData): CompanyInput["look"] {
  if (str(form, "companyLookSet") !== "1") return null;
  const icon = companyIconSchema.safeParse(str(form, "companyIcon"));
  const color = companyColorSchema.safeParse(str(form, "companyColor"));
  return { icon: icon.success ? icon.data : null, color: color.success ? color.data : null };
}

function personFrom(form: FormData): PersonInput {
  return {
    name: str(form, "name"),
    title: str(form, "title") || null,
    interviewRole: str(form, "interviewRole") || null,
    team: str(form, "team") || null,
    linkedinUrl: str(form, "linkedinUrl") || null,
    notes: str(form, "notes") || null,
  };
}

// ── Companies ───────────────────────────────────────────────────────────────

/** Adds a company, or opens the one you already have under that name. */
export async function addCompanyAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  let result: { id: string; created: boolean };
  try {
    result = findOrCreateCompany(ctx.database.db, str(form, "name"), { website: str(form, "website") || null, hq: str(form, "hq") || null, look: lookFrom(form) });
  } catch (err) {
    redirect(withError("/companies", err));
  }
  redirect(`${companyPath(result.id)}?${result.created ? "added=1" : "existing=1"}`);
}

export async function updateCompanyAction(companyId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    updateCompany(ctx.database.db, companyId, {
      name: str(form, "name"),
      website: str(form, "website") || null,
      hq: form.has("hq") ? str(form, "hq") || null : undefined,
      notes: str(form, "notes") || null,
      look: lookFrom(form),
      details: Object.fromEntries(COMPANY_TEXT_DETAIL_KEYS.map((k) => [k, form.has(k) ? str(form, k) || null : undefined])),
    });
  } catch (err) {
    redirect(withError(`${companyPath(companyId)}?edit=about#about`, err));
  }
  redirect(`${companyPath(companyId)}?saved=1#about`);
}

/** Takes the ticked details a research brief found, replacing the company's own. */
export async function applyResearchDetailsAction(companyId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const keys = form.getAll("use").filter((v): v is string => typeof v === "string");
  let n = 0;
  try {
    n = applyFoundDetails(ctx.database.db, companyId, keys);
  } catch (err) {
    redirect(withError(`${companyPath(companyId)}#about`, err));
  }
  redirect(n ? `${companyPath(companyId)}?saved=1#about` : `${companyPath(companyId)}?error=${encodeURIComponent("Tick at least one detail to use.")}#about`);
}

export async function deleteCompanyAction(companyId: string): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    await deleteCompanyAndPack(ctx, companyId);
  } catch (err) {
    redirect(withError(companyPath(companyId), err));
  }
  redirect("/companies?deleted=1");
}

// ── People ──────────────────────────────────────────────────────────────────

export async function addPersonAction(companyId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  let id: string;
  try {
    id = addPerson(ctx.database.db, companyId, personFrom(form));
  } catch (err) {
    redirect(withError(`${companyPath(companyId)}?add=person#people`, err));
  }
  redirect(`${companyPath(companyId)}?person=${encodeURIComponent(id)}#person-${id}`);
}

export async function updatePersonAction(companyId: string, personId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    updatePerson(ctx.database.db, companyId, personId, personFrom(form));
  } catch (err) {
    redirect(withError(`${companyPath(companyId)}#person-${personId}`, err));
  }
  redirect(`${companyPath(companyId)}?person=${encodeURIComponent(personId)}&saved=1#person-${personId}`);
}

export async function deletePersonAction(companyId: string, personId: string): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    deletePerson(ctx.database.db, companyId, personId);
  } catch (err) {
    redirect(withError(`${companyPath(companyId)}#people`, err));
  }
  redirect(`${companyPath(companyId)}?removed=1#people`);
}

export async function mergePersonAction(companyId: string, personId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const into = str(form, "into");
  try {
    mergePerson(ctx.database.db, companyId, personId, into);
  } catch (err) {
    redirect(withError(`${companyPath(companyId)}#person-${personId}`, err));
  }
  redirect(`${companyPath(companyId)}?person=${encodeURIComponent(into)}&merged=1#person-${into}`);
}

export async function importPersonProfileAction(companyId: string, personId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const anchor = `#person-${personId}`;
  const file = form.get("pdf");
  if (!(file instanceof File) || file.size === 0) redirect(withError(`${companyPath(companyId)}${anchor}`, new Error("Choose the PDF from LinkedIn's Save to PDF.")));
  if (file.size > MAX_PROFILE_PDF_BYTES) redirect(withError(`${companyPath(companyId)}${anchor}`, new Error("That PDF is larger than a LinkedIn profile (10 MB at most).")));
  const client = await claudeClient();
  if (!client) redirect(`${companyPath(companyId)}?error=NO_API_KEY${anchor}`);
  const db = ctx.database.db;
  const pdf = { fileName: file.name, data: Buffer.from(await file.arrayBuffer()) };
  const href = `${companyPath(companyId)}?person=${encodeURIComponent(personId)}${anchor}`;
  startBackgroundRun(
    ctx,
    { feature: "interviewer-profile", key: `interviewer-profile:person:${personId}`, label: `LinkedIn profile: ${personLabel(db, personId)}`, href },
    async () => {
      await importPersonProfile(db, client, companyId, personId, pdf);
      const full = await tryPersonInsights(db, client, personId);
      return { message: `The profile summary is saved on their card.${full ? "" : ` ${NO_INSIGHTS}`}`, href: `${companyPath(companyId)}?person=${encodeURIComponent(personId)}&profile=1${anchor}` };
    },
  );
  redirect(href);
}

export async function removePersonProfileAction(companyId: string, personId: string): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    removePersonProfile(ctx.database.db, companyId, personId);
  } catch (err) {
    redirect(withError(`${companyPath(companyId)}#person-${personId}`, err));
  }
  redirect(`${companyPath(companyId)}?person=${encodeURIComponent(personId)}#person-${personId}`);
}

// ── What they shared ────────────────────────────────────────────────────────

const personCard = (companyId: string, personId: string, extra = "") =>
  `${companyPath(companyId)}?person=${encodeURIComponent(personId)}${extra}#person-${personId}`;

/** Adds something they said about themselves, by hand, on their card. */
export async function addPersonDetailAction(companyId: string, personId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  let added = false;
  try {
    const input = addDetailSchema.parse({ interviewerId: personId, kind: str(form, "kind"), detail: str(form, "detail"), useInNotes: form.get("useInNotes") === "on" });
    added = addPersonDetail(ctx.database.db, input, { companyId });
  } catch (err) {
    redirect(withError(`${companyPath(companyId)}?person=${encodeURIComponent(personId)}#person-${personId}`, err));
  }
  redirect(personCard(companyId, personId, added ? "&detail=added" : "&detail=same"));
}

/** Lets Claude use one detail in thank-you notes to them, or stops it. */
export async function setDetailInNotesAction(companyId: string, personId: string, detailId: string, on: boolean): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    setDetailInNotes(ctx.database.db, companyId, detailId, on);
  } catch (err) {
    redirect(withError(`${companyPath(companyId)}?person=${encodeURIComponent(personId)}#person-${personId}`, err));
  }
  redirect(personCard(companyId, personId));
}

export async function deletePersonDetailAction(companyId: string, personId: string, detailId: string): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    deletePersonDetail(ctx.database.db, companyId, detailId);
  } catch (err) {
    redirect(withError(`${companyPath(companyId)}?person=${encodeURIComponent(personId)}#person-${personId}`, err));
  }
  redirect(personCard(companyId, personId));
}

// ── Research ────────────────────────────────────────────────────────────────

/** The extra topics and phrase picked on the research form. */
function extrasFrom(form: FormData) {
  return { topics: cleanTopics(form.getAll("topic")), phrase: cleanPhrase(str(form, "phrase")) };
}

export async function writeBriefAction(companyId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const roleId = str(form, "role") || null;
  const extras = extrasFrom(form);
  const client = await claudeClient({ roleId });
  if (!client) redirect(`${companyPath(companyId)}?error=NO_API_KEY#research`);
  const db = ctx.database.db;
  const href = `${companyPath(companyId)}#research`;
  startBackgroundRun(
    ctx,
    { feature: "research-company", key: `research-company:${companyId}`, label: `Research brief: ${companyLabel(db, companyId)}`, href },
    async () => {
      await writeBrief(db, client, companyId, roleId, extras);
      return { message: "The brief is saved on the company page, and empty About details are filled in.", href: `${companyPath(companyId)}?written=1#research` };
    },
  );
  redirect(href);
}

/** Looks up only the About card details with a few web searches and fills the empty ones. */
export async function fillDetailsAction(companyId: string): Promise<void> {
  const ctx = await requireUnlocked();
  const client = await claudeClient({ roleId: null });
  if (!client) redirect(`${companyPath(companyId)}?error=NO_API_KEY#about`);
  const db = ctx.database.db;
  const href = `${companyPath(companyId)}#about`;
  startBackgroundRun(
    ctx,
    { feature: "company-details", key: `company-details:${companyId}`, label: `Company details: ${companyLabel(db, companyId)}`, href },
    async () => {
      const n = await fillCompanyDetails(db, client, companyId);
      return {
        message: n
          ? `${n === 1 ? "1 empty detail" : `${n} empty details`} filled in on the company page.`
          : "Nothing new to fill in; any differences are listed on the company page.",
        href: `${companyPath(companyId)}?filled=${n}#about`,
      };
    },
  );
  redirect(href);
}

/** Researches the picked topics and phrase and adds them to the latest brief as extra sections. */
export async function addToBriefAction(companyId: string, briefId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const extras = extrasFrom(form);
  if (extras.topics.length === 0 && !extras.phrase) {
    redirect(`${companyPath(companyId)}?error=${encodeURIComponent("Pick a topic or type something to search for.")}#research`);
  }
  const client = await claudeClient({ roleId: null });
  if (!client) redirect(`${companyPath(companyId)}?error=NO_API_KEY#research`);
  const db = ctx.database.db;
  const href = `${companyPath(companyId)}#research`;
  // Same key as a fresh brief: one research run per company at a time, so an addition never lands on a brief being replaced.
  startBackgroundRun(
    ctx,
    { feature: "research-more", key: `research-company:${companyId}`, label: `Add to research brief: ${companyLabel(db, companyId)}`, href },
    async () => {
      await addToBrief(db, client, companyId, briefId, extras);
      return { message: "The new sections are added to the brief.", href: `${companyPath(companyId)}?added-research=1#research` };
    },
  );
  redirect(href);
}

export async function deleteBriefAdditionAction(companyId: string, additionId: string): Promise<void> {
  const ctx = await requireUnlocked();
  deleteBriefAddition(ctx.database.db, companyId, additionId);
  redirect(`${companyPath(companyId)}#research`);
}

export async function deleteBriefAction(companyId: string, briefId: string): Promise<void> {
  const ctx = await requireUnlocked();
  deleteBrief(ctx.database.db, briefId);
  redirect(`${companyPath(companyId)}#research`);
}

// ── Interview pack ──────────────────────────────────────────────────────────

/** Adds files, links and pasted text to the company's interview pack. Links are read from this computer. */
export async function addToPackAction(companyId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  let result: { added: number; skipped: number };
  try {
    const uploads = form.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
    result = await addToPack(ctx, companyId, {
      title: str(form, "title"),
      files: await Promise.all(uploads.map(async (f) => ({ name: f.name, data: Buffer.from(await f.arrayBuffer()) }))),
      links: str(form, "links").split(/\s+/),
      text: str(form, "text"),
    });
  } catch (err) {
    redirect(withError(`${companyPath(companyId)}?add=pack#pack`, err));
  }
  redirect(`${companyPath(companyId)}?pack=${result.added}&skipped=${result.skipped}#pack`);
}

export async function readPackLinkAgainAction(companyId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    await readPackLinkAgain(ctx, companyId, str(form, "itemId"));
  } catch (err) {
    redirect(withError(`${companyPath(companyId)}#pack`, err));
  }
  redirect(`${companyPath(companyId)}?pack=read#pack`);
}

export async function deletePackItemAction(companyId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    await deletePackItem(ctx, companyId, str(form, "itemId"));
  } catch (err) {
    redirect(withError(`${companyPath(companyId)}#pack`, err));
  }
  redirect(`${companyPath(companyId)}?pack=deleted#pack`);
}

/** Has Claude read the pack and pull out what matters before an interview. */
export async function assessPackAction(companyId: string): Promise<void> {
  const ctx = await requireUnlocked();
  const client = await claudeClient({ roleId: null });
  if (!client) redirect(`${companyPath(companyId)}?error=NO_API_KEY#pack`);
  const db = ctx.database.db;
  const href = `${companyPath(companyId)}#pack`;
  startBackgroundRun(
    ctx,
    { feature: "pack-highlights", key: `pack-highlights:${companyId}`, label: `Interview pack: ${companyLabel(db, companyId)}`, href },
    async () => {
      await assessPack(db, client, companyId);
      return { message: "The highlights are on the company page, under Interview pack.", href: `${companyPath(companyId)}?pack=assessed#pack` };
    },
  );
  redirect(href);
}
