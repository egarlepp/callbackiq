"use client";

import { Printer } from "lucide-react";
import { buttonClass } from "@/components/ui";

/** Opens the browser's print dialog; choose "Save as PDF" there for a file. */
export function PrintButton() {
  return (
    <button title="Open the print dialog; pick Save as PDF to keep a file" type="button" className={buttonClass("primary")} onClick={() => window.print()}>
      <Printer />
      Print or save as PDF
    </button>
  );
}
