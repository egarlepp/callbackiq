import { revalidatePath } from "next/cache";
import { redirect as nextRedirect } from "next/navigation";

/**
 * The redirect every server action uses. It marks every page stale before
 * redirecting, so the page you land on always shows what the action saved.
 *
 * Why: an action that returns to the page it was called from, such as
 * `/jobs/1?ok=Round%20added.#step-a` after `#step-b`, can differ from the
 * current URL only by its #hash. Next.js treats that as a scroll within the
 * page and keeps the old render, so the new round only showed after a manual
 * refresh. Revalidating sends the fresh page with the action's response.
 * This is a single-user local app, so redrawing every page is cheap.
 */
export function redirect(url: string, type?: Parameters<typeof nextRedirect>[1]): never {
  revalidatePath("/", "layout");
  return nextRedirect(url, type);
}
