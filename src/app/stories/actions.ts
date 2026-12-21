"use server";

import { startBackgroundRun } from "@/lib/app/background-runs";
import { redirect } from "@/lib/app/fresh-redirect";
import { claudeClient, friendlyError, requireUnlocked } from "@/lib/app/server";
import {
  applyDraftFit,
  createStory,
  deleteStory,
  discardDraft,
  draftableAnswers,
  linkAnswerToStory,
  runStoryDrafts,
  saveDraftAsStory,
  storyFromFact,
  updateStory,
  type StoryEdit,
} from "@/lib/services/stories";

const LIBRARY = "/stories/library";
const DRAFTS = "/stories/library/draft";

const str = (form: FormData, key: string): string => {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
};
const all = (form: FormData, key: string): string[] => form.getAll(key).filter((v): v is string => typeof v === "string" && v.length > 0);
const withParam = (path: string, key: string, value: string) => `${path}${path.includes("?") ? "&" : "?"}${key}=${encodeURIComponent(value)}`;
const storyPage = (id: string) => `${LIBRARY}?id=${encodeURIComponent(id)}`;

function editFrom(form: FormData): StoryEdit {
  const typed = str(form, "otherCompetencies")
    .split(/[,;\n]/)
    .map((c) => c.trim())
    .filter(Boolean);
  return {
    title: str(form, "title"),
    headline: str(form, "headline"),
    situation: str(form, "situation"),
    task: str(form, "task"),
    action: str(form, "action"),
    result: str(form, "result"),
    competencies: [...all(form, "competency"), ...typed],
    factIds: all(form, "fact"),
  };
}

/** Saves a new story, or changes to one, from the Stories page editor. */
export async function saveStoryAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const id = str(form, "id");
  let saved: string;
  try {
    if (id) {
      updateStory(ctx.database.db, id, editFrom(form));
      saved = id;
    } else saved = createStory(ctx.database.db, editFrom(form));
  } catch (err) {
    redirect(withParam(id ? storyPage(id) : `${LIBRARY}?new=1`, "error", friendlyError(err)));
  }
  redirect(withParam(storyPage(saved), "saved", "1"));
}

export async function deleteStoryAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  deleteStory(ctx.database.db, str(form, "id"));
  redirect(withParam(LIBRARY, "deleted", "1"));
}

/** Starts a story from an achievement on the Profile, then opens it to fill in. */
export async function storyFromFactAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  let id: string;
  try {
    id = storyFromFact(ctx.database.db, str(form, "fact"));
  } catch (err) {
    redirect(withParam(LIBRARY, "error", friendlyError(err)));
  }
  redirect(storyPage(id));
}

/** Points a best answer at a story (or at none). The answer's text does not change. */
export async function linkAnswerAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const storyId = str(form, "story");
  const back = storyId ? storyPage(storyId) : LIBRARY;
  try {
    linkAnswerToStory(ctx.database.db, str(form, "entry"), form.get("unlink") === "1" ? null : storyId);
  } catch (err) {
    redirect(withParam(back, "error", friendlyError(err)));
  }
  redirect(back);
}

/** Has Claude propose stories from your longer best answers that tell none yet, as a background run. */
export async function draftStoriesAction(): Promise<void> {
  const ctx = await requireUnlocked();
  const client = await claudeClient();
  if (!client) redirect(withParam(DRAFTS, "error", "Add your Claude API key in Settings first."));
  const n = draftableAnswers(ctx.database.db).sendable.length;
  if (!n) redirect(withParam(DRAFTS, "error", "No best answer without a story is long enough to hold one."));
  const run = startBackgroundRun(
    ctx,
    { feature: "draft-stories", key: "draft-stories", label: "Draft stories from your answers", href: DRAFTS },
    async () => {
      const r = await runStoryDrafts(ctx.database.db, client);
      const parts = [`${r.sent} ${r.sent === 1 ? "answer" : "answers"} read`, `${r.proposed} ${r.proposed === 1 ? "story" : "stories"} proposed`];
      if (r.fits) parts.push(`${r.fits} ${r.fits === 1 ? "answer fits a story" : "answers fit stories"} you have`);
      return { message: `${parts.join(", ")}.`, href: DRAFTS, failed: false };
    },
  );
  redirect(withParam(DRAFTS, run.started ? "started" : "running", "1"));
}

/** Saves a proposed story. With edit=1 it then opens the story to change it. */
export async function saveDraftAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  let id: string;
  try {
    id = saveDraftAsStory(ctx.database.db, str(form, "draft"));
  } catch (err) {
    redirect(withParam(DRAFTS, "error", friendlyError(err)));
  }
  redirect(form.get("edit") === "1" ? storyPage(id) : withParam(DRAFTS, "saved", "1"));
}

export async function applyDraftFitAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  try {
    applyDraftFit(ctx.database.db, str(form, "draft"));
  } catch (err) {
    redirect(withParam(DRAFTS, "error", friendlyError(err)));
  }
  redirect(withParam(DRAFTS, "linked", "1"));
}

export async function discardDraftAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  discardDraft(ctx.database.db, str(form, "draft"));
  redirect(DRAFTS);
}
