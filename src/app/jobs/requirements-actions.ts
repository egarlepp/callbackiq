"use server";

import { revalidatePath } from "next/cache";
import { startBackgroundRun } from "@/lib/app/background-runs";
import { redirect } from "@/lib/app/fresh-redirect";
import { jobLabel } from "@/lib/app/run-labels";
import { claudeClient, friendlyError, requireUnlocked } from "@/lib/app/server";
import { roundKind } from "@/lib/jobs/round-catalog";
import { interviewerStyle } from "@/lib/services/mock-style";
import { startRoundMock } from "@/lib/services/mock-round";
import { startSession } from "@/lib/services/practice";
import {
  adaptRound,
  addRoundLine,
  applyAdapt,
  bankRoundQuestions,
  bringBackLine,
  discardAdapt,
  drillRoundQuestions,
  editRoundLine,
  isEditList,
  parseAgendaText,
  moveAgendaPart,
  moveRoundLine,
  removeRoundLine,
  resetRoundOrder,
  RoundRequirementsError,
  saveAgenda,
  clearKindPins,
  copyKindPins,
  saveDefaultPins,
  saveKindPins,
  saveRoundPins,
  saveRoundTests,
  setAgendaRank,
  setLineDone,
  resetKindPlaybook,
  resetRoundPlaybook,
  saveKindPlaybook,
  saveRoundNotes,
  saveRoundPlaybook,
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

/** Back to the round with its drawer open, at the section the form was in when it names one. */
const at = (
  roleId: string,
  stepId: string,
  param: "ok" | "error",
  note?: string,
  sec?: string,
) =>
  `/jobs/${encodeURIComponent(roleId)}?step=${encodeURIComponent(stepId)}&req=${encodeURIComponent(stepId)}${sec && /^[a-z]+$/.test(sec) ? `&sec=${sec}` : ""}${note ? `&${param}=${encodeURIComponent(note)}` : ""}#step-${stepId}`;

/** Back to the round with the drawer closed: for ticks and buttons on the round itself. */
const onRound = (
  roleId: string,
  stepId: string,
  param: "ok" | "error",
  note?: string,
) =>
  `/jobs/${encodeURIComponent(roleId)}?step=${encodeURIComponent(stepId)}${note ? `&${param}=${encodeURIComponent(note)}` : ""}#step-${stepId}`;

const back =
  (roleId: string, stepId: string, form: FormData) =>
  (param: "ok" | "error", note?: string) =>
    str(form, "from") === "round"
      ? onRound(roleId, stepId, param, note)
      : at(roleId, stepId, param, note, str(form, "sec"));

const editList = (form: FormData) => {
  const list = str(form, "list");
  if (!isEditList(list))
    throw new RoundRequirementsError("That list is not part of a round.");
  return list;
};
const partFrom = (form: FormData) =>
  form.has("part") ? str(form, "part") : undefined;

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

/** Ticks a prep step or a deliverable. */
export async function tickRoundLineAction(
  roleId: string,
  stepId: string,
  form: FormData,
): Promise<void> {
  const ctx = await requireUnlocked();
  const to = back(roleId, stepId, form);
  try {
    setLineDone(
      ctx.database.db,
      stepId,
      str(form, "list") === "bring" ? "bring" : "prep",
      str(form, "line"),
      str(form, "done") === "1",
    );
  } catch (err) {
    redirect(to("error", friendlyError(err)));
  }
  redirect(to("ok"));
}

export async function addRoundLineAction(
  roleId: string,
  stepId: string,
  form: FormData,
): Promise<void> {
  const ctx = await requireUnlocked();
  const to = back(roleId, stepId, form);
  try {
    addRoundLine(
      ctx.database.db,
      stepId,
      editList(form),
      str(form, "text"),
      partFrom(form),
    );
  } catch (err) {
    redirect(to("error", friendlyError(err)));
  }
  redirect(to("ok", "Added to this round."));
}

export async function editRoundLineAction(
  roleId: string,
  stepId: string,
  form: FormData,
): Promise<void> {
  const ctx = await requireUnlocked();
  const to = back(roleId, stepId, form);
  try {
    editRoundLine(
      ctx.database.db,
      stepId,
      editList(form),
      str(form, "old"),
      str(form, "text"),
      partFrom(form),
    );
  } catch (err) {
    redirect(to("error", friendlyError(err)));
  }
  redirect(to("ok", "Saved for this round."));
}

export async function removeRoundLineAction(
  roleId: string,
  stepId: string,
  form: FormData,
): Promise<void> {
  const ctx = await requireUnlocked();
  const to = back(roleId, stepId, form);
  try {
    removeRoundLine(ctx.database.db, stepId, editList(form), str(form, "old"));
  } catch (err) {
    redirect(to("error", friendlyError(err)));
  }
  redirect(to("ok", "Removed from this round."));
}

export async function bringBackLineAction(
  roleId: string,
  stepId: string,
  form: FormData,
): Promise<void> {
  const ctx = await requireUnlocked();
  const to = back(roleId, stepId, form);
  try {
    const list = editList(form);
    if (list === "questions" || list === "unclear")
      throw new RoundRequirementsError("That list has no replaced lines.");
    bringBackLine(ctx.database.db, stepId, list, str(form, "old"));
  } catch (err) {
    redirect(to("error", friendlyError(err)));
  }
  redirect(to("ok", "The typical line is back on this round."));
}

export async function saveAgendaAction(
  roleId: string,
  stepId: string,
  form: FormData,
): Promise<void> {
  const ctx = await requireUnlocked();
  const to = back(roleId, stepId, form);
  try {
    saveAgenda(ctx.database.db, stepId, parseAgendaText(str(form, "agenda")));
    saveRoundTests(ctx.database.db, stepId, str(form, "tests"));
  } catch (err) {
    redirect(to("error", friendlyError(err)));
  }
  redirect(to("ok", "Agenda saved."));
}

/** Sets how much one agenda part matters (1 is the main part), or goes back to judging it by its length. */
export async function setAgendaRankAction(
  roleId: string,
  stepId: string,
  name: string,
  form: FormData,
): Promise<void> {
  const ctx = await requireUnlocked();
  const to = back(roleId, stepId, form);
  const rank = Number.parseInt(str(form, "rank"), 10);
  try {
    setAgendaRank(
      ctx.database.db,
      stepId,
      name,
      Number.isFinite(rank) ? rank : null,
    );
  } catch (err) {
    redirect(to("error", friendlyError(err)));
  }
  redirect(to("ok", "Importance saved."));
}

/** Chooses the sections shown as boxes: on this round, on every round of its kind, or back to the kind's choice. */
export async function saveRoundPinsAction(
  roleId: string,
  stepId: string,
  kindKey: string | null,
  form: FormData,
): Promise<void> {
  const ctx = await requireUnlocked();
  const to = back(roleId, stepId, form);
  const pins = form
    .getAll("pin")
    .flatMap((v) => (typeof v === "string" ? [v] : []));
  const scope = str(form, "scope");
  let note = "This round shows those sections.";
  try {
    if (scope === "kind" && kindKey) {
      saveKindPins(ctx.database.db, kindKey, pins);
      saveRoundPins(ctx.database.db, stepId, null);
      note = `Every ${roundKind(kindKey)?.label ?? ""} round shows those sections, unless a round has its own choice.`;
    } else if (scope === "follow") {
      saveRoundPins(ctx.database.db, stepId, null);
      note = "This round follows its kind's choice again.";
    } else {
      saveRoundPins(ctx.database.db, stepId, pins);
    }
  } catch (err) {
    redirect(to("error", friendlyError(err)));
  }
  redirect(to("ok", note));
}

/** Adds the round's questions to expect to the question bank: one, or all of them. */
export async function bankRoundQuestionsAction(
  roleId: string,
  stepId: string,
  form: FormData,
): Promise<void> {
  const ctx = await requireUnlocked();
  const to = back(roleId, stepId, form);
  let added: number;
  try {
    added = bankRoundQuestions(
      ctx.database.db,
      stepId,
      form.has("only") ? str(form, "only") : undefined,
    );
  } catch (err) {
    redirect(to("error", friendlyError(err)));
  }
  redirect(
    to(
      "ok",
      added
        ? `${added} ${added === 1 ? "question" : "questions"} added to your question bank, marked as expected, not asked.`
        : "Those questions are already in your question bank.",
    ),
  );
}

/** Has the AI read the round's documents and notes. It runs in the background; the proposal shows on the round when it is done. */
/**
 * Starts a practice drill on this round's questions to expect: all of them, or
 * the one named in "only". Questions not yet in the question bank are added
 * first, marked as expected.
 */
export async function drillRoundQuestionsAction(
  roleId: string,
  stepId: string,
  form: FormData,
): Promise<void> {
  const ctx = await requireUnlocked();
  const to = back(roleId, stepId, form);
  let id: string;
  try {
    const ids = drillRoundQuestions(
      ctx.database.db,
      stepId,
      form.has("only") ? str(form, "only") : undefined,
    );
    if (!ids.length)
      throw new RoundRequirementsError(
        "This round has no questions to drill yet.",
      );
    id = startSession(ctx.database.db, {
      methodology: "classic",
      filters: { questionIds: ids },
    });
  } catch (err) {
    redirect(to("error", friendlyError(err)));
  }
  redirect(`/practice/${id}`);
}

/**
 * Starts a full mock of this round: its agenda in order, its questions to
 * expect with follow-ups, then the candidate's questions. Questions not yet in
 * the bank are added first, marked as expected.
 */
export async function mockRoundAction(
  roleId: string,
  stepId: string,
  form: FormData,
): Promise<void> {
  const ctx = await requireUnlocked();
  const to = back(roleId, stepId, form);
  let id: string;
  try {
    id = startRoundMock(ctx.database.db, {
      stepId,
      methodology: str(form, "methodology") === "demo" ? "demo" : "classic",
      ...interviewerStyle(str(form, "style") || "standard"),
    });
  } catch (err) {
    redirect(to("error", friendlyError(err)));
  }
  redirect(`/mock/${id}`);
}

export async function adaptRoundAction(
  roleId: string,
  stepId: string,
): Promise<void> {
  const ctx = await requireUnlocked();
  const client = await claudeClient({ roleId });
  if (!client)
    redirect(
      at(roleId, stepId, "error", "Connect an AI service in Settings first."),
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
      agenda: form.get("agenda") === "on",
      tests: form.get("tests") === "on",
      logistics: form.get("logistics") === "on",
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
        ? `${changed} ${changed === 1 ? "change" : "changes"} applied to this round.`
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

const pinsOf = (form: FormData): string[] =>
  form.getAll("pin").flatMap((v) => (typeof v === "string" && v ? [v] : []));

/**
 * The boxes one kind of round shows, from Roles, Rounds: saved for that kind,
 * copied to every kind built the same way, or dropped so the kind shows the
 * default again. The button pressed says which.
 */
export async function saveKindBoxesAction(
  kindKey: string,
  form: FormData,
): Promise<void> {
  const ctx = await requireUnlocked();
  const label = roundKind(kindKey)?.label ?? "round";
  const scope = str(form, "scope");
  let note: string;
  try {
    if (scope === "default") {
      clearKindPins(ctx.database.db, kindKey);
      note = `${label} rounds show the default boxes again.`;
    } else if (scope === "copy") {
      const n = copyKindPins(ctx.database.db, kindKey, pinsOf(form));
      note = `Copied to ${n} kinds of round. A round with its own choice keeps it.`;
    } else {
      saveKindPins(ctx.database.db, kindKey, pinsOf(form));
      note = `Saved. Every ${label} round shows those boxes, unless a round has its own choice.`;
    }
  } catch (err) {
    redirect(kindsPath(kindKey, "error", friendlyError(err)));
  }
  redirect(kindsPath(kindKey, "ok", note));
}

/** The default boxes for every kind with no choice of its own, and whether a round shows boxes before a document was read. */
export async function saveDefaultBoxesAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    saveDefaultPins(
      ctx.database.db,
      pinsOf(form),
      str(form, "when") !== "adapted",
    );
  } catch (err) {
    redirect(`/roles/rounds?error=${encodeURIComponent(friendlyError(err))}`);
  }
  redirect(
    `/roles/rounds?ok=${encodeURIComponent("Saved. Rounds with no choice of their own, or of their kind, show these boxes.")}#boxes`,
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

/**
 * Moves a line of a round to another place, or into another list of
 * requirements. Called from the drag handles: the page refreshes in place and
 * the drawer stays as it is. Returns what went wrong, or null.
 */
export async function moveRoundLineAction(
  stepId: string,
  list: string,
  text: string,
  toIndex: number,
  toList?: string,
): Promise<string | null> {
  const ctx = await requireUnlocked();
  if (!Number.isInteger(toIndex) || toIndex < 0)
    return "That is not a place in the list.";
  try {
    if (list === "agenda") {
      moveAgendaPart(ctx.database.db, stepId, text, toIndex);
    } else {
      const target = toList ?? list;
      if (!isEditList(list) || !isEditList(target))
        throw new RoundRequirementsError("That list is not part of a round.");
      moveRoundLine(ctx.database.db, stepId, list, text, toIndex, target);
    }
  } catch (err) {
    return friendlyError(err);
  }
  revalidatePath("/", "layout");
  return null;
}

/** Puts a list of a round back in the order it had before its lines were dragged. */
export async function resetRoundOrderAction(
  roleId: string,
  stepId: string,
  form: FormData,
): Promise<void> {
  const ctx = await requireUnlocked();
  const to = back(roleId, stepId, form);
  try {
    resetRoundOrder(ctx.database.db, stepId, editList(form));
  } catch (err) {
    redirect(to("error", friendlyError(err)));
  }
  redirect(to("ok", "Back in the suggested order."));
}
