"use server";

import { startBackgroundRun, trackRun } from "@/lib/app/background-runs";
import { interviewerStyle } from "@/lib/services/mock-style";
import { redirect } from "@/lib/app/fresh-redirect";
import { claudeClient, friendlyError, requireUnlocked, rubrics } from "@/lib/app/server";
import { finishMock, startMock, submitMockAnswer, skipMockTurn, type CutInReport } from "@/lib/services/mock";
import { rerecordAttempt } from "@/lib/services/practice";

const str = (form: FormData, key: string): string => {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
};
const withError = (path: string, err: unknown) => `${path}?error=${encodeURIComponent(friendlyError(err))}`;

export async function startMockAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  let id: string;
  try {
    id = startMock(ctx.database.db, {
      methodology: str(form, "methodology") === "demo" ? "demo" : "classic",
      length: Number(str(form, "length") || 6),
      targetRoleId: str(form, "role") || undefined,
      ...interviewerStyle(str(form, "style")),
    });
  } catch (err) {
    redirect(withError("/mock", err));
  }
  redirect(`/mock/${id}`);
}

export async function submitMockAnswerAction(sessionId: string, attemptId: string, form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    // No key simply means no follow-ups; the interview carries on.
    const client = await claudeClient();
    const transcript = str(form, "transcript");
    const reason = str(form, "cutIn");
    const cutIn: CutInReport | null = reason === "ai" || reason === "time" ? { reason, atSeconds: Number(str(form, "cutInAt")) } : null;
    if (!client || cutIn) await submitMockAnswer(ctx, client, attemptId, transcript, { cutIn });
    else
      await trackRun(
        ctx,
        { feature: "mock-follow-up", key: `mock-follow-up:${attemptId}`, label: "Mock interview: reading your answer", href: `/mock/${sessionId}` },
        () => submitMockAnswer(ctx, client, attemptId, transcript),
        (r) => (r.followUp ? "The interviewer has a follow-up." : "Answer saved."),
      );
  } catch (err) {
    redirect(withError(`/mock/${sessionId}`, err));
  }
  redirect(`/mock/${sessionId}`);
}

export async function skipMockAction(sessionId: string, attemptId: string): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    await skipMockTurn(ctx, attemptId);
  } catch (err) {
    redirect(withError(`/mock/${sessionId}`, err));
  }
  redirect(`/mock/${sessionId}`);
}

export async function rerecordMockAction(sessionId: string, attemptId: string): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    await rerecordAttempt(ctx, attemptId);
  } catch (err) {
    redirect(withError(`/mock/${sessionId}`, err));
  }
  redirect(`/mock/${sessionId}`);
}

export async function finishMockAction(sessionId: string): Promise<void> {
  const ctx = await requireUnlocked();
  const client = await claudeClient();
  const href = `/mock/${sessionId}`;
  if (!client) redirect(`${href}?error=NO_API_KEY`);
  startBackgroundRun(ctx, { feature: "mock-debrief", key: `mock-debrief:${sessionId}`, label: "Mock interview debrief", href }, async () => {
    await finishMock(ctx, client, rubrics(), sessionId);
    return { message: "Your mock interview is scored and the debrief is written." };
  });
  redirect(href);
}
