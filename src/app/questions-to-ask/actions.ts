"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "@/lib/app/fresh-redirect";
import { friendlyError, requireUnlocked } from "@/lib/app/server";
import type { AppDatabase } from "@/lib/db/client";
import { askListFor, editAskList } from "@/lib/services/interview-page";
import { renameAskStage } from "@/lib/services/ask-stages";
import {
  addAskQuestion,
  addAskToInterview,
  roundRoleId,
  setAskedBackUseful,
  addStarterAskQuestions,
  bulkTagAskQuestions,
  deleteAskQuestions,
  importSheetAsks,
  updateAskQuestion,
  type AskQuestionInput,
} from "@/lib/services/ask-library";

const PAGE = "/questions-to-ask";

const str = (form: FormData, key: string): string => {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
};
const strings = (form: FormData, key: string) =>
  form.getAll(key).filter((v): v is string => typeof v === "string");

/** Ticked choices plus the comma-separated "other" box beside them. */
function tagsFrom(form: FormData, name: string): string[] {
  return [
    ...strings(form, name),
    ...str(form, `${name}Other`)
      .split(",")
      .map((t) => t.trim()),
  ].filter(Boolean);
}

function questionFrom(form: FormData): AskQuestionInput {
  return {
    text: str(form, "text"),
    why: str(form, "why"),
    theme: str(form, "theme"),
    companyId: str(form, "companyId"),
    roleTags: tagsFrom(form, "roleTag"),
    audiences: tagsFrom(form, "audience"),
    stages: tagsFrom(form, "stage"),
  };
}

/** Only ever back to this page, keeping its filters and sort. */
function backTo(form: FormData): string {
  const raw = str(form, "back");
  return raw === PAGE || raw.startsWith(`${PAGE}?`) ? raw : PAGE;
}
const withParam = (back: string, key: string, value: string) => {
  const [path, qs = ""] = back.split("?");
  const params = new URLSearchParams(qs);
  for (const k of [
    "error",
    "added",
    "saved",
    "deleted",
    "tagged",
    "starter",
    "imported",
    "edit",
    "add",
    "import",
    "toRound",
    "listChanged",
    "useful",
    "renamed",
    "renaming",
  ])
    params.delete(k);
  params.set(key, value);
  return `${path}?${params.toString()}`;
};

export async function addAskQuestionAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const back = backTo(form);
  try {
    addAskQuestion(ctx.database.db, questionFrom(form));
  } catch (err) {
    redirect(withParam(back, "error", friendlyError(err)));
  }
  revalidatePath(PAGE);
  redirect(withParam(back, "added", "1"));
}

export async function updateAskQuestionAction(
  id: string,
  form: FormData,
): Promise<void> {
  const ctx = await requireUnlocked();
  const back = backTo(form);
  try {
    updateAskQuestion(ctx.database.db, id, questionFrom(form));
  } catch (err) {
    redirect(
      `${withParam(back, "error", friendlyError(err))}&edit=${encodeURIComponent(id)}`,
    );
  }
  revalidatePath(PAGE);
  redirect(withParam(back, "saved", "1"));
}

export async function deleteAskQuestionAction(
  id: string,
  form: FormData,
): Promise<void> {
  const ctx = await requireUnlocked();
  deleteAskQuestions(ctx.database.db, [id]);
  revalidatePath(PAGE);
  redirect(withParam(backTo(form), "deleted", "1"));
}

/** The bulk bar: tag or delete every ticked question. */
export async function bulkAskAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const back = backTo(form);
  const ids = strings(form, "askId");
  if (str(form, "intent") === "interview") {
    let n = 0;
    try {
      n = addToRound(ctx.database.db, str(form, "bulkRound"), ids);
    } catch (err) {
      redirect(withParam(back, "error", friendlyError(err)));
    }
    revalidatePath(PAGE);
    redirect(withParam(back, "toRound", String(n)));
  }
  if (str(form, "intent") === "delete") {
    const n = deleteAskQuestions(ctx.database.db, ids);
    revalidatePath(PAGE);
    redirect(withParam(back, "deleted", String(n)));
  }
  let changed = 0;
  try {
    const theme = str(form, "bulkTheme").trim();
    const themeMode = str(form, "themeMode");
    const company = str(form, "bulkCompany");
    changed = bulkTagAskQuestions(ctx.database.db, {
      ids,
      theme:
        themeMode === "set"
          ? { mode: "set", value: theme }
          : themeMode === "clear"
            ? { mode: "clear" }
            : { mode: "keep" },
      company:
        company === "__any"
          ? { mode: "any" }
          : company
            ? { mode: "set", value: company }
            : { mode: "keep" },
      addStages: tagsFrom(form, "bulkStage"),
      addAudiences: tagsFrom(form, "bulkAudience"),
      addRoles: tagsFrom(form, "bulkRole"),
    });
  } catch (err) {
    redirect(withParam(back, "error", friendlyError(err)));
  }
  revalidatePath(PAGE);
  redirect(withParam(back, "tagged", String(changed)));
}

