import { Globe2 } from "lucide-react";
import { Chip } from "@/components/ui";
import { regionLabels } from "@/lib/questions/regions";

/**
 * Regions as chips, the same on every page: a region with a more specific one
 * under it is folded in ("NAM, NAM East" shows as NAM East). Shows `empty`
 * (a dash by default) when there are none.
 */
export function RegionChips({ regions, empty, icon = false }: { regions: readonly string[]; empty?: React.ReactNode; icon?: boolean }) {
  const shown = regionLabels(regions);
  if (!shown.length) return <>{empty ?? <span className="text-muted">–</span>}</>;
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {icon ? <Globe2 className="size-4 text-muted" aria-hidden /> : null}
      {shown.map((r) => (
        <Chip key={r}>{r}</Chip>
      ))}
    </span>
  );
}
