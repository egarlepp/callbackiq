import type { OfferTerm } from "../db/schema";

/*
 * Practicing a pay conversation: the calls to pick from, the ready-made
 * recruiter lines, what a good call does, and the numbers someone said out
 * loud. Pure: no database, no AI.
 */

export const CALL_KINDS = ["more", "pushback", "time", "decline"] as const;
export type CallKind = (typeof CALL_KINDS)[number];
export const CALLS: Record<CallKind, { label: string; hint: string }> = {
  more: { label: "Ask for more", hint: "They made the offer. You ask for what you want changed." },
  pushback: { label: "They say no", hint: "The first answer is “that's our best”. Hold or trade." },
  time: { label: "Ask for more time", hint: "Move the deadline without sounding unsure." },
  decline: { label: "Turn it down well", hint: "Say no and keep the door open." },
};

export const MANNERS = ["friendly", "firm", "hurried"] as const;
export type Manner = (typeof MANNERS)[number];
export const MANNER_LABELS: Record<Manner, string> = { friendly: "Friendly", firm: "Firm", hurried: "In a hurry" };

export const isCallKind = (v: unknown): v is CallKind => (CALL_KINDS as readonly unknown[]).includes(v);
export const isManner = (v: unknown): v is Manner => (MANNERS as readonly unknown[]).includes(v);

/** How many times the user replies before the recruiter wraps up. */
export const MAX_REPLIES = 5;
/** Spoken answers in a negotiation land best short; the clock turns amber, then red. */
export const REPLY_SECONDS = { warn: 30, limit: 45 } as const;

export interface PracticeTurn {
  who: "recruiter" | "you";
  text: string;
  /** How long the answer took to say, when it was recorded. */
  seconds: number | null;
}

/** What the user let the AI have for one practice, as it was when they agreed. Null: not shared. */
export interface SharedTerms {
  terms: { label: string; value: string }[] | null;
  asks: { label: string; value: string; reason: string | null }[] | null;
  /** That another offer exists. Never whose, or for how much. */
  rival: boolean;
}

// ── Ready-made recruiter lines ──────────────────────────────────────────────

const OPENINGS: Record<CallKind, Record<Manner, string>> = {
  more: {
    friendly: "Hi, so glad we got here. Did you have a chance to look over the offer?",
    firm: "Hi. You've had the offer for a little while now. Where do you stand?",
    hurried: "Hey, I've only got a few minutes before my next call. Are we good on the offer?",
  },
  pushback: {
    friendly: "Hi again. I took what you asked for back to the team, and I'm sorry, but this really is the best we can do.",
    firm: "I checked on what you asked for. The answer is no. This is our best offer.",
    hurried: "Quick one from me: I asked, and they said no. The offer stands as it is. Can I tell them you're in?",
  },
  time: {
    friendly: "Hi, I'm just checking in. We're all hoping for good news. Have you decided?",
    firm: "Hi. The date we gave you is coming up. I need to know if you're accepting.",
    hurried: "Hey, I'm putting my list together for this afternoon. Can I mark you down as a yes?",
  },
  decline: {
    friendly: "Hi, it's great to hear from you. The team is so excited. Do you have an answer for us?",
    firm: "Hi. I hope this is a yes. What have you decided?",
    hurried: "Hey, good timing, I'm about to send the paperwork over. We're all set, right?",
  },
};

/** What comes after each reply, and last the line that ends the call. */
const LINES: Record<CallKind, readonly [string, string, string, string, string]> = {
  more: [
    "I hear you. It's already a strong offer for this level, though, and I don't have much room. What are you basing that on?",
    "That makes sense. If I could only move on one thing, which one matters most to you?",
    "I might get part of the way there, but not all of it. Would that be enough?",
    "Let's say I take this to the team today. If they agree, are you ready to accept?",
    "Okay. Let me see what I can do, and I'll come back to you tomorrow. Thanks for being straight with me.",
  ],
  pushback: [
    "I understand, but the budget for this role is set. Is that a deal-breaker for you?",
    "Everyone at this level gets the same terms. What would make you comfortable saying yes to it as it stands?",
    "There might be a little room outside of base. What did you have in mind?",
    "I can ask, but I can't promise anything. What exactly should I tell them you need?",
    "All right. I'll take that back and let you know. I do hope we can make it work.",
  ],
  time: [
    "I thought we were further along than that. Is something holding you back?",
    "The team was counting on an answer by the date we gave you. How much longer are you thinking?",
    "That's longer than I can usually give. Are you waiting on another company?",
    "If I can get you the extra time, will we have a final answer on that day?",
    "Okay. I'll check with the hiring manager and confirm the new date by email.",
  ],
  decline: [
    "Oh. I'm really sorry to hear that. Can I ask what made the difference?",
    "Is it the money? If it is, tell me what it would take, because I might be able to find something.",
    "The hiring manager will be disappointed. Would you talk to them before you make it final?",
    "I understand. Is there anything we could have done differently?",
    "Thank you for telling me yourself. I hope we get to work together one day.",
  ],
};