export async function addStarterAction(): Promise<void> {
  const ctx = await requireUnlocked();
  let n = 0;
  try {
    n = addStarterAskQuestions(ctx.database.db);
  } catch (err) {
    redirect(withParam(PAGE, "error", friendlyError(err)));
  }
  revalidatePath(PAGE);
  redirect(withParam(PAGE, "starter", String(n)));
}

export async function importSheetAsksAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  let n = 0;
  try {
    n = importSheetAsks(
      ctx.database.db,
      strings(form, "pick"),
      strings(form, "general"),
    );
  } catch (err) {
    redirect(withParam(PAGE, "error", friendlyError(err)));
  }
  revalidatePath(PAGE);
  redirect(withParam(PAGE, "imported", String(n)));
}

/** Puts library questions on an interview's list, after what is on it. Returns how many were added. */
function addToRound(
  db: AppDatabase,
  roundId: string,
  ids: readonly string[],
): number {
  if (!roundId) throw new Error("Pick an interview first.");
  if (!ids.length) throw new Error("Tick at least one question.");
  const roleId = roundRoleId(db, roundId);
  return addAskToInterview(
    db,
    roleId,
    roundId,
    ids,
    askListFor(db, roleId, roundId),
  );
}

/** One question's "Add to Round N" button, or the Add to an interview picker on a question. */
export async function addToRoundAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const back = backTo(form);
  let n = 0;
  try {
    n = addToRound(
      ctx.database.db,
      str(form, "roundId"),
      strings(form, "askId"),
    );
  } catch (err) {
    redirect(withParam(back, "error", friendlyError(err)));
  }
  revalidatePath(PAGE);
  redirect(withParam(back, "toRound", String(n)));
}

/** Removes a question from an interview's list or moves it one place. */
export async function editRoundListAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const back = backTo(form);
  const op = str(form, "op");
  try {
    if (op !== "remove" && op !== "up" && op !== "down")
      throw new Error("Unknown change.");
    const roundId = str(form, "roundId");
    const { db } = ctx.database;
    editAskList(
      db,
      roundRoleId(db, roundId),
      roundId,
      Number(str(form, "index")),
      op,
    );
  } catch (err) {
    redirect(withParam(back, "error", friendlyError(err)));
  }
  revalidatePath(PAGE);
  redirect(withParam(back, "listChanged", op));
}

/** Stars (or unstars) what they said, as an answer worth reusing. */
export async function setUsefulAction(
  askedBackId: string,
  useful: boolean,
  form: FormData,
): Promise<void> {
  const ctx = await requireUnlocked();
  const back = backTo(form);
  try {
    setAskedBackUseful(ctx.database.db, askedBackId, useful);
  } catch (err) {
    redirect(withParam(back, "error", friendlyError(err)));
  }
  revalidatePath(PAGE);
  redirect(withParam(back, "useful", useful ? "1" : "0"));
}

/** Renames a stage on every question tagged with it, then shows the stage under its new name. */
export async function renameStageAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const back = backTo(form);
  const to = str(form, "to").trim().replace(/\s+/g, " ");
  let merged = false;
  try {
    merged = renameAskStage(ctx.database.db, str(form, "from"), to).merged;
  } catch (err) {
    redirect(withParam(back, "error", friendlyError(err)));
  }
  revalidatePath(PAGE);
  const [path, qs = ""] = withParam(
    back,
    "renamed",
    merged ? "merged" : "1",
  ).split("?");
  const params = new URLSearchParams(qs);
  params.set("stage", to);
  redirect(`${path}?${params.toString()}`);
}
