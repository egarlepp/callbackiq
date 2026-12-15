"use client";

import { PenLine, X } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { buttonClass } from "@/components/ui";

/**
 * The Profile card's button row with "Edit profile" first. Clicking it opens the edit fields right under the
 * row, inside the card. The form stays in the page while closed, so nothing typed is lost; a link to
 * #edit-profile (the Setup card uses one) opens it too.
 */
export function ProfileEditToggle({ startOpen, form, children }: { startOpen: boolean; form: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(startOpen);

  useEffect(() => {
    const fromHash = () => {
      if (window.location.hash === "#edit-profile") setOpen(true);
    };
    fromHash();
    window.addEventListener("hashchange", fromHash);
    return () => window.removeEventListener("hashchange", fromHash);
  }, []);

  return (
    <>
      <div className="flex flex-wrap gap-2 pt-2">
        <button
          type="button"
          aria-expanded={open}
          aria-controls="edit-profile"
          title={open ? "Close the edit fields without saving" : "Edit your name, headline, location, regions, links and About me"}
          onClick={() => setOpen((o) => !o)}
          className={buttonClass(open ? "secondary" : "primary")}
        >
          {open ? <X aria-hidden /> : <PenLine aria-hidden />}
          {open ? "Close editing" : "Edit profile"}
        </button>
        {children}
      </div>
      <div id="edit-profile" hidden={!open} className="mt-4 scroll-mt-4 border-t border-line pt-4">
        {form}
      </div>
    </>
  );
}
