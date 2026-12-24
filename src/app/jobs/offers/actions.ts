"use server";

import { revalidatePath } from "next/cache";
import type { ActionFormState } from "@/components/action-form";
import { redirect } from "@/lib/app/fresh-redirect";
import { friendlyError, requireUnlocked } from "@/lib/app/server";
import type { AppDatabase } from "@/lib/db/client";
import type { Ratings, Weights } from "@/lib/jobs/offer";
import { jobHref, offerHref } from "@/lib/links";
import {
  addOfferUpdate,
  clearToday,
  deleteAsk,
  deleteOffer,
  deleteOfferUpdate,
  saveAsk,
  saveOffer,
  saveOfferNumbers,
  saveRatings,
  saveToday,
  saveWeights,
  type AskInput,
} from "@/lib/services/offers";

/*
 * Server actions for offers. Pay is sensitive: it goes straight to the
 * encrypted store, and error messages name the field, never the amount.
 */

const str = (form: FormData, key: string): string => {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
};

/** Runs a save, then opens `to`; a save that is turned down hands its reason back to the form. */
async function saveThen(save: (db: AppDatabase) => void, to: string): Promise<ActionFormState> {
  const ctx = await requireUnlocked();
  try {
    save(ctx.database.db);
  } catch (err) {
    return { error: friendlyError(err) };
  }
  redirect(to);
}

/** The same for a plain button: the reason shows at the top of the job's page. */
async function removeThen(remove: (db: AppDatabase) => void, roleId: string, to = offerHref(roleId)): Promise<void> {
  const { error } = await saveThen(remove, to);
  if (error) redirect(`${jobHref(roleId)}?tab=offer&error=${encodeURIComponent(error)}`);
}

const termsFrom = (form: FormData) => ({
  currency: str(form, "currency"),
  rate: str(form, "rate"),
  base: str(form, "base"),
  bonusPct: str(form, "bonusPct"),
  signOn: str(form, "signOn"),
  equityYear: str(form, "equityYear"),
  equityCount: str(form, "equityCount"),
  equityNote: str(form, "equityNote"),
  matchPct: str(form, "matchPct"),
  health: str(form, "health"),
  daysOff: str(form, "daysOff"),
  location: str(form, "location"),
});

export async function pickOfferJobAction(_prev: ActionFormState, form: FormData): Promise<ActionFormState> {
  await requireUnlocked();
  const roleId = str(form, "roleId");
  if (!roleId) return { error: "Choose the job that made the offer, or add it with Add job." };
  redirect(offerHref(roleId, { edit: "terms" }));
}

export async function saveOfferAction(roleId: string, _prev: ActionFormState, form: FormData): Promise<ActionFormState> {
  return saveThen(
    (db) =>
      saveOffer(db, roleId, {
        ...termsFrom(form),
        startDate: str(form, "startDate"),
        receivedOn: str(form, "receivedOn"),
        answerBy: str(form, "answerBy"),
        answerTime: str(form, "answerTime"),
      }),
    offerHref(roleId),
  );
}

export async function deleteOfferAction(roleId: string): Promise<void> {
  await removeThen((db) => deleteOffer(db, roleId), roleId, jobHref(roleId));
}

export async function saveAskAction(roleId: string, askId: string | null, _prev: ActionFormState, form: FormData): Promise<ActionFormState> {
  const input = { term: str(form, "term"), label: str(form, "label"), value: str(form, "value"), reason: str(form, "reason"), factId: str(form, "factId"), status: str(form, "status") };
  return saveThen((db) => saveAsk(db, roleId, askId, input as AskInput), offerHref(roleId));
}

export async function deleteAskAction(roleId: string, askId: string): Promise<void> {
  await removeThen((db) => deleteAsk(db, roleId, askId), roleId);
}

export async function addUpdateAction(roleId: string, _prev: ActionFormState, form: FormData): Promise<ActionFormState> {
  return saveThen((db) => addOfferUpdate(db, roleId, { date: str(form, "date"), title: str(form, "title"), note: str(form, "note") }), `${jobHref(roleId)}?tab=offer#offer-log`);
}

export async function deleteUpdateAction(roleId: string, updateId: string): Promise<void> {
  await removeThen((db) => deleteOfferUpdate(db, roleId, updateId), roleId, `${jobHref(roleId)}?tab=offer#offer-log`);
}

export async function saveNumbersAction(roleId: string, _prev: ActionFormState, form: FormData): Promise<ActionFormState> {
  return saveThen((db) => saveOfferNumbers(db, roleId, { targetBase: str(form, "targetBase"), lowestBase: str(form, "lowestBase") }), `${jobHref(roleId)}?tab=offer&ok=${encodeURIComponent("Your numbers are saved.")}#offer-numbers`);
}

export async function saveTodayAction(_prev: ActionFormState, form: FormData): Promise<ActionFormState> {
  return saveThen((db) => saveToday(db, { ...termsFrom(form), company: str(form, "company"), role: str(form, "role") }), "/jobs/offers");
}

export async function clearTodayAction(): Promise<void> {
  const ctx = await requireUnlocked();
  clearToday(ctx.database.db);
  redirect("/jobs/offers");
}

/** Saves the sliders as they move. Returns why it could not, or null. */
export async function saveWeightsAction(weights: Weights): Promise<string | null> {
  const ctx = await requireUnlocked();
  try {
    saveWeights(ctx.database.db, weights);
  } catch (err) {
    return friendlyError(err);
  }
  revalidatePath("/jobs/offers");
  return null;
}

/** Saves the ratings of one offer, or of the job today when `roleId` is null. */
export async function saveRatingsAction(roleId: string | null, ratings: Ratings): Promise<string | null> {
  const ctx = await requireUnlocked();
  try {
    saveRatings(ctx.database.db, roleId, ratings);
  } catch (err) {
    return friendlyError(err);
  }
  revalidatePath("/jobs/offers");
  return null;
}
