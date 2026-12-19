/*
 * How a round's agenda parts look: an icon picked from the part's name, and a
 * shade of the theme color from how much the part matters: the importance you
 * gave it, or else its length. The main parts are the darkest.
 */

export const AGENDA_ICONS = [
  "ask",
  "present",
  "objection",
  "questions",
  "intro",
  "live",
  "technical",
  "break",
  "wrap",
  "read",
  "other",
] as const;
export type AgendaIconKey = (typeof AGENDA_ICONS)[number];

/** First match wins, so "Your questions" is asking, not being asked. */
const ICON_RULES: readonly (readonly [AgendaIconKey, RegExp])[] = [
  ["ask", /\b(your|my|candidate'?s?) (own )?questions?\b|\bquestions? (for|to) (them|the (panel|team|interviewers?))\b|\bask them\b/],
  ["break", /\b(break|pause|lunch|coffee)\b/],
  ["intro", /\b(intro|introductions?|welcome|warm[- ]?up|opening|small talk|getting to know)\b/],
  ["wrap", /\b(wrap|wrap[- ]?up|close|closing|next steps?|debrief|feedback|summary)\b/],
  ["objection", /\b(objections?|push ?back|pricing|price|negotiat\w*|challenge|pressure|conflict)\b/],
  ["present", /\b(present\w*|pitch|deck|slides?|vision|read ?out|walk ?through)\b/],
  ["live", /\b(demo|live|scenario|role[- ]?play|exercise|whiteboard|simulation|mock|hands[- ]on)\b/],
  ["technical", /\b(technical|deep[- ]dive|architecture|design|coding|code|system)\b/],
  ["questions", /\b(questions?|q ?& ?a|q and a|panel|interview|discussion|conversation)\b/],
  ["read", /\b(read\w*|brief|case|prep\w*|review|homework|take[- ]home)\b/],
];

/** The icon for an agenda part, from its name first and its note second. */
export function agendaIcon(name: string, note = ""): AgendaIconKey {
  for (const text of [name, note]) {
    const t = text.toLowerCase();
    if (!t.trim()) continue;
    for (const [icon, rule] of ICON_RULES) if (rule.test(t)) return icon;
  }
  return "other";
}

/** The number of shades the theme color is graded into: 0 is the darkest. */
export const AGENDA_SHADES = 6;

/**
 * The shade of each part, 0 (darkest, the main part) to 5 (lightest). Parts
 * you numbered come first, one shade per number, 1 the darkest. The rest
 * follow, lighter than every numbered part, graded by their length against
 * the longest of them; a part with no number and no length is the lightest.
 * With no numbers at all the longest part is the darkest.
 */
export function agendaShades(parts: readonly { minutes: number | null; rank?: number }[]): number[] {
  const last = AGENDA_SHADES - 1;
  const ranks = [...new Set(parts.flatMap((p) => (p.rank ? [p.rank] : [])))].sort((a, b) => a - b);
  const base = Math.min(ranks.length, last);
  const longest = Math.max(0, ...parts.filter((p) => !p.rank).map((p) => p.minutes ?? 0));
  return parts.map((p) => {
    if (p.rank) {
      const i = ranks.indexOf(p.rank);
      return ranks.length <= AGENDA_SHADES ? i : Math.round((i / (ranks.length - 1)) * last);
    }
    if (!longest) return ranks.length ? last : 3;
    if (!p.minutes) return last;
    return base + Math.round((1 - p.minutes / longest) * (last - base));
  });
}
