"use server";

import { redirect } from "@/lib/app/fresh-redirect";
import { friendlyError, requireUnlocked } from "@/lib/app/server";
import { setMonthlyUsageLimit } from "@/lib/services/settings";

/** Saves the monthly warning level; an empty box or the Turn off button clears it. */
export async function saveUsageLimitAction(form: FormData): Promise<void> {
  const ctx = await requireUnlocked();
  const raw = String(form.get("limit") ?? "").trim().replace(/[$,\s]/g, "");
  try {
    if (form.get("clear") === "1" || raw === "") setMonthlyUsageLimit(ctx.database.db, null);
    else {
      const usd = Number(raw);
      if (!Number.isFinite(usd)) throw new RangeError("Enter the amount as a number, such as 25");
      setMonthlyUsageLimit(ctx.database.db, usd);
    }
  } catch (err) {
    redirect(`/settings?tab=usage&error=${encodeURIComponent(err instanceof RangeError ? err.message : friendlyError(err))}#limit`);
  }
  redirect("/settings?tab=usage&saved=1#limit");
}
