"use client";

import { type ReactNode, useState } from "react";

export interface PillTab {
  id: string;
  label: string;
  /** Hover text for the tab's button. */
  title: string;
  content: ReactNode;
}

/** A few views of one card, switched by pills. Every view stays in the page, so a form in a hidden one keeps what was typed. */
export function PillTabs({ tabs, initial, label }: { tabs: PillTab[]; initial?: string; label: string }) {
  const [active, setActive] = useState(initial && tabs.some((t) => t.id === initial) ? initial : tabs[0]?.id);
  return (
    <div>
      <div className="mb-4 flex flex-wrap gap-2" role="tablist" aria-label={label}>
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            title={t.title}
            aria-selected={t.id === active}
            onClick={() => setActive(t.id)}
            className={`min-h-9 rounded-full px-3 text-xs font-bold ${t.id === active ? "bg-accent text-on-accent" : "border border-line-2 bg-surface text-ink hover:bg-surface-2"}`}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tabs.map((t) => (
        <div key={t.id} role="tabpanel" hidden={t.id !== active}>
          {t.content}
        </div>
      ))}
    </div>
  );
}
