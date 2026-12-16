"use server";

import { z } from "zod";
import { redirect } from "@/lib/app/fresh-redirect";
import { friendlyError, requireUnlocked } from "@/lib/app/server";
import {
  DELETE_SCOPES,
  deleteSource,
  relinkSource,
} from "@/lib/services/source-delete";

const page = (docId: string) => `/sources/${docId}`;
const DELETED = {
  import:
    "Import deleted. The questions and answers that came from it are still in your bank.",
  everything:
    "Import deleted, with the questions and answers that came only from it.",
} as const;
const str = (form: FormData, key: string): string => {
  const v = form.get(key);
  return typeof v === "string" ? v.trim() : "";
};

/** Ties the import to another job and, optionally, one of its interviews. */
export async function moveSourceAction(
  docId: string,
  form: FormData,
): Promise<void> {
  const ctx = await requireUnlocked();
  const roleId = str(form, "roleId");
  const roundId = str(form, "roundId");
  let error: string | null = roleId ? null : "Pick the job to move it to.";
  if (!error) {
    try {
      relinkSource(ctx.database.db, docId, {
        roleId,
        roundId: roundId && !roundId.startsWith("step:") ? roundId : null,
      });
    } catch (err) {
      error = friendlyError(err);
    }
  }
  redirect(
    error
      ? `${page(docId)}?error=${encodeURIComponent(error)}#manage`
      : `${page(docId)}?moved=1`,
  );
}

/** Takes the import off its job and interview; it stays in Sources. */
export async function unlinkSourceAction(docId: string): Promise<void> {
  const ctx = await requireUnlocked();
  let error: string | null = null;
  try {
    relinkSource(ctx.database.db, docId, null);
  } catch (err) {
    error = friendlyError(err);
  }
  redirect(
    error
      ? `${page(docId)}?error=${encodeURIComponent(error)}#manage`
      : `${page(docId)}?unlinked=1`,
  );
}

/** Deletes the import, alone or with what came only from it, and goes back to where it was linked. */
export async function deleteSourceAction(
  docId: string,
  form: FormData,
): Promise<void> {
  const ctx = await requireUnlocked();
  const scope = z.enum(DELETE_SCOPES).safeParse(str(form, "scope"));
  if (!scope.success) redirect(`${page(docId)}#manage`);
  let back: string;
  try {
    const was = await deleteSource(ctx, docId, scope.data);
    back = `/sources?ok=${encodeURIComponent(DELETED[scope.data])}`;
    if (was.roleId)
      back = `/jobs/${encodeURIComponent(was.roleId)}?ok=${encodeURIComponent(DELETED[scope.data])}${was.roundId ? `#round-${encodeURIComponent(was.roundId)}` : ""}`;
  } catch (err) {
    back = `${page(docId)}?error=${encodeURIComponent(friendlyError(err))}#manage`;
  }
  redirect(back);
}
