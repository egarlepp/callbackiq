/** One person on the interview, as the client parts of the page need them. */
export interface PanelPerson {
  id: string;
  name: string;
}

const TONES = ["bg-process-soft text-process", "bg-product-soft text-product", "bg-people-soft text-people", "bg-chip text-ink"] as const;

export const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;

const initials = (name: string) =>
  name
    .split(/\s+/)
    .map((w) => w[0] ?? "")
    .slice(0, 2)
    .join("")
    .toUpperCase();

const SIZES = { sm: "size-6 text-[9px]", md: "size-8 text-[11px]", lg: "size-14 text-lg" } as const;

/** A round mark with the person's initials; each person on the interview keeps one color everywhere on the page. */
export function PersonAvatar({ people, id, size = "sm" }: { people: readonly PanelPerson[]; id: string; size?: keyof typeof SIZES }) {
  const i = people.findIndex((p) => p.id === id);
  const person = people[i];
  if (!person) return null;
  return (
    <span aria-hidden title={person.name} className={`grid shrink-0 place-items-center rounded-full font-extrabold ring-2 ring-surface ${SIZES[size]} ${TONES[i % TONES.length]}`}>
      {initials(person.name)}
    </span>
  );
}

/** Who may ask a question: the people it is matched to, or everyone when it is matched to nobody. */
export function AskerAvatars({ people, ids, size = "sm" }: { people: readonly PanelPerson[]; ids: readonly string[]; size?: "sm" | "md" }) {
  const shown = ids.length ? people.filter((p) => ids.includes(p.id)) : people;
  if (!shown.length) return null;
  return (
    <span className="flex shrink-0 -space-x-1">
      {shown.slice(0, 3).map((p) => (
        <PersonAvatar key={p.id} people={people} id={p.id} size={size} />
      ))}
    </span>
  );
}
