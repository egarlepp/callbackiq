"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { baseUrlProblem, compatListModels } from "@/lib/ai/openai-compatible";
import { AI_FEATURE_IDS, isAiFeature } from "@/lib/ai/features";
import { canSearchWeb } from "@/lib/ai/web-search";
import { parseTargetRef, presetById, WEB_SEARCH_FEATURES, type AiRouting } from "@/lib/ai/providers";
import { claudeStatus, friendlyError, requireUnlocked } from "@/lib/app/server";
import { getAiRouting, setAiRouting } from "@/lib/services/settings";
import { CLAUDE_MODELS, type AiConnection } from "@/lib/settings/claude-settings";
import type { UnlockedContext } from "@/lib/app/runtime";
import { AiError } from "@/lib/ai/client";
import { CompatError } from "@/lib/ai/openai-compatible";

export interface AiFormState {
  error?: string;
  ok?: string;
}

const MAX_AVAILABLE = 2000;

function connectionError(name: string, err: unknown): string {
  if (err instanceof CompatError) return friendlyError(new AiError(err.code, err.message, { provider: name }));
  return friendlyError(err);
}

const addSchema = z.object({
  preset: z.string().trim().min(1).max(30),
  name: z.string().trim().min(1, "Give the connection a name.").max(60, "Use a shorter name."),
  baseUrl: z.string().trim().min(1, "Enter the address.").max(300, "That address is too long."),
  apiKey: z.string().trim().max(500, "That key is too long."),
  local: z.boolean(),
});

/**
 * Adds a connection after checking it answers: the /models list is fetched
 * with the key (free on every service the app knows), and a connection that
 * does not answer is not saved.
 */
