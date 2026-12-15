import { RegionCheckboxes } from "@/components/region-checkboxes";
import { inputClass } from "@/components/ui";
import { DEFAULT_REGIONS } from "@/lib/questions/regions";

/**
 * The region part of a job form (Add a job, Edit details): the shared region
 * list plus a box for any other region. Always sends regionsShown, so
 * unticking everything clears the job's regions.
 */
export function JobRegionFields({ regions = [] }: { regions?: readonly string[] }) {
  const listed = regions.filter((r) => DEFAULT_REGIONS.includes(r));
  const other = regions.filter((r) => !DEFAULT_REGIONS.includes(r));
  return (
    <fieldset className="text-sm">
      <legend className="mb-1.5 font-bold text-ink">
        Region <span className="font-semibold text-muted">· where the job covers; its questions with no region take it</span>
      </legend>
      <input type="hidden" name="regionsShown" value="1" />
      <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
        <RegionCheckboxes name="regions" choices={DEFAULT_REGIONS} defaultValue={listed} />
        <input
          name="regionsOther"
          defaultValue={other.join(", ")}
          maxLength={200}
          aria-label="Other regions, comma separated"
          placeholder="Other regions, comma separated"
          className={`${inputClass} max-w-xs`}
        />
      </div>
    </fieldset>
  );
}
