import type { CitedSentence } from "@/lib/db/schema";

export const PART_LABELS: Record<string, string> = { headline: "Headline", how: "How", proof: "Proof", handoff: "Hand-off" };

/**
 * An answer as sentences with numbered citations of verified facts. Gaps, and
 * citations of facts that were deleted or unverified since, are outlined.
 */
export function CitedAnswer({
  sentences,
  facts,
  showParts,
}: {
  sentences: readonly CitedSentence[];
  facts: ReadonlyMap<string, { text: string; verified: boolean }>;
  showParts: boolean;
}) {
  const order = [...new Set(sentences.flatMap((s) => s.factIds))];
  const num = (id: string) => order.indexOf(id) + 1;
  return (
    <>
      <ol className="space-y-2 text-sm leading-relaxed">
        {sentences.map((s, i) => {
          const missing = s.factIds.filter((id) => !facts.get(id)?.verified);
          const gap = s.gap ?? (missing.length ? "A fact this cites was deleted or unverified since." : null);
          return (
            <li key={i} className={gap ? "rounded-md border border-dashed border-product px-2 py-1" : ""}>
              {showParts && s.part ? <span className="mr-2 text-xs uppercase tracking-wide text-muted">{PART_LABELS[s.part]}</span> : null}
              <span className={s.framing ? "text-muted" : ""}>{s.text}</span>
              {s.factIds.map((id) => (
                <sup key={id} className="ml-0.5 text-xs text-accent-text" title={facts.get(id)?.text ?? "Fact no longer exists"}>
                  [{num(id)}]
                </sup>
              ))}
              {gap ? <span className="ml-2 text-xs text-product">Gap: {gap}</span> : null}
            </li>
          );
        })}
      </ol>
      {order.length ? (
        <ol className="mt-4 space-y-1 border-t border-line pt-3 text-xs text-muted">
          {order.map((id) => (
            <li key={id}>
              [{num(id)}] {facts.get(id)?.text ?? "This fact was deleted."}
              {facts.get(id) && !facts.get(id)?.verified ? " (no longer verified)" : ""}
            </li>
          ))}
        </ol>
      ) : null}
    </>
  );
}

export const LIBRARY_STATUS_LABELS = { draft: "Draft", verified: "Verified" } as const;

export function LibraryStatusChip({ status, stale }: { status: "draft" | "verified"; stale: boolean }) {
  if (stale) {
    return (
      <span className="inline-block rounded-full bg-product-soft px-2.5 py-0.5 text-xs font-bold text-product" title="A fact this answer cites was edited, unverified or deleted.">
        Needs re-check
      </span>
    );
  }
  return status === "verified" ? (
    <span className="inline-block rounded-full bg-people-soft px-2.5 py-0.5 text-xs font-bold text-people">Verified</span>
  ) : (
    <span className="inline-block rounded-full bg-chip px-2.5 py-0.5 text-xs font-bold text-text">Draft</span>
  );
}
