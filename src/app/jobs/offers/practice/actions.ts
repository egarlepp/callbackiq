"use server";

import { startBackgroundRun, trackRun } from "@/lib/app/background-runs";
import { redirect } from "@/lib/app/fresh-redirect";
import { negotiationAi } from "@/lib/app/negotiation-ai";
import { claudeClient, friendlyError, requireUnlocked } from "@/lib/app/server";
import type { UnlockedContext } from "@/lib/app/runtime";
import { CALLS, isCallKind, isManner } from "@/lib/jobs/negotiation";
import { practiceCallHref, practiceSetupHref } from "@/lib/links";
import {
  addReply,
  answerAsRecruiter,
  debriefPractice,
  debriefRunKey,
  deletePractice,
  endPractice,
  getPractice,
  keepLine,
  NegotiationError,
  saveOwnChecks,
  startPractice,
  type PracticeInput,
} from "@/lib/services/negotiation";

/*
 * Server actions for negotiation practice. An AI practice starts only with
 * the consent box ticked on that same form, for the service named there.
 */

const str = (form: FormData, key: string): string => {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
};
const withError = (path: string, err: unknown) => `${path}${path.includes("?") ? "&" : "?"}error=${encodeURIComponent(friendlyError(err))}`;

export async function startPracticeAction(roleId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const kind = str(form, "kind");
  const manner = str(form, "manner");
  let id: string;
  try {
    let ai: PracticeInput["ai"] = null;
    if (str(form, "with") === "ai") {
      const sentTo = str(form, "sentTo");
      const now = await negotiationAi();
      if (!now.ready) throw new NegotiationError("AI_NOT_READY");
      if (now.name !== sentTo) throw new NegotiationError("AI_CHANGED");
      ai = { consent: str(form, "consent") === "on", sentTo, terms: str(form, "terms") === "on", asks: str(form, "asks") === "on", rival: str(form, "rival") === "on" };
    }
    id = startPractice(ctx.database.db, roleId, { kind: isCallKind(kind) ? kind : "more", manner: isManner(manner) ? manner : "friendly", ai });
  } catch (err) {
    redirect(withError(practiceSetupHref({ job: roleId, call: kind, manner }), err));
  }
  redirect(practiceCallHref(id));
}

/** Asks the AI for the recruiter's next line. The user's reply is already saved, so a failure costs nothing but another try. */
async function askRecruiter(ctx: UnlockedContext, id: string): Promise<void> {
  const { db } = ctx.database;
  const practice = getPractice(db, id);
  if (!practice?.shared) return;
  const client = await claudeClient({ roleId: practice.roleId });
  if (!client) throw new NegotiationError("AI_NOT_READY");
  const { name } = await negotiationAi();
  await trackRun(
    ctx,
    { feature: "negotiation-reply", key: `negotiation-reply:${id}`, label: "Negotiation practice: the recruiter is thinking", href: practiceCallHref(id) },
    () => answerAsRecruiter(db, client, id, name),
    () => "The recruiter answered.",
  );
}

export async function replyAction(id: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    addReply(ctx.database.db, id, str(form, "transcript"), Number(str(form, "seconds")) || null);
    await askRecruiter(ctx, id);
  } catch (err) {
    redirect(withError(practiceCallHref(id), err));
  }
  redirect(practiceCallHref(id));
}

export async function askAgainAction(id: string): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    await askRecruiter(ctx, id);
  } catch (err) {
    redirect(withError(practiceCallHref(id), err));
  }
  redirect(practiceCallHref(id));
}

async function startDebrief(ctx: UnlockedContext, id: string): Promise<void> {
  const { db } = ctx.database;
  const practice = getPractice(db, id);
  if (!practice?.shared) return;
  const client = await claudeClient({ roleId: practice.roleId });
  if (!client) throw new NegotiationError("AI_NOT_READY");
  const { name } = await negotiationAi();
  startBackgroundRun(ctx, { feature: "negotiation-debrief", key: debriefRunKey(id), label: `Negotiation debrief: ${CALLS[practice.kind].label}`, href: practiceCallHref(id) }, async () => {
    await debriefPractice(db, client, id, name);
    return { message: "Your negotiation debrief is ready." };
  });
}

/** Ends the call and, with the AI, has the debrief written. Also the "write it again" button after a failure. */
export async function endPracticeAction(id: string): Promise<void> {
  const ctx = await requireUnlocked();
  let to = practiceCallHref(id);
  try {
    const before = getPractice(ctx.database.db, id);
    if (endPractice(ctx.database.db, id)) await startDebrief(ctx, id);
    else to = practiceSetupHref({ job: before?.roleId, call: before?.kind, manner: before?.manner });
  } catch (err) {
    to = withError(to, err);
  }
  redirect(to);
}

export async function saveChecksAction(id: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  let to = practiceCallHref(id);
  try {
    saveOwnChecks(ctx.database.db, id, Object.fromEntries(form));
  } catch (err) {
    to = withError(to, err);
  }
  redirect(to);
}

export async function keepLineAction(id: string, keep: boolean, to: string): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    keepLine(ctx.database.db, id, keep);
  } catch (err) {
    redirect(withError(practiceSetupHref(), err));
  }
  redirect(to);
}

export async function deletePracticeAction(id: string): Promise<void> {
  const ctx = await requireUnlocked();
  let to = practiceSetupHref();
  try {
    const practice = getPractice(ctx.database.db, id);
    to = practiceSetupHref({ job: practice?.roleId });
    deletePractice(ctx.database.db, id);
  } catch (err) {
    to = withError(to, err);
  }
  redirect(to);
}
