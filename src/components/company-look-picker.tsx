"use client";

import { Check } from "lucide-react";
import { useId, useState } from "react";
import { COMPANY_ICON_COMPONENTS } from "@/components/company-badge";
import {
  BADGE_INK,
  COMPANY_COLOR_KEYS,
  COMPANY_COLORS,
  COMPANY_ICON_KEYS,
  COMPANY_ICONS,
  companyLook,
  type CompanyColor,
  type CompanyIcon,
} from "@/lib/jobs/company-look";

export interface CompanyLookValue {
  icon: CompanyIcon | null;
  color: CompanyColor | null;
}

/**
 * Picks a company's icon (the space it is in) and color, with a preview.
 *
 * With `names`, the picks are sent with the surrounding form as hidden inputs,
 * plus `${names.touched}=1` once the user changes anything, so a form that
 * leaves the picker alone never overwrites a look chosen earlier. Without
 * `names`, nothing is submitted and `onChange` reports the picks (for the
 * Add job dialog, which must not post the form around it).
 */
export function CompanyLookPicker({
  company,
  initial = { icon: null, color: null },
  names,
  onChange,
}: {
  /** The company's name, for the preview and the automatic color. */
  company?: string;
  initial?: CompanyLookValue;
  names?: { icon: string; color: string; touched: string };
  onChange?: (value: CompanyLookValue) => void;
}) {
  const [value, setValue] = useState<CompanyLookValue>(initial);
  const [touched, setTouched] = useState(false);
  const uid = useId();
  const look = companyLook(company ?? "", value.icon, value.color);
  const set = (next: CompanyLookValue) => {
    setValue(next);
    setTouched(true);
    onChange?.(next);
  };
  const PreviewIcon = COMPANY_ICON_COMPONENTS[look.icon];
  const tile = "grid size-9 place-items-center rounded-lg border-2 transition";

  return (
    <div className="space-y-3">
      {names ? (
        <>
          <input type="hidden" name={names.icon} value={value.icon ?? ""} />
          <input type="hidden" name={names.color} value={value.color ?? ""} />
          <input type="hidden" name={names.touched} value={touched ? "1" : ""} />
        </>
      ) : null}
      <div className="flex items-center gap-3">
        <span className="grid size-11 shrink-0 place-items-center rounded-xl ring-1 ring-black/10" style={{ backgroundColor: look.hex, color: BADGE_INK }} aria-hidden>
          <PreviewIcon className="size-6" strokeWidth={2.25} />
        </span>
        <div className="text-sm">
          <div className="font-bold text-ink">{company?.trim() || "Company"}</div>
          <div className="text-muted">
            {look.space} · {COMPANY_COLORS[look.color].label}
            {value.color === null ? " (automatic)" : ""}
          </div>
        </div>
      </div>

      <div>
        <div id={`${uid}-icon`} className="mb-1.5 text-[13px] font-bold text-ink">
          Icon: the space they are in
        </div>
        <div role="radiogroup" aria-labelledby={`${uid}-icon`} className="flex flex-wrap gap-1.5">
          {COMPANY_ICON_KEYS.map((key) => {
            const Icon = COMPANY_ICON_COMPONENTS[key];
            const on = look.icon === key;
            return (
              <button
                key={key}
                type="button"
                role="radio"
                aria-checked={on}
                aria-label={COMPANY_ICONS[key].label}
                title={COMPANY_ICONS[key].label}
                onClick={() => set({ ...value, icon: key })}
                className={`${tile} ${on ? "border-accent bg-accent/15 text-ink" : "border-line text-muted hover:border-line-2 hover:text-ink"}`}
              >
                <Icon className="size-4.5" aria-hidden />
              </button>
            );
          })}
        </div>
      </div>

      <div>
        <div id={`${uid}-color`} className="mb-1.5 text-[13px] font-bold text-ink">
          Color
        </div>
        <div role="radiogroup" aria-labelledby={`${uid}-color`} className="flex flex-wrap items-center gap-1.5">
          <button title="Use the color picked for this company's space"
            type="button"
            role="radio"
            aria-checked={value.color === null}
            onClick={() => set({ ...value, color: null })}
            className={`h-9 rounded-lg border-2 px-2.5 text-xs font-bold ${value.color === null ? "border-accent bg-accent/15 text-ink" : "border-line text-muted hover:text-ink"}`}
          >
            Automatic
          </button>
          {COMPANY_COLOR_KEYS.map((key) => {
            const on = value.color === key;
            return (
              <button
                key={key}
                type="button"
                role="radio"
                aria-checked={on}
                aria-label={COMPANY_COLORS[key].label}
                title={COMPANY_COLORS[key].label}
                onClick={() => set({ ...value, color: key })}
                className={`grid size-9 place-items-center rounded-lg border-2 ${on ? "border-ink" : "border-transparent"}`}
              >
                <span className="grid size-7 place-items-center rounded-md ring-1 ring-black/10" style={{ backgroundColor: COMPANY_COLORS[key].hex, color: BADGE_INK }}>
                  {on ? <Check className="size-4" strokeWidth={3} aria-hidden /> : null}
                </span>
              </button>
            );
          })}
        </div>
        <p className="mt-1.5 text-xs text-muted">Automatic uses the space&apos;s color, so companies in the same space match. Pick a color to tell them apart.</p>
      </div>
    </div>
  );
}
