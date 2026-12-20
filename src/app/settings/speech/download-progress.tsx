"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

interface Progress {
  id: string;
  received: number;
  total: number;
}

const mb = (bytes: number) => `${Math.round(bytes / (1024 * 1024)).toLocaleString()} MB`;

/**
 * The progress bar of one running model download. Polls the server about once
 * a second and refreshes the page when the download is no longer running, so
 * the card shows Downloaded (or the error from the header's runs list).
 */
export function DownloadProgress({ id, total }: { id: string; total: number }) {
  const router = useRouter();
  const [received, setReceived] = useState(0);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const res = await fetch("/api/speech/downloads", { cache: "no-store" });
        if (res.ok) {
          const body = (await res.json()) as { locked: boolean; downloads: Progress[] };
          const mine = body.downloads.find((d) => d.id === id);
          if (!body.locked && !mine) {
            if (!stopped) router.refresh();
            return;
          }
          if (mine) setReceived(mine.received);
        }
      } catch {
        // A missed poll is retried on the next tick.
      }
      if (!stopped) timer = setTimeout(poll, 1000);
    };
    void poll();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [id, router]);

  const percent = total > 0 ? Math.min(100, Math.round((received / total) * 100)) : 0;
  return (
    <div className="min-w-48 flex-1 space-y-1" aria-live="polite">
      <div
        className="h-2 overflow-hidden rounded-full bg-surface-2"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-label="Download progress"
      >
        <div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${percent}%` }} />
      </div>
      <p className="text-xs text-muted">
        {percent}%, {mb(received)} of {mb(total)}
      </p>
    </div>
  );
}
