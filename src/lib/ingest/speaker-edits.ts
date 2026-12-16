/*
 * Naming speakers by hand. A transcript's parts each point at a speaker; these
 * edits change who a part points at, or what a speaker is called, and never
 * touch the words. Pure, so the editor on the source page and the tests share it.
 */

export interface SpeakerState {
  speakers: { id: string; name: string }[];
  /** The speaker of each part, in order. */
  assign: string[];
}

const same = (a: string, b: string) =>
  a.trim().toLowerCase() === b.trim().toLowerCase();

function nextId(speakers: readonly { id: string }[]): string {
  const top = speakers.reduce(
    (n, s) => Math.max(n, Number(s.id.slice(1)) || 0),
    0,
  );
  return `s${top + 1}`;
}

/** Drops speakers no part points at. */
function prune(state: SpeakerState): SpeakerState {
  const used = new Set(state.assign);
  return {
    speakers: state.speakers.filter((s) => used.has(s.id)),
    assign: state.assign,
  };
}

/**
 * Gives a speaker a name across every part they said. When another speaker
 * already has that name, the two become one person.
 */
export function nameEverywhere(
  state: SpeakerState,
  speakerId: string,
  name: string,
): SpeakerState {
  const clean = name.trim();
  if (!clean) return state;
  const other = state.speakers.find(
    (s) => s.id !== speakerId && same(s.name, clean),
  );
  if (other)
    return prune({
      speakers: state.speakers,
      assign: state.assign.map((id) => (id === speakerId ? other.id : id)),
    });
  return {
    speakers: state.speakers.map((s) =>
      s.id === speakerId ? { ...s, name: clean } : s,
    ),
    assign: state.assign,
  };
}

/**
 * Puts one part under a named speaker: an existing one with that name, or a
 * new speaker when nobody has it yet.
 */
export function nameOnePart(
  state: SpeakerState,
  index: number,
  name: string,
): SpeakerState {
  const clean = name.trim();
  if (!clean || index < 0 || index >= state.assign.length) return state;
  let speakers = state.speakers;
  let target = speakers.find((s) => same(s.name, clean));
  if (!target) {
    target = { id: nextId(speakers), name: clean };
    speakers = [...speakers, target];
  }
  const id = target.id;
  return prune({
    speakers,
    assign: state.assign.map((a, i) => (i === index ? id : a)),
  });
}

/** How many parts each speaker said. */
export function partCounts(state: SpeakerState): Map<string, number> {
  const counts = new Map<string, number>();
  for (const id of state.assign) counts.set(id, (counts.get(id) ?? 0) + 1);
  return counts;
}