export async function addConnectionAction(_prev: AiFormState, form: FormData): Promise<AiFormState> {
  const ctx = await requireUnlocked();
  const parsed = addSchema.safeParse({
    preset: form.get("preset") ?? "custom",
    name: form.get("name") ?? "",
    baseUrl: form.get("baseUrl") ?? "",
    apiKey: form.get("apiKey") ?? "",
    local: form.get("local") === "on",
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Some fields are not valid." };
  const { name, apiKey } = parsed.data;
  const preset = presetById(parsed.data.preset) ?? { id: "custom", label: "This service", needsKey: false };
  const baseUrl = parsed.data.baseUrl.replace(/\/+$/, "");
  const problem = baseUrlProblem(baseUrl, Boolean(apiKey));
  if (problem) return { error: problem };
  if (preset.needsKey && !apiKey) return { error: `${preset.label} needs a key.` };

  const settings = await ctx.settings.read();
  if (settings.connections.some((c) => c.name.toLowerCase() === name.toLowerCase())) {
    return { error: "You already have a connection with that name." };
  }
  let available: string[];
  try {
    available = await compatListModels({ name, baseUrl, apiKey: apiKey || null });
  } catch (err) {
    return { error: `Not saved. ${connectionError(name, err)}` };
  }
  const connection: AiConnection = {
    id: randomUUID(),
    name,
    preset: preset.id,
    baseUrl,
    apiKey: apiKey || null,
    models: available.length <= 3 ? available : [],
    available: available.slice(0, MAX_AVAILABLE),
    local: parsed.data.local,
  };
  await ctx.settings.update({ connections: [...settings.connections, connection] });
  revalidatePath("/settings");
  const count = available.length;
  return {
    ok: `${name} is connected and lists ${count} ${count === 1 ? "model" : "models"}. ${count > 3 ? "Tick the ones to offer below." : ""}`.trim(),
  };
}

async function findConnection(ctx: UnlockedContext, id: string) {
  const settings = await ctx.settings.read();
  return { settings, connection: settings.connections.find((c) => c.id === id) ?? null };
}

/** Fetches the service's model list again, keeping the models already ticked. */
export async function refreshConnectionAction(_prev: AiFormState, form: FormData): Promise<AiFormState> {
  const ctx = await requireUnlocked();
  const { settings, connection } = await findConnection(ctx, String(form.get("id") ?? ""));
  if (!connection) return { error: "That connection is gone. Reload the page." };
  let available: string[];
  try {
    available = await compatListModels(connection);
  } catch (err) {
    return { error: connectionError(connection.name, err) };
  }
  const next = settings.connections.map((c) => (c.id === connection.id ? { ...c, available: available.slice(0, MAX_AVAILABLE) } : c));
  await ctx.settings.update({ connections: next });
  revalidatePath("/settings");
  return { ok: `${connection.name} answers and lists ${available.length} ${available.length === 1 ? "model" : "models"}.` };
}

const modelIdSchema = z.string().trim().min(1).max(200);

/** Saves which of a connection's models the task pickers offer, plus any typed in by hand. */
export async function saveConnectionModelsAction(_prev: AiFormState, form: FormData): Promise<AiFormState> {
  const ctx = await requireUnlocked();
  const { settings, connection } = await findConnection(ctx, String(form.get("id") ?? ""));
  if (!connection) return { error: "That connection is gone. Reload the page." };
  const ticked = form.getAll("model").map(String);
  const typed = String(form.get("typed") ?? "")
    .split(/[\n,]/)
    .map((m) => m.trim())
    .filter(Boolean);
  const models = [...new Set([...ticked, ...typed])];
  for (const m of models) if (!modelIdSchema.safeParse(m).success) return { error: "A model name is too long." };
  if (models.length > 50) return { error: "Offer at most 50 models per connection." };

  const removed = connection.models.filter((m) => !models.includes(m));
  const next = settings.connections.map((c) => (c.id === connection.id ? { ...c, models } : c));
  await ctx.settings.update({ connections: next });
  if (removed.length) dropRoutes(ctx, (ref) => ref.kind === "conn" && ref.connectionId === connection.id && removed.includes(ref.model));
  revalidatePath("/settings");
  return { ok: models.length ? `${connection.name}: ${models.length} ${models.length === 1 ? "model" : "models"} offered.` : `${connection.name}: no models offered yet.` };
}

/** Takes routes away that point at something no longer offered; those tasks fall back to the default. */
function dropRoutes(ctx: UnlockedContext, gone: (ref: NonNullable<ReturnType<typeof parseTargetRef>>) => boolean): void {
  const db = ctx.database.db;
  const routing = getAiRouting(db);
  const keep = (r: string | null | undefined) => {
    if (!r) return false;
    const t = parseTargetRef(r);
    return t !== null && !gone(t);
  };
  const features: Record<string, string> = {};
  for (const [k, v] of Object.entries(routing.features)) if (keep(v)) features[k] = v;
  setAiRouting(db, { default: keep(routing.default) ? routing.default : null, features });
}

export async function removeConnectionAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const id = String(form.get("id") ?? "");
  const settings = await ctx.settings.read();
  await ctx.settings.update({ connections: settings.connections.filter((c) => c.id !== id) });
  dropRoutes(ctx, (ref) => ref.kind === "conn" && ref.connectionId === id);
  revalidatePath("/", "layout");
}

/**
 * Saves the model for each task. Every choice must be a Claude model from the
 * list or a model offered on one of the user's connections; web-search tasks
 * only take models that can search.
 */
export async function saveTaskModelsAction(_prev: AiFormState, form: FormData): Promise<AiFormState> {
  const ctx = await requireUnlocked();
  const settings = await ctx.settings.read();
  const status = await claudeStatus();
  const claudeIds = new Set<string>([...CLAUDE_MODELS.map((m) => m.id), status.model]);
  const valid = (ref: string, needsWeb: boolean): boolean => {
    const t = parseTargetRef(ref);
    if (!t) return false;
    if (t.kind === "claude") return claudeIds.has(t.model);
    return settings.connections.some((c) => c.id === t.connectionId && c.models.includes(t.model) && (!needsWeb || canSearchWeb(c, t.model)));
  };

  const routing: AiRouting = { default: null, features: {} };
  const def = String(form.get("default") ?? "");
  if (def) {
    if (!valid(def, false)) return { error: "That default model is no longer offered. Reload the page." };
    routing.default = def;
  }
  for (const feature of AI_FEATURE_IDS) {
    const ref = String(form.get(`task:${feature}`) ?? "");
    if (!ref || !isAiFeature(feature)) continue;
    if (!valid(ref, WEB_SEARCH_FEATURES.has(feature))) return { error: "One of the picked models is no longer offered. Reload the page." };
    routing.features[feature] = ref;
  }
  setAiRouting(ctx.database.db, routing);
  revalidatePath("/", "layout");
  const own = Object.keys(routing.features).length;
  return { ok: own ? `Saved. ${own} ${own === 1 ? "task has" : "tasks have"} a model of their own.` : "Saved. Every task uses the default model." };
}
