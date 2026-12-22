"use server";

import { startBackgroundRun } from "@/lib/app/background-runs";
import { documentLabel } from "@/lib/app/run-labels";
import { redirect } from "@/lib/app/fresh-redirect";
import { claudeClient, friendlyError, requireUnlocked } from "@/lib/app/server";
import { extractDocumentText } from "@/lib/ingest/parse";
import { runFactExtraction } from "@/lib/services/profile";
import { deleteProfileImport, importFactChoiceSchema, renameCv, replaceCv } from "@/lib/services/profile-imports";
import { MAX_UPLOAD_BYTES } from "@/lib/services/sources";
import { importWebProfile } from "@/lib/services/web-profile-import";
import { WebProfileError } from "@/lib/ingest/web-profile";
import { getUserProfile, PhotoError, profileEditSchema, removeProfilePhoto, saveUserProfile, setProfilePhoto } from "@/lib/services/user-profile";

const field = (form: FormData, key: string): string => {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
};

const PHOTO_ERRORS: Record<PhotoError["code"], string> = {
  EMPTY: "Pick a photo to upload.",
  TOO_LARGE: "That photo is over 20 MB. Pick a smaller one.",
  NOT_AN_IMAGE: "Use a PNG, JPEG or WebP photo.",
};

/** Saves your name, headline and the rest of the card at the top of the Profile page. */
export async function saveUserProfileAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const typed = field(form, "regions_other")
    .split(",")
    .map((r) => r.trim())
    .filter(Boolean);
  const regions = [...form.getAll("regions").filter((v): v is string => typeof v === "string"), ...typed];
  const parsed = profileEditSchema.safeParse({
    name: field(form, "name"),
    headline: field(form, "headline"),
    location: field(form, "location"),
    regions,
    targetRole: field(form, "targetRole"),
    about: field(form, "about"),
    githubUrl: field(form, "githubUrl"),
    portfolioUrl: field(form, "portfolioUrl"),
  });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const what = issue?.path[0] ? `${String(issue.path[0])}: ` : "";
    redirect(`/profile?error=${encodeURIComponent(`${what}${issue?.message ?? "Check the profile fields"}`)}`);
  }
  saveUserProfile(ctx.database.db, parsed.data);
  redirect("/profile?saved=1");
}

/** Encrypts a new profile photo into the vault. It is never sent to Claude. */
export async function uploadPhotoAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const file = form.get("photo");
  let message: string | null = null;
  try {
    if (!(file instanceof File)) throw new PhotoError("EMPTY");
    await setProfilePhoto(ctx, Buffer.from(await file.arrayBuffer()));
  } catch (err) {
    message = err instanceof PhotoError ? PHOTO_ERRORS[err.code] : friendlyError(err);
  }
  redirect(message ? `/profile?error=${encodeURIComponent(message)}` : "/profile?photo=1");
}

export async function removePhotoAction(): Promise<void> {
  const ctx = await requireUnlocked();
  await removeProfilePhoto(ctx);
  redirect("/profile?photo=0");
}

const back = (query: string, hash: string) => `/profile?${query}#${hash}`;
const failed = (err: unknown, hash: string) => back(`error=${encodeURIComponent(friendlyError(err))}`, hash);

/**
 * Deletes a CV, LinkedIn or playbook import. Its facts are kept, deleted if
 * unverified, or all deleted, as the user picked in the confirm panel.
 */
export async function deleteImportAction(docId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  let to: string;
  try {
    const choice = importFactChoiceSchema.parse(field(form, "facts") || "drop_unverified");
    const r = await deleteProfileImport(ctx, docId, choice);
    to = back(`import_deleted=1&facts_deleted=${r.deletedFacts}&facts_kept=${r.keptFacts}`, "imports");
  } catch (err) {
    to = failed(err, "imports");
  }
  redirect(to);
}

/**
 * Replaces a CV with a newer version. Jobs that used the old CV move to the
 * new one. With "Extract facts now" ticked and a Claude key set, the new CV's
 * text is sent to Claude straight away; facts already in the profile word for
 * word are skipped and look-alikes are flagged.
 */
