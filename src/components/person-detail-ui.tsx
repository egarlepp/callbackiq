import { PERSON_DETAIL_HINTS, PERSON_DETAIL_LABELS, type PersonDetailKind } from "@/lib/people/detail-kinds";

/** Colors for each kind of detail, used wherever details are shown. */
export const PERSON_DETAIL_TONES: Record<PersonDetailKind, string> = {
  follow_up: "bg-danger-soft text-danger",
  priorities: "bg-process-soft text-process",
  common_ground: "bg-people-soft text-people",
  background: "bg-chip text-text",
  personal: "bg-product-soft text-product",
};

/** A small pill naming the kind of detail, with what it means on hover. */
export function DetailKindPill({ kind }: { kind: PersonDetailKind }) {
  return (
    <span title={PERSON_DETAIL_HINTS[kind]} className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-bold whitespace-nowrap ${PERSON_DETAIL_TONES[kind]}`}>
      {PERSON_DETAIL_LABELS[kind]}
    </span>
  );
}
