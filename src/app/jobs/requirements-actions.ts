"use server";

import { startBackgroundRun } from "@/lib/app/background-runs";
import { redirect } from "@/lib/app/fresh-redirect";
import { jobLabel } from "@/lib/app/run-labels";
import { claudeClient, friendlyError, requireUnlocked } from "@/lib/app/server";
import { roundKind } from "@/lib/jobs/round-catalog";
import {
  adaptRound,
  applyAdapt,
  discardAdapt,
  resetKindPlaybook,
  resetRoundPlaybook,
  saveKindPlaybook,
  saveRoundNotes,
  saveRoundPlaybook,
  setPrepDone,
} from "@/lib/services/round-requirements";

/*
 * Server actions for what a round needs from you: the round's own
 * requirements on the job page, and the requirements of each kind of round
 * (Roles, Rounds). Round actions return to the job page at that round.
 */

const str = (form: FormData, key: string): string => {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
};
const numbers = (form: FormData, key: string): number[] =>
  form
    .getAll(key)
    .flatMap((v) =>
      typeof v === "string" && /^\d+$/.test(v) ? [Number(v)] : [],
    );

const at = (
  roleId: string,
  stepId: string,
  param: "ok" | "error",
  note?: string,
) =>
  `/jobs/${encodeURIComponent(roleId)}?step=${encodeURIComponent(stepId)}&req=${encodeURIComponent(stepId)}${note ? `&${param}=${encodeURIComponent(note)}` : ""}#step-${stepId}`;

const playbookFrom = (form: FormData) => ({
  how: str(form, "how"),
  judged: str(form, "judged"),
  bring: str(form, "bring"),
  prep: str(form, "prep"),
  rehearse: str(form, "rehearse"),
  asks: str(form, "asks"),
});

export async function saveRoundRequirementsAction(
  roleId: string,
  stepId: string,
  form: FormData,
): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    saveRoundPlaybook(ctx.database.db, stepId, playbookFrom(form));
  } catch (err) {
    redirect(at(roleId, stepId, "error", friendlyError(err)));
  }
  redirect(
    at(
      roleId,
      stepId,
      "ok",
      "Saved for this round. Other rounds of this kind are unchanged.",
    ),
  );
}

export async function resetRoundRequirementsAction(
  roleId: string,
  stepId: string,
): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    resetRoundPlaybook(ctx.database.db, stepId);
  } catch (err) {
    redirect(at(roleId, stepId, "error", friendlyError(err)));
  }
  redirect(
    at(
      roleId,
      stepId,
      "ok",
      "This round follows its kind again. Your notes and documents are kept.",
    ),
  );
}

export async function saveRoundNotesAction(
  roleId: string,
  stepId: string,
  form: FormData,
): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    saveRoundNotes(ctx.database.db, stepId, str(form, "notes"));
  } catch (err) {
    redirect(at(roleId, stepId, "error", friendlyError(err)));
  }
  redirect(at(roleId, stepId, "ok", "Notes saved."));
}

export async function tickRoundPrepAction(
  roleId: string,
  stepId: string,
  form: FormData,
): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    setPrepDone(
      ctx.database.db,
      stepId,
      str(form, "line"),
      str(form, "done") === "1",
    );
  } catch (err) {
    redirect(at(roleId, stepId, "error", friendlyError(err)));
  }
  redirect(at(roleId, stepId, "ok"));
}

/** Has the AI read the round's documents and notes. It runs in the background; the proposal shows on the round when it is done. */
export async function adaptRoundAction(
  roleId: string,
  stepId: string,
): Promise<void> {
  const ctx = await requireUnlocked();
  const client = await claudeClient({ roleId });
  if (!client)
    redirect(
      at(roleId, stepId, "error", "Add your Claude API key in Settings first."),
    );
  const db = ctx.database.db;
  const href = at(roleId, stepId, "ok");
  startBackgroundRun(
    ctx,
    {
      feature: "round-adapt",
      key: `round-adapt:${stepId}`,
      label: `Round requirements: ${jobLabel(db, roleId)}`,
      href,
    },
    async () => {
      const found = await adaptRound(db, client, stepId);
      const note = found
        ? `The AI suggests ${found} ${found === 1 ? "change" : "changes"} for this round. Tick the ones to keep.`
        : "The AI found nothing to add for this round. See what it left open below.";
      return { message: note, href: at(roleId, stepId, "ok", note) };
    },
  );
  redirect(
    at(
      roleId,
      stepId,
      "ok",
      "Reading this round's documents. The suggestions show here when it is done.",
    ),
  );
}

export async function applyRoundAdaptAction(
  roleId: string,
  stepId: string,
  form: FormData,
): Promise<void> {
  const ctx = await requireUnlocked();
  let changed: number;
  try {
    changed = applyAdapt(ctx.database.db, stepId, {
      add: numbers(form, "add"),
      drop: numbers(form, "drop"),
      how: form.get("how") === "on",
      rehearse: form.get("rehearse") === "on",
    });
  } catch (err) {
    redirect(at(roleId, stepId, "error", friendlyError(err)));
  }
  redirect(
    at(
      roleId,
      stepId,
      "ok",
      changed
        ? `${changed} ${changed === 1 ? "change" : "changes"} added to this round.`
        : "Nothing was ticked, so the round is unchanged.",
    ),
  );
}

export async function discardRoundAdaptAction(
  roleId: string,
  stepId: string,
): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    discardAdapt(ctx.database.db, stepId);
  } catch (err) {
    redirect(at(roleId, stepId, "error", friendlyError(err)));
  }
  redirect(
    at(roleId, stepId, "ok", "Suggestions discarded. The round is unchanged."),
  );
}

const kindsPath = (kindKey: string, param: "ok" | "error", note: string) =>
  `/roles/rounds?open=${encodeURIComponent(kindKey)}&${param}=${encodeURIComponent(note)}#kind-${kindKey}`;

export async function saveKindRequirementsAction(
  kindKey: string,
  form: FormData,
): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    saveKindPlaybook(ctx.database.db, kindKey, playbookFrom(form));
  } catch (err) {
    redirect(kindsPath(kindKey, "error", friendlyError(err)));
  }
  redirect(
    kindsPath(
      kindKey,
      "ok",
      `Saved. Every ${roundKind(kindKey)?.label ?? "round"} round that has no version of its own now uses this.`,
    ),
  );
}

export async function resetKindRequirementsAction(
  kindKey: string,
): Promise<void> {
  const ctx = await requireUnlocked();
  resetKindPlaybook(ctx.database.db, kindKey);
  redirect(
    kindsPath(
      kindKey,
      "ok",
      `${roundKind(kindKey)?.label ?? "This kind"} is back to the built-in requirements.`,
    ),
  );
}
