import { ArrowLeftRight, Building2, CircleX, Gift, Hand, House, LogOut, PartyPopper, Phone, Send, UserX, Users, type LucideIcon } from "lucide-react";
import type { JobOutcome, JobStage, WorkArrangement } from "@/lib/db/schema";
import { ARRANGEMENT_LABELS, OUTCOME_LABELS, STAGE_LABELS } from "@/lib/jobs/labels";

export type PillTone = "neutral" | "process" | "product" | "people" | "danger";

export interface PillLook {
  label: string;
  icon: LucideIcon;
  tone: PillTone;
}

const TONE: Record<PillTone, string> = {
  neutral: "bg-chip text-text",
  process: "bg-process-soft text-process",
  product: "bg-product-soft text-product",
  people: "bg-people-soft text-people",
  danger: "bg-danger-soft text-danger",
};

/** Icon color alone for each tone, for an icon beside plain text (the Status card's dropdowns). */
export const TONE_ICON: Record<PillTone, string> = {
  neutral: "text-muted",
  process: "text-process",
  product: "text-product",
  people: "text-people",
  danger: "text-danger",
};

const STAGE_LOOK: Record<JobStage, Omit<PillLook, "label">> = {
  applied: { icon: Send, tone: "process" },
  screen: { icon: Phone, tone: "process" },
  onsite: { icon: Users, tone: "product" },
  offer: { icon: Gift, tone: "people" },
  closed: { icon: CircleX, tone: "danger" },
};

const OUTCOME_LOOK: Record<JobOutcome, Omit<PillLook, "label">> = {
  accepted: { icon: PartyPopper, tone: "people" },
  declined: { icon: Hand, tone: "neutral" },
  rejected: { icon: UserX, tone: "danger" },
  withdrawn: { icon: LogOut, tone: "neutral" },
};

const ARRANGEMENT_ICON: Record<WorkArrangement, LucideIcon> = { onsite: Building2, remote: House, hybrid: ArrowLeftRight };

export const stageLook = (stage: JobStage): PillLook => ({ label: STAGE_LABELS[stage], ...STAGE_LOOK[stage] });
export const outcomeLook = (outcome: JobOutcome): PillLook => ({ label: OUTCOME_LABELS[outcome], ...OUTCOME_LOOK[outcome] });
export const arrangementLook = (a: WorkArrangement): PillLook => ({ label: `${ARRANGEMENT_LABELS[a]} work`, icon: ARRANGEMENT_ICON[a], tone: "neutral" });

/** A job's stage, outcome or work arrangement as a colored pill with its icon on the left. */
export function StatusPill({ look }: { look: PillLook }) {
  const Icon = look.icon;
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold ${TONE[look.tone]}`}>
      <Icon className="size-3.5" aria-hidden />
      {look.label}
    </span>
  );
}
