"use client";

import { useEffect, useRef, useState } from "react";

/** Shows the running total of the weight boxes in the surrounding form. */
export function WeightTotal({ initial }: { initial: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [total, setTotal] = useState(initial);
  useEffect(() => {
    const form = ref.current?.closest("form");
    if (!form) return;
    const sum = () => {
      let n = 0;
      for (const el of form.querySelectorAll<HTMLInputElement>('input[name^="weight_"]')) n += Number(el.value) || 0;
      setTotal(n);
    };
    form.addEventListener("input", sum);
    return () => form.removeEventListener("input", sum);
  }, []);
  return (
    <span ref={ref} className={total === 100 ? "font-bold text-ink" : "font-bold text-danger"} aria-live="polite">
      Weights total {total}%{total === 100 ? "" : " (must be 100%)"}
    </span>
  );
}
