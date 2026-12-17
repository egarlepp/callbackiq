"use server";

import { startBackgroundRun } from "@/lib/app/background-runs";
import { companyLabel, personLabel } from "@/lib/app/run-labels";
import { redirect } from "@/lib/app/fresh-redirect";
import { claudeClient, friendlyError, requireUnlocked } from "@/lib/app/server";
import { companyColorSchema, companyIconSchema } from "@/lib/jobs/company-look";
import {
  addPerson,
  applyResearchHq,
  deleteCompany,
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
import { MAX_PROFILE_PDF_BYTES } from "@/lib/services/cheat-sheets";
import { deleteBrief, writeBrief } from "@/lib/services/research";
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
    });
  } catch (err) {
    redirect(withError(`${companyPath(companyId)}?edit=about#about`, err));
  }
  redirect(`${companyPath(companyId)}?saved=1#about`);
}

/** Takes the headquarters a research brief found, replacing the one on the company. */
export async function applyResearchHqAction(companyId: string, briefId: string): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    applyResearchHq(ctx.database.db, companyId, briefId);
  } catch (err) {
    redirect(withError(`${companyPath(companyId)}#about`, err));
  }
  redirect(`${companyPath(companyId)}?saved=1#about`);
}

export async function deleteCompanyAction(companyId: string): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    deleteCompany(ctx.database.db, companyId);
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
      return { message: "The profile summary is saved on their card.", href: `${companyPath(companyId)}?person=${encodeURIComponent(personId)}&profile=1${anchor}` };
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

export async function writeBriefAction(companyId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const roleId = str(form, "role") || null;
  const client = await claudeClient({ roleId });
  if (!client) redirect(`${companyPath(companyId)}?error=NO_API_KEY#research`);
  const db = ctx.database.db;
  const href = `${companyPath(companyId)}#research`;
  startBackgroundRun(
    ctx,
    { feature: "research-company", key: `research-company:${companyId}`, label: `Research brief: ${companyLabel(db, companyId)}`, href },
    async () => {
      await writeBrief(db, client, companyId, roleId);
      return { message: "The brief is saved on the company page.", href: `${companyPath(companyId)}?written=1#research` };
    },
  );
  redirect(href);
}

export async function deleteBriefAction(companyId: string, briefId: string): Promise<void> {
  const ctx = await requireUnlocked();
  deleteBrief(ctx.database.db, briefId);
  redirect(`${companyPath(companyId)}#research`);
}
