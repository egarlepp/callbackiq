import { ClipboardCheck, Flame, Target, Workflow } from "lucide-react";
import type { MetricView } from "@/lib/services/home-metrics";

/** Each Home number view's name, heading and icon, shared by the tabs and the folded line on Home. */
export const META: Record<MetricView, { name: string; title: string; icon: typeof Target }> = {
  setup: { name: "Setup", title: "Setup and progress", icon: ClipboardCheck },
  readiness: { name: "Readiness", title: "Ready for what's next", icon: Target },
  pipeline: { name: "Pipeline", title: "Your pipeline", icon: Workflow },
  momentum: { name: "Momentum", title: "Your momentum", icon: Flame },
};
