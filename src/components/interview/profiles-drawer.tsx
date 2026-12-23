"use client";

import { BookOpen, Layers, Users } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { FOLD_OPEN_EVENT } from "@/components/fold";
import { SideDrawer } from "@/components/side-drawer";
import { PersonAvatar, type PanelPerson } from "./person-avatar";

/** Opens the full profiles; the event's detail is the person to show. */
const PROFILE_EVENT = "callbackiq:profile";
/** Shows one person's likely questions on the page. */
export const LIKELY_PERSON_EVENT = "callbackiq:likely-person";

const linkClass = "inline-flex min-h-8 items-center gap-1.5 text-sm font-bold text-accent-text hover:underline";

export function FullProfileButton({ person }: { person: PanelPerson }) {
  return (
    <button type="button" title={`Open ${person.name}'s full profile`} className={linkClass} onClick={() => window.dispatchEvent(new CustomEvent(PROFILE_EVENT, { detail: person.id }))}>
      <BookOpen className="size-4" aria-hidden />
      Full profile
    </button>
  );
}

/** Shows only what this person may ask, in the likely questions card. */
export function LikelyForButton({ person, count }: { person: PanelPerson; count: number }) {
  return (
    <button
      type="button"
      title={`Show only what ${person.name} may ask`}
      className={linkClass}
      onClick={(e) => {
        e.currentTarget.closest("dialog")?.close();
        const card = document.getElementById("likely");
        card?.dispatchEvent(new Event(FOLD_OPEN_EVENT));
        card?.scrollIntoView({ block: "start" });
        window.dispatchEvent(new CustomEvent(LIKELY_PERSON_EVENT, { detail: person.id }));
      }}
    >
      <Layers className="size-4" aria-hidden />
      {count === 1 ? "See 1 likely question" : `See ${count} likely questions`}
    </button>
  );
}

/** Everyone on the interview in one sliding panel, a tab per person. */
export function ProfilesDrawer({ people, profiles }: { people: PanelPerson[]; profiles: { id: string; body: ReactNode }[] }) {
  const [id, setId] = useState(people[0]?.id ?? "");
  const tabs = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onOpen = (e: Event) => {
      const want = (e as CustomEvent<unknown>).detail;
      if (typeof want === "string") setId(want);
    };
    window.addEventListener(PROFILE_EVENT, onOpen);
    return () => window.removeEventListener(PROFILE_EVENT, onOpen);
  }, []);
  const shown = profiles.find((p) => p.id === id) ?? profiles[0];
  if (!shown) return null;
  const move = (step: number) => {
    const at = people.findIndex((p) => p.id === shown.id);
    const next = people[(at + step + people.length) % people.length];
    if (!next) return;
    setId(next.id);
    tabs.current?.querySelector<HTMLButtonElement>(`[data-person="${CSS.escape(next.id)}"]`)?.focus();
  };
  return (
    <SideDrawer
      label={people.length > 1 ? "Full profiles" : "Full profile"}
      icon={<Users className="size-4" aria-hidden />}
      title="Open the full profiles of everyone you're meeting"
      heading={people.length > 1 ? "Full profiles" : "Full profile"}
      openOn={PROFILE_EVENT}
    >
      {people.length > 1 ? (
        <div
          ref={tabs}
          role="tablist"
          aria-label="People"
          className="-mx-5 -mt-5 mb-5 flex flex-wrap gap-1 border-b border-line px-5 pt-2"
          onKeyDown={(e) => {
            if (e.key === "ArrowRight") move(1);
            if (e.key === "ArrowLeft") move(-1);
          }}
        >
          {people.map((p) => (
            <button
              key={p.id}
              type="button"
              role="tab"
              id={`profile-tab-${p.id}`}
              data-person={p.id}
              aria-selected={p.id === shown.id}
              aria-controls="profile-panel"
              tabIndex={p.id === shown.id ? 0 : -1}
              title={`Show ${p.name}`}
              onClick={() => setId(p.id)}
              className={`-mb-px inline-flex min-h-11 items-center gap-2 border-b-[3px] px-3 text-sm font-bold ${p.id === shown.id ? "border-accent text-ink" : "border-transparent text-muted hover:text-ink"}`}
            >
              <PersonAvatar people={people} id={p.id} />
              {p.name}
            </button>
          ))}
        </div>
      ) : null}
      <div id="profile-panel" role={people.length > 1 ? "tabpanel" : undefined} aria-labelledby={people.length > 1 ? `profile-tab-${shown.id}` : undefined}>
        {shown.body}
      </div>
    </SideDrawer>
  );
}
