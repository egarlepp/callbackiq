"use client";

import { Check, Copy, Download } from "lucide-react";
import { useId, useState } from "react";
import { buttonClass, selectClass } from "@/components/ui";

export interface TranscriptVersion {
  /** Shown in the picker, such as "With your changes". */
  label: string;
  /** Added to the file name, such as "edited". */
  suffix: string;
  text: string;
}

/** A file name from the source's title: letters, digits, spaces and dashes only. */
export function exportFileName(title: string, suffix: string): string {
  const base =
    title
      .replace(/[^\p{L}\p{N} -]+/gu, "")
      .trim()
      .replace(/\s+/g, "-")
      .slice(0, 80) || "transcript";
  return `${base}-${suffix}.txt`;
}

/**
 * Copy or download a transcript's text. With more than one version (such as
 * your edited text and the text as imported) a picker chooses which. Runs in
 * the browser only: nothing is sent anywhere.
 */
export function TranscriptExport({
  title,
  versions,
}: {
  title: string;
  versions: readonly TranscriptVersion[];
}) {
  const pickerId = useId();
  const [index, setIndex] = useState(0);
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const version = versions[index] ?? versions[0];
  if (!version) return null;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(version.text);
      setFailed(false);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setFailed(true);
    }
  };
  const download = () => {
    const blob = new Blob([version.text.replace(/\r?\n/g, "\r\n")], {
      type: "text/plain;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = exportFileName(title, version.suffix);
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex flex-wrap items-center justify-end gap-2 text-sm">
      {versions.length > 1 ? (
        <>
          <label htmlFor={pickerId} className="font-semibold text-muted">
            Text
          </label>
          <select
            id={pickerId}
            value={index}
            onChange={(e) => {
              setIndex(Number(e.target.value));
              setCopied(false);
            }}
            title="Which version of the transcript to copy or download"
            className={selectClass}
          >
            {versions.map((v, i) => (
              <option key={v.suffix} value={i}>
                {v.label}
              </option>
            ))}
          </select>
        </>
      ) : null}
      <button
        type="button"
        title={`Copy the transcript text (${version.label.toLowerCase()}) to the clipboard`}
        onClick={copy}
        className={buttonClass("secondary")}
      >
        {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
        {copied ? "Copied" : "Copy text"}
      </button>
      <button
        type="button"
        title={`Download the transcript text (${version.label.toLowerCase()}) as a .txt file`}
        onClick={download}
        className={buttonClass("secondary")}
      >
        <Download aria-hidden />
        Export .txt
      </button>
      {failed ? (
        <span role="alert" className="text-xs font-semibold text-danger">
          The browser blocked copying. Use Export instead.
        </span>
      ) : null}
    </div>
  );
}
