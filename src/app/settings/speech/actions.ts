"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "@/lib/app/fresh-redirect";
import { appConfig, friendlyError, requireUnlocked } from "@/lib/app/server";
import { getPickedSpeechModel, pickSpeechModel } from "@/lib/services/settings";
import { speechSelfTest, type SelfTestResult } from "@/lib/speech/self-test";

export async function pickSpeechModelAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const raw = form.get("model");
  const choice =
    typeof raw === "string" && raw !== "" && raw !== "auto" ? raw : null;
  try {
    await pickSpeechModel(ctx.database.db, appConfig().speech, choice);
  } catch (err) {
    redirect(
      `/settings/speech?error=${encodeURIComponent(friendlyError(err))}`,
    );
  }
  revalidatePath("/practice", "layout");
  redirect("/settings/speech?saved=1");
}

/** Settings > Speech > Test: checks ffmpeg, the model, loading it and transcribing one second of silence. */
export async function testSpeechAction(
  _prev: SelfTestResult | null,
  _form: FormData,
): Promise<SelfTestResult> {
  const ctx = await requireUnlocked();
  return speechSelfTest(
    appConfig().speech,
    getPickedSpeechModel(ctx.database.db),
  );
}