export const openingLine = (kind: CallKind, manner: Manner): string => OPENINGS[kind][manner];
/** The recruiter's line after the user's reply number `replies` (1 for the first). */
export const scriptedLine = (kind: CallKind, replies: number): string => LINES[kind][Math.min(Math.max(replies, 1), MAX_REPLIES) - 1] ?? LINES[kind][4];

/** Shown beside the call, for the moment they don't give way. */
export const HOLD_TIPS: Record<CallKind, readonly string[]> = {
  more: ["Stay quiet for a few seconds first.", "Ask what would make your number possible.", "Trade: a lower base for a bigger sign-on.", "Ask for a pay review at six months, in writing."],
  pushback: ["Stay quiet for a few seconds first.", "Say again that you want the job, then repeat your number once.", "Ask which parts of the offer can still move.", "Trade: give something only when you get something."],
  time: ["Say you want to give them a firm answer, not a rushed one.", "Name the date you need, not “a few more days”.", "You don't have to say who else you are talking to.", "Offer a check-in halfway."],
  decline: ["Say no in the first minute, kindly and clearly.", "One reason is enough. You don't owe them a list.", "If they reopen the offer, only listen if you would take it.", "Thank the people who spent time on you, by name."],
};

// ── What a good call does ───────────────────────────────────────────────────

export const CHECK_RESULTS = ["yes", "partly", "no"] as const;
export type CheckResult = (typeof CHECK_RESULTS)[number];
export interface CheckOutcome {
  key: string;
  result: CheckResult;
  /** What it was judged on: the user's own words, or a sentence about them. */
  note: string | null;
}
export interface CallCheck {
  key: string;
  label: string;
  hint: string;
}

const ASK_CHECKS: readonly CallCheck[] = [
  { key: "want-job", label: "Said you want the job first", hint: "Before any number, so the ask sounds like a way to say yes." },
  { key: "one-number", label: "Named one clear number", hint: "One figure, not a range." },
  { key: "reason", label: "Gave a reason tied to the job", hint: "What you bring to this role, not what you need." },
  { key: "held", label: "Held after a no", hint: "Asked a question or stayed on your number instead of dropping straight away." },
  { key: "traded", label: "Traded instead of dropping", hint: "Gave something up only for something back." },
  { key: "in-writing", label: "Asked for it in writing", hint: "Ended with who does what next, and by when." },
];

const CHECKS: Record<CallKind, readonly CallCheck[]> = {
  more: ASK_CHECKS,
  pushback: ASK_CHECKS,
  time: [
    { key: "interest", label: "Said you are interested first", hint: "So asking for time doesn't sound like a no." },
    { key: "one-date", label: "Named one clear date", hint: "A day, not “a little longer”." },
    { key: "reason", label: "Gave a short, honest reason", hint: "One sentence is enough." },
    { key: "no-details", label: "Kept other companies out of it", hint: "No names and no figures." },
    { key: "held", label: "Held the date when they pushed", hint: "Said it again calmly instead of giving in." },
    { key: "in-writing", label: "Got the new date confirmed", hint: "Asked for an email with it." },
  ],
  decline: [
    { key: "thanked", label: "Thanked them first", hint: "For the offer and for people's time." },
    { key: "clear-no", label: "Said no clearly and early", hint: "In the first minute, with no maybe." },
    { key: "one-reason", label: "Gave one short reason", hint: "Without criticizing anyone." },
    { key: "stayed", label: "Stayed with your decision", hint: "Didn't reopen pay when they offered to." },
    { key: "door-open", label: "Kept the door open", hint: "Said you would like to stay in touch." },
    { key: "follow-up", label: "Offered to confirm it by email", hint: "So nobody has to guess." },
  ],
};
export const checksFor = (kind: CallKind): readonly CallCheck[] => CHECKS[kind];

// ── Numbers said out loud ───────────────────────────────────────────────────

const SMALL = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const SCALES: Record<string, number> = { k: 1_000, thousand: 1_000, grand: 1_000, m: 1_000_000, million: 1_000_000 };
/**
 * Words that can follow a bare "240" when it is pay: "240 could work" is, "240 customers" is not.
 * Missing one hides a figure below the user's lowest, so when in doubt a word belongs here.
 */
