"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "@/lib/app/fresh-redirect";
import { z } from "zod";
import { ClaudeClient } from "@/lib/ai/client";
import { claudeClient, friendlyError, requireUnlocked } from "@/lib/app/server";
import { CLAUDE_MODELS } from "@/lib/settings/claude-settings";

export interface SettingsState {
  error?: string;
  ok?: string;
}

const MODEL_IDS = CLAUDE_MODELS.map((m) => m.id) as [string, ...string[]];

const saveSchema = z.object({
  apiKey: z
    .string()
    .trim()
    .max(500, "That key is too long.")
    .refine((k) => k === "" || /^sk-ant-[A-Za-z0-9_-]{10,}$/.test(k), "An Anthropic API key starts with sk-ant-."),
  model: z.enum(MODEL_IDS),
});

/**
 * Saves the model and, when one is typed, a new API key, then checks the
 * connection with them. A key that Claude rejects is not saved.
 */
export async function saveClaudeSettingsAction(_prev: SettingsState, form: FormData): Promise<SettingsState> {
  const ctx = await requireUnlocked();
  const parsed = saveSchema.safeParse({ apiKey: form.get("apiKey") ?? "", model: form.get("model") ?? "" });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Some fields are not valid." };
  const { apiKey, model } = parsed.data;

  if (apiKey) {
    try {
      await new ClaudeClient({ apiKey, model }).checkConnection();
    } catch (err) {
      return { error: `Not saved. ${friendlyError(err)}` };
    }
    await ctx.settings.update({ apiKey, model });
    revalidatePath("/", "layout");
    return { ok: "Key saved in your vault and the connection works." };
  }

  await ctx.settings.update({ model });
  revalidatePath("/", "layout");
  const client = await claudeClient();
  if (!client) return { ok: "Model saved. Add an API key to connect." };
  try {
    await client.checkConnection();
    return { ok: "Model saved and the connection works." };
  } catch (err) {
    return { error: `Model saved, but the connection failed. ${friendlyError(err)}` };
  }
}

export async function testClaudeConnectionAction(_prev: SettingsState): Promise<SettingsState> {
  await requireUnlocked();
  const client = await claudeClient();
  if (!client) return { error: "No API key yet. Paste one above and save it." };
  try {
    const { displayName } = await client.checkConnection();
    return { ok: `Connected to ${displayName}.` };
  } catch (err) {
    return { error: friendlyError(err) };
  }
}

export async function removeClaudeKeyAction(): Promise<void> {
  const ctx = await requireUnlocked();
  await ctx.settings.update({ apiKey: null });
  revalidatePath("/", "layout");
  redirect("/settings?removed=1");
}
