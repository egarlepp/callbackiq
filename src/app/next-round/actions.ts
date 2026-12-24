"use server";

import { revalidatePath } from "next/cache";
import { requireUnlocked } from "@/lib/app/server";
import { parseRoundResult, setRoundResult } from "@/lib/services/next-round";

/** Sets how an interview went; anything but a known result goes back to the app's own reading. */
export async function setRoundResultAction(roundId: string, value: string): Promise<void> {
  const { db } = (await requireUnlocked()).database;
  setRoundResult(db, roundId, parseRoundResult(value));
  revalidatePath("/", "layout");
}