export async function replaceCvAction(docId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const file = form.get("file");
  let to: string;
  try {
    if (!(file instanceof File) || file.size === 0) throw new Error("Choose the newer CV file.");
    if (file.size > MAX_UPLOAD_BYTES) throw new Error("That file is over 20 MB.");
    const choice = importFactChoiceSchema.parse(field(form, "facts") || "drop_unverified");
    const original = Buffer.from(await file.arrayBuffer());
    const { text } = await extractDocumentText(original, file.name);
    const r = await replaceCv(ctx, docId, { fileName: file.name, original, text, title: field(form, "title") }, choice);
    const done = `cv_replaced=1&facts_deleted=${r.deletedFacts}&facts_kept=${r.keptFacts}&moved=${r.movedJobs}`;
    const client = field(form, "extract") === "on" ? await claudeClient() : null;
    to = back(done, "cv");
    // The swap itself is local; reading the new CV's facts goes on in the background.
    if (client) {
      startBackgroundRun(
        ctx,
        { feature: "extract-facts", key: `extract-facts:${r.newDocId}`, label: `Profile facts: ${documentLabel(ctx.database.db, r.newDocId)}`, href: "/profile#facts" },
        async () => {
          const outcome = await runFactExtraction(ctx, client, r.newDocId);
          return outcome.ok
            ? { message: `${outcome.added} new ${outcome.added === 1 ? "fact" : "facts"} to verify.`, href: back(`${done}&cv_added=${outcome.added}&cv_same=${outcome.same}&cv_similar=${outcome.similar}`, "facts") }
            : { failed: true, message: friendlyError(outcome.code), href: back(`${done}&error=${encodeURIComponent(outcome.code)}`, "cv") };
        },
      );
    }
  } catch (err) {
    to = failed(err, "cv");
  }
  redirect(to);
}

/** Renames a CV, such as "CV for SE leader roles", so the right one is easy to pick for a job. */
export async function renameCvAction(docId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  let to: string;
  try {
    renameCv(ctx.database.db, docId, field(form, "title"));
    to = back("cv_renamed=1", "cv");
  } catch (err) {
    to = failed(err, "cv");
  }
  redirect(to);
}

/**
 * Reads the public GitHub profile or portfolio page saved on the Profile card and has Claude pull facts from it,
 * in the background like every Claude run. Only runs on this button press; the facts land unverified.
 */
export async function importWebProfileAction(source: "github" | "portfolio"): Promise<void> {
  const ctx = await requireUnlocked();
  const client = await claudeClient();
  if (!client) redirect("/profile?error=NO_API_KEY");
  const me = getUserProfile(ctx.database.db);
  const name = source === "github" ? "GitHub" : "portfolio";
  if (!(source === "github" ? me.githubUrl : me.portfolioUrl)) {
    redirect(`/profile?error=${encodeURIComponent(`Add your ${name} link with Edit profile first.`)}#edit-profile`);
  }
  startBackgroundRun(
    ctx,
    { feature: "web-profile-facts", key: `web-profile-facts:${source}`, label: source === "github" ? "Profile facts: GitHub" : "Profile facts: portfolio", href: "/profile#web-links" },
    async () => {
      try {
        const { extraction: x } = await importWebProfile(ctx, source, client);
        return x.ok
          ? {
              message: `${x.added} new ${x.added === 1 ? "fact" : "facts"} from your ${name} to verify.`,
              href: `/profile?web=${source}&cv_added=${x.added}&cv_same=${x.same}&cv_similar=${x.similar}#facts`,
            }
          : { failed: true, message: `Your ${name} was read and saved under Imports, but the AI could not pull facts from it: ${friendlyError(x.code)}`, href: "/profile#imports" };
      } catch (err) {
        if (err instanceof WebProfileError) return { failed: true, message: err.message, href: "/profile#web-links" };
        throw err;
      }
    },
  );
  redirect("/profile#web-links");
}
