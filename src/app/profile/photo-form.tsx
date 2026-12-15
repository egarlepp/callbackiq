"use client";

import { Camera, Trash2 } from "lucide-react";
import { useRef } from "react";
import { removePhotoAction, uploadPhotoAction } from "./actions";
import { buttonClass } from "@/components/ui";

const ICON_BUTTON = "min-h-9 size-9 px-0";

/**
 * Two bordered icon buttons under the photo: change (or add) and delete. Picking a photo uploads it straight away;
 * it is encrypted into the vault and never sent to Claude. Hover text says what each one does.
 */
export function PhotoForm({ hasPhoto }: { hasPhoto: boolean }) {
  const form = useRef<HTMLFormElement>(null);
  const changeLabel = hasPhoto ? "Change your photo" : "Add a photo";
  return (
    <div className="flex justify-center gap-2">
      <form ref={form} action={uploadPhotoAction}>
        <label
          title={`${changeLabel} (PNG, JPEG or WebP, up to 20 MB)`}
          className={buttonClass("secondary", `${ICON_BUTTON} cursor-pointer focus-within:ring-2 focus-within:ring-accent`)}
        >
          <Camera aria-hidden />
          <span className="sr-only">{changeLabel}</span>
          <input
            type="file"
            name="photo"
            accept="image/png,image/jpeg,image/webp"
            className="sr-only"
            onChange={(e) => {
              if (e.currentTarget.files?.length) form.current?.requestSubmit();
            }}
          />
        </label>
      </form>
      {hasPhoto ? (
        <form action={removePhotoAction}>
          <button type="submit" aria-label="Delete your photo" title="Delete your photo from the vault" className={buttonClass("danger", ICON_BUTTON)}>
            <Trash2 aria-hidden />
          </button>
        </form>
      ) : null}
    </div>
  );
}
