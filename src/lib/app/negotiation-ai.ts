import type { AiFeature } from "../ai/features";
import { aiForTasks } from "./server";

const FEATURES = ["negotiation-reply", "negotiation-debrief"] as const satisfies readonly AiFeature[];

export interface NegotiationAi {
  ready: boolean;
  /** Who a practice's details go to, for the user to agree to. Two names when the call and the debrief go to different services. */
  name: string;
  /** Every part of it runs on this computer. */
  local: boolean;
}

/** Who plays the recruiter and writes the debrief, as picked in Settings now. */
export async function negotiationAi(): Promise<NegotiationAi> {
  const tasks = Object.values(await aiForTasks(FEATURES));
  return { ready: tasks.every((t) => t.ready), name: [...new Set(tasks.map((t) => t.name))].join(" and "), local: tasks.every((t) => t.runs === "local") };
}