const AFTER_PAY = new Set(
  (
    "base salary on for from and or as at but if to with without in is isn was wasn are be would wouldn could " +
    "couldn can might may should will won has have had does do did not works work worked gets get seems feels sounds makes puts " +
    "keeps instead then than please possible total because since so that this which what when where how a an i you we it he " +
    "she they me us them my your our their today now here there right okay ok yes no maybe just even still only also " +
    "too though before after until up down flat minimum max maximum tops plus per all annually yearly gross like rather more less dollars euros " +
    "pounds"
  ).split(" "),
);

function wordValue(word: string): number | null {
  const small = SMALL.indexOf(word);
  if (small >= 0) return small;
  const tens = TENS.indexOf(word);
  return tens >= 0 ? (tens + 2) * 10 : null;
}

/** Adds the next number word to what was said so far ("two" + "forty" is 240), or null when it starts another number. */
function joinWord(sofar: number | null, n: number): number | null {
  if (sofar === null) return n;
  if (sofar === 0) return null;
  if (sofar % 100 === 0) return sofar + n;
  if (n > 0 && n < 10 && sofar % 100 >= 20 && sofar % 10 === 0) return sofar + n;
  if (sofar < 10 && n >= 10) return sofar * 100 + n;
  return null;
}

/** Every amount in the text, in order. `bare` when no unit or currency came with it. */
function amountsIn(text: string): { value: number; bare: boolean }[] {
  const tokens = text.toLowerCase().replace(/(\d),(?=\d{3})/g, "$1").match(/\d+(?:\.\d+)?|[a-z]+|[^\s]/g) ?? [];
  const found: { value: number; bare: boolean }[] = [];
  for (let i = 0; i < tokens.length; ) {
    const start = i;
    let part: number | null = null;
    let scaled = false;
    for (; i < tokens.length; i += 1) {
      const t = tokens[i] ?? "";
      const nextIsNumber = wordValue(tokens[i + 1] ?? "") !== null;
      if (/^\d/.test(t)) {
        if (part !== null) break;
        part = Number(t);
      } else if (wordValue(t) !== null) {
        const joined = joinWord(part, wordValue(t) ?? 0);
        if (joined === null) break;
        part = joined;
      } else if (t === "hundred" && part !== null && part < 100) {
        part *= 100;
      } else if (Object.hasOwn(SCALES, t) && part !== null) {
        part *= SCALES[t] ?? 1;
        scaled = true;
        i += 1;
        break;
      } else if (!(nextIsNumber && ((t === "-" && part !== null) || (t === "and" && part !== null && part >= 100 && part % 100 === 0)))) {
        break;
      }
    }
    if (i === start) {
      i += 1;
      continue;
    }
    const value = part ?? 0;
    const money = /[$€£]/.test(tokens[start - 1] ?? "");
    const next = tokens[i] ?? ".";
    if (scaled || money || value >= 10_000) found.push({ value, bare: !scaled });
    else if (!/^[a-z%]/.test(next) || AFTER_PAY.has(next)) found.push({ value, bare: true });
  }
  return found;
}

/**
 * The base pay figures the user said, in order. A figure counts when it is near
 * the base on offer, so a sign-on or a team size does not; the figure on offer
 * itself is left out, since saying it back is not asking for it. "240" is read as 240,000.
 */
export function spokenBases(text: string, offered: number): number[] {
  return amountsIn(text)
    .map(({ value, bare }) => (bare && value < 1_000 && offered >= 10_000 ? value * 1_000 : value))
    .filter((n) => n >= offered * 0.6 && n <= offered * 1.6 && Math.round(n) !== Math.round(offered));
}

export interface CallNumbers {
  first: number | null;
  lowest: number | null;
  /** The longest recorded answer, in seconds. */
  longest: number | null;
}

export function callNumbers(turns: readonly PracticeTurn[], offered: number | null): CallNumbers {
  const mine = turns.filter((t) => t.who === "you");
  const said = offered ? mine.flatMap((t) => spokenBases(t.text, offered)) : [];
  const times = mine.flatMap((t) => (t.seconds ? [t.seconds] : []));
  return { first: said[0] ?? null, lowest: said.length ? Math.min(...said) : null, longest: times.length ? Math.max(...times) : null };
}

/** The terms an offer can share with the AI, in the order they are listed. */
export const SHARED_TERMS = ["base", "bonus", "signOn", "equity", "daysOff", "startDate", "answerBy", "location"] as const satisfies readonly OfferTerm[];
