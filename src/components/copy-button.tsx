"use client";

import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { buttonClass } from "./ui";

/** Copies `text`, or the current text of the element with `targetId` (a textarea or input). */
export function CopyButton({
  targetId,
  text: fixedText,
  label = "Copy",
  variant = "secondary",
}: {
  targetId?: string;
  text?: string;
  label?: string;
  variant?: "secondary" | "ghost";
}) {
  const [copied, setCopied] = useState(false);
  return (
    <button title="Copy to the clipboard"
      type="button"
      className={buttonClass(variant)}
      onClick={async () => {
        const el = targetId ? document.getElementById(targetId) : null;
        const text =
          fixedText ??
          (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement ? el.value : (el?.textContent ?? ""));
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        } catch {
          setCopied(false);
        }
      }}
    >
      {copied ? <Check /> : <Copy />}
      {copied ? "Copied" : label}
    </button>
  );
}
