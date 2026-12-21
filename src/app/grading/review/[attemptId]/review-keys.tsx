"use client";

import { useEffect } from "react";

/**
 * Keyboard shortcuts for reviewing a score: A agrees with every dimension and
 * moves on, S saves the form as it is. Typing in a note is left alone.
 */
export function ReviewKeys({ agreeId, saveId }: { agreeId: string; saveId: string }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "TEXTAREA" || target.tagName === "INPUT" && (target as HTMLInputElement).type === "text")) return;
      const key = e.key.toLowerCase();
      const id = key === "a" ? agreeId : key === "s" ? saveId : null;
      if (!id) return;
      const button = document.getElementById(id);
      if (button instanceof HTMLButtonElement && !button.disabled) {
        e.preventDefault();
        button.click();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [agreeId, saveId]);
  return null;
}
