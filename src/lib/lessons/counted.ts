import type { CountMetric, LessonCallResult, LessonFinding } from "../db/schema";
import { type CallAnswer, formatDuration } from "../ingest/call-answers";
import { deliveryFacts, type DeliveryFacts, estimatedMinutes, tallyLabel, type WordLists } from "../text/delivery-facts";

/*
 * Lessons the app can check by counting, with no AI: filler words, the run-up
 * before an answer starts, answer length, hedges, and figures in longer
 * answers. The same counts find possible lessons and score the lesson once it
 * is added. Everything here is a plain function over the user's answers in one
 * labeled call.
 */

/** Below this the per-minute filler rate is too jumpy to judge: about two minutes of speech. */
export const MIN_FILLER_WORDS = 300;
/** Only answers this long are expected to carry a figure: about 40 seconds. */
export const LONGER_ANSWER_WORDS = 100;
/** Findings kept per counted lesson and call, worst first. */
const MAX_FINDINGS = 3;

export interface CountedDef {
  /** In the check form's list, with the direction of the number. */
  label: string;
  /** The possible lesson's headline. */
  title: string;
  /** Its detail, saved with the lesson. */
  text: string;
  target: number;
  min: number;
  max: number;
  /** What the number is, after it. */
  unit: string;
  /** Share of a call's answers that must miss before the call shows the pattern, for per-answer counts. */
  share: number;
  /** A lesson whose words already say this. A guess the user can overrule. */
  alreadySaid: RegExp;
}

export const COUNTED: Record<CountMetric, CountedDef> = {
  fillers: {
    label: "Filler words a minute, at most",
    title: "Pause instead of filling the gap",
    text: "Say nothing where an um, uh or you know would go.",
    target: 3,
    min: 0.5,
    max: 20,
    unit: "fillers a minute",
    share: 0,
    alreadySaid: /\bfillers?\b|\bums?\b|\buhs?\b|\byou know\b/i,
  },
  lead_in: {
    label: "Words before the answer starts, at most",
    title: "Start with the answer, skip the run-up",
    text: "Drop openers such as “So, yeah, that's a good question.”",
    target: 4,
    min: 1,
    max: 60,
    unit: "words before the answer starts",
    share: 0.25,
    alreadySaid: /\brun-?up\b|\blead-?in\b|\b(start|open) with the answer\b|\banswer first\b|\bget to the point\b|\blead with the (answer|headline|outcome)\b/i,
  },
  length: {
    label: "Seconds an answer runs, at most",
    title: "Keep answers under 90 seconds",
    text: "Land the point, then stop and let them ask for more.",
    target: 90,
    min: 15,
    max: 600,
    unit: "seconds an answer",
    share: 0.25,
    alreadySaid: /\b\d+\s*(seconds?|secs?|minutes?|mins?)\b|\b(shorter|concise|brief|rambl\w*)\b/i,
  },
  hedges: {
    label: "Hedges in one answer, at most",
    title: "Say it plainly, without hedging",
    text: "Cut “I think”, “maybe” and “kind of” from what you know to be true.",
    target: 3,
    min: 1,
    max: 30,
    unit: "hedges an answer",
    share: 0.25,
    alreadySaid: /\bhedg\w*\b|\bmaybe\b|\bi think\b/i,
  },
  numbers: {
    label: "Figures in a longer answer, at least",
    title: "Put a number in every longer answer",
    text: "Size, time saved, money or a share: one figure makes the point stick.",
    target: 1,
    min: 1,
    max: 10,
    unit: "figures in a longer answer",
    share: 0.5,
    alreadySaid: /\b(add|include|give|put|use|quote|bring|have)\b.*\b(numbers?|figures?|metrics?)\b|\bquantif\w*\b/i,
  },
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What keeps a counted lesson, in one sentence. */
export function countRule(metric: CountMetric, target: number): string {
  switch (metric) {
    case "fillers":
      return `The call stays at or under ${plural(target, "filler word")} a minute.`;
    case "lead_in":
      return `The answer starts within ${plural(target, "word")} of run-up.`;
    case "length":
      return `The answer runs ${plural(target, "second")} or less.`;
    case "hedges":
      return `The answer has ${plural(target, "hedge")} or fewer.`;
    case "numbers":
      return `An answer of ${LONGER_ANSWER_WORDS} words or more has at least ${plural(target, "figure")}.`;
  }
}

export interface CountedCall {
  answers: readonly CallAnswer[];
  /** One per answer, in the same order. */
  facts: readonly DeliveryFacts[];
  /** Times come from a recording. */
  exact: boolean;
  /** Someone's um or uh is in the transcript, so the tool that wrote it kept them. */
  keepsUms: boolean;
}

const UM = /\b(u+m+|u+h+|erm?|a+h+|h?mm+)\b/i;

/** Whether the tool that made a transcript kept um and uh. Meeting tools drop them, so their filler counts read low. */
export function keepsUms(parts: readonly { text: string }[]): boolean {
  return parts.some((p) => UM.test(p.text));
}

export function countCall(call: { answers: readonly CallAnswer[]; exact: boolean }, parts: readonly { text: string }[], lists: WordLists): CountedCall {
  return { answers: call.answers, exact: call.exact, facts: call.answers.map((a) => deliveryFacts(a.text, lists)), keepsUms: keepsUms(parts) };
}

/** Fillers over the time the answers take at an even speaking pace, so calls compare whatever their timing. Null when there is too little speech. */
export function fillerRate(call: Pick<CountedCall, "facts">): number | null {
  const words = call.facts.reduce((n, f) => n + f.words, 0);
  return words < MIN_FILLER_WORDS ? null : call.facts.reduce((n, f) => n + f.fillers.total, 0) / estimatedMinutes(words);
}

const oneDecimal = (n: number) => String(Math.round(n * 10) / 10);

/** Filler words across a call, most used first. */
export function fillerWords(calls: readonly Pick<CountedCall, "facts">[]): { word: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const c of calls) for (const f of c.facts) for (const w of f.fillers.byWord) counts.set(w.word, (counts.get(w.word) ?? 0) + w.count);
  return [...counts].map(([word, count]) => ({ word, count })).sort((a, b) => b.count - a.count || a.word.localeCompare(b.word));
}

