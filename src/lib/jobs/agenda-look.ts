/*
 * How a round's agenda parts look: an icon picked from the part's name, and a
 * weight from its share of the round's time. The main parts of the round get
 * the darker theme color; short parts stay light.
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

export type AgendaWeight = "main" | "mid" | "light";

/**
 * How much each part weighs in the round, by its minutes against the longest
 * part: main from 60 percent, mid from 30, light below or with no length.
 * With no lengths at all every part is mid, so none claims to be the main one.
 */
export function agendaWeights(parts: readonly { minutes: number | null }[]): AgendaWeight[] {
  const longest = Math.max(0, ...parts.map((p) => p.minutes ?? 0));
  if (longest <= 0) return parts.map(() => "mid");
  return parts.map((p) => {
    const share = (p.minutes ?? 0) / longest;
    return share >= 0.6 ? "main" : share >= 0.3 ? "mid" : "light";
  });
}