/** "Mostly “you know” (31) and “uh” (24)." */
export function mostlyLine(words: readonly { word: string; count: number }[]): string {
  const top = words.slice(0, 2).map((w) => `“${w.word}” (${w.count})`);
  return top.length ? `Mostly ${top.join(" and ")}.` : "";
}

export const UMS_LEFT_OUT = "This transcript has no um or uh, which usually means the tool left them out, so the real count is higher.";

/** The answer's opening words, enough to recognize it. */
const opening = (text: string, words: number) => {
  const all = text.trim().split(/\s+/);
  return all.slice(0, words).join(" ") + (all.length > words ? "…" : "");
};

type Measured = Pick<LessonCallResult, "kind" | "applicable" | "kept" | "summary" | "missed" | "best"> & { counted: string };

/** One count over one call: what applied, what kept it, and the worst places. */
export function measure(metric: CountMetric, target: number, call: CountedCall): Measured {
  const finding = (i: number, quote: string, note: string): LessonFinding => {
    const a = call.answers[i];
    return { part: a?.part ?? 0, quote, note, at: { ms: a?.startMs ?? 0, exact: call.exact } };
  };
  if (metric === "fillers") {
    const rate = fillerRate(call);
    const none = { kind: "call" as const, applicable: 0, kept: 0, missed: [], best: null };
    if (rate === null) return { ...none, counted: "Too short", summary: "Too little of your own speech in this call to count a rate." };
    const over = rate > target;
    const counted = `${oneDecimal(rate)} a minute`;
    // A low count proves nothing when um and uh were left out; a high one still does.
    if (!over && !call.keepsUms) return { ...none, counted, summary: `${counted} as written. ${UMS_LEFT_OUT} Not counted as kept.` };
    const worst = call.facts
      .map((f, i) => ({ i, f }))
      .filter((x) => x.f.fillers.total > 0)
      .sort((a, b) => b.f.fillers.total - a.f.fillers.total)
      .slice(0, MAX_FINDINGS)
      .sort((a, b) => a.i - b.i);
    return {
      kind: "call",
      applicable: 1,
      kept: over ? 0 : 1,
      counted,
      summary: [`${counted} against a limit of ${target}.`, mostlyLine(fillerWords([call])), call.keepsUms ? "" : UMS_LEFT_OUT].filter(Boolean).join(" "),
      missed: over ? worst.map(({ i, f }) => finding(i, "", `${plural(f.fillers.total, "filler")} in one answer: ${tallyLabel(f.fillers, 3)}.`)) : [],
      best: null,
    };
  }

  const rows = call.answers.flatMap((a, i) => {
    const f = call.facts[i];
    if (!f) return [];
    switch (metric) {
      case "lead_in":
        return [{ i, bad: f.leadInWords > target, size: f.leadInWords, quote: opening(a.text, Math.min(f.leadInWords, 20)), note: `${plural(f.leadInWords, "word")} before the answer starts.` }];
      case "length":
        return [{ i, bad: a.durationMs > target * 1000, size: a.durationMs, quote: opening(a.text, 10), note: `${call.exact ? "Ran" : "Ran about"} ${formatDuration(a.durationMs)}.` }];
      case "hedges":
        return [{ i, bad: f.hedges.total > target, size: f.hedges.total, quote: opening(a.text, 10), note: `${plural(f.hedges.total, "hedge")}: ${tallyLabel(f.hedges, 3)}.` }];
      case "numbers":
        return f.words >= LONGER_ANSWER_WORDS ? [{ i, bad: f.numbers < target, size: f.words, quote: opening(a.text, 10), note: `${f.numbers ? `Only ${plural(f.numbers, "figure")}` : "No figure"} in ${f.words} words.` }] : [];
    }
  });
  const missed = rows.filter((r) => r.bad);
  const missedText: Record<Exclude<CountMetric, "fillers">, string> = {
    lead_in: `took more than ${plural(target, "word")} to get going`,
    length: `ran past ${plural(target, "second")}`,
    hedges: `had more than ${plural(target, "hedge")}`,
    numbers: target === 1 ? "had no figure in them" : `had fewer than ${target} figures`,
  };
  const noun = metric === "numbers" ? "longer answer" : "answer";
  return {
    kind: "answer",
    applicable: rows.length,
    kept: rows.length - missed.length,
    counted: `${missed.length} of ${rows.length}`,
    summary: rows.length ? `${missed.length} of ${plural(rows.length, noun)} ${missedText[metric]}.` : "No answer long enough to count.",
    missed: [...missed]
      .sort((a, b) => b.size - a.size)
      .slice(0, MAX_FINDINGS)
      .sort((a, b) => a.i - b.i)
      .map((r) => finding(r.i, r.quote.replace(/…$/, ""), r.note)),
    best: null,
  };
}

/** The call shows the pattern strongly enough to suggest a lesson: over the limit, or missed by enough of its answers and at least two. */
export function showsPattern(metric: CountMetric, m: Pick<Measured, "applicable" | "kept">): boolean {
  const missed = m.applicable - m.kept;
  if (metric === "fillers") return missed > 0;
  return missed >= 2 && missed / m.applicable >= COUNTED[metric].share;
}
