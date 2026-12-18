import { ROUND_KINDS, roundKind, type RoundKind } from "./round-catalog";

/*
 * What each kind of round needs from you: how it runs, what they judge, what
 * you bring, how to prepare and how to rehearse. The 41 kinds sit on six
 * templates, since most rounds are a conversation; the kinds where you
 * produce something (a case study, a deal review, a 30/60/90 plan) have their
 * own lines on top.
 *
 * Three layers decide what a round shows, later ones winning:
 *   1. the built-in requirements here,
 *   2. the user's edit for that kind (round_playbooks, every job),
 *   3. the round's own version (hiring_steps.requirements), written by hand
 *      or adapted from its documents with the user's OK.
 */

export const ROUND_TEMPLATES = ["conversation", "screen", "panel", "live", "prepared", "closing"] as const;
export type RoundTemplate = (typeof ROUND_TEMPLATES)[number];

export const ROUND_TEMPLATE_LABELS: Record<RoundTemplate, string> = {
  conversation: "Conversation",
  screen: "Screen",
  panel: "Panel or group",
  live: "Live exercise",
  prepared: "Prepared work",
  closing: "Closing",
};

export const ROUND_TEMPLATE_BLURBS: Record<RoundTemplate, string> = {
  conversation: "A one-to-one interview: questions and answers, then your questions.",
  screen: "A short first check before the real interviews.",
  panel: "Several people at once, or several conversations in a row.",
  live: "You do the work in front of them: a case, a demo, a role play.",
  prepared: "You make something ahead of time, then hand it in or present it.",
  closing: "After they want you: references, the offer and the terms.",
};

export interface RoundPlaybook {
  /** How the round runs, in a sentence or two. */
  how: string;
  /** What they judge you on. */
  judged: string[];
  /** What you bring or hand in. */
  bring: string[];
  /** How to prepare, in order. */
  prep: string[];
  /** How to rehearse it. */
  rehearse: string;
  /** What this one round asks for, from its documents or what you were told. Empty for a kind. */
  asks: string[];
}

export const MAX_PLAYBOOK_LINES = 12;
export const MAX_PLAYBOOK_LINE_CHARS = 240;
export const MAX_PLAYBOOK_HOW_CHARS = 600;

type Base = Omit<RoundPlaybook, "how" | "asks">;

const TEMPLATES: Record<RoundTemplate, Base> = {
  conversation: {
    judged: ["Clear answers with a real example and a result", "How well you know the role and the company", "The questions you ask them"],
    bring: ["Your stories for the role's core competencies", "Three questions for this interviewer"],
    prep: [
      "Read up on the interviewer: their role, their background and what they care about",
      "Pick the stories that fit what this interviewer tests",
      "Answer the likely questions out loud",
      "Write three questions to ask them",
    ],
    rehearse: "Answer the questions picked for this round out loud, then run a mock interview.",
  },
  screen: {
    judged: ["Whether your background fits the role", "Why this company and why now", "That pay, location and timing can work"],
    bring: ["Your two-minute story", "Your pay range and notice period", "Two questions about the role and the process"],
    prep: ["Reread the job description and the CV you sent", "Rehearse your two-minute story", "Decide what you will say about pay", "Ask what the rest of the process looks like"],
    rehearse: "Say your two-minute story and your reason for wanting this job out loud.",
  },
  panel: {
    judged: ["Answers that land with people in different jobs", "Reading the room and bringing everyone in", "Staying consistent and keeping your energy up"],
    bring: ["A note on each person: their job and what they care about", "A story for each of their angles", "A question for each person"],
    prep: [
      "Find out who is in the room and what each one does",
      "Match a story to each person's angle",
      "Answer the likely questions out loud, naming who each answer is for",
      "Write one question for each person",
    ],
    rehearse: "Answer out loud as if to the whole group, then run a mock interview.",
  },
  live: {
    judged: ["How you structure the work out loud", "The questions you ask before you start", "How you take pushback and adjust"],
    bring: ["A simple structure you can say in one breath", "Paper or a board to think on", "Your assumptions, said out loud"],
    prep: ["Find out the format: how long, who plays what, and what you get ahead of time", "Write the structure you will follow", "Run it out loud against the clock", "List the pushback you expect and your answers"],
    rehearse: "Run the whole exercise out loud against the clock, then answer the pushback you expect.",
  },
  prepared: {
    judged: ["The quality and clarity of the work", "That you answered what they asked", "How you explain your choices and take questions"],
    bring: ["The finished piece, in the format they asked for", "The assumptions you made", "A short opening that says what it is and why"],
    prep: [
      "Read the brief twice and write down exactly what it asks for",
      "Ask about anything the brief leaves open",
      "Draft it, then cut it to what matters",
      "Present it out loud to time",
      "List the questions it will raise and your answers",
    ],
    rehearse: "Present the piece out loud to time, then answer the questions it will raise.",
  },
  closing: {
    judged: ["Not a test of skill: stay consistent, clear and easy to work with"],
    bring: ["Your priorities and the least you would accept", "Your open questions"],
    prep: ["Decide what matters most to you", "Write your open questions", "Ask for anything agreed to be put in writing"],
    rehearse: "Say your key points out loud once. There are no questions to drill.",
  },
};

/** The template each kind sits on; kinds not listed follow their catalog group. */
const KIND_TEMPLATE: Record<string, RoundTemplate> = {
  "product-demo": "live",
  "discovery-role-play": "live",
  "case-study": "live",
  "deal-review": "live",
  "customer-role-play": "live",
  "technical-exercise": "live",
  presentation: "prepared",
  "take-home": "prepared",
  "plan-30-60-90": "prepared",
  "org-plan": "prepared",
  "writing-sample": "prepared",
  "work-trial": "prepared",
};

export function templateOf(kind: RoundKind | null): RoundTemplate {
  if (!kind) return "conversation";
  const own = KIND_TEMPLATE[kind.key];
  if (own) return own;
  if (kind.group === "screens") return "screen";
  if (kind.group === "panels") return "panel";
  if (kind.group === "closing") return "closing";
  return kind.group === "work" ? "live" : "conversation";
}

/** Lines a kind has on top of, or instead of, its template's. */
const KIND_OWN: Record<string, Partial<Base> & { how?: string }> = {
  "async-video": {
    how: "You record answers to set questions with no one on the call, often with one take and a time limit per answer.",
    prep: ["Check the camera, sound and light", "Find out how many takes you get and the time per answer", "Rehearse your two-minute story", "Practice short answers to a timer"],
    rehearse: "Record yourself answering to a timer and watch one answer back.",
  },
  "online-assessment": {
    how: "A timed test of reasoning, skills or work style, taken on your own before the interviews.",
    judged: ["Your score against their bar", "Answering in the time allowed"],
    bring: ["A quiet hour and a charged laptop"],
    prep: ["Ask which test it is and how long it takes", "Try a practice test of the same kind", "Take it rested, in one sitting"],
    rehearse: "Try a practice test of the same kind against the clock.",
  },
  "meet-team": {
    judged: ["How you lead, coach and support people", "Whether they would want to work for you", "That you listen more than you pitch"],
  },
  technical: {
    judged: ["Technical depth in the areas the role needs", "How clearly you explain it", "Saying where your knowledge stops"],
    prep: ["List the technical areas the job description names", "Refresh the two you are weakest in", "Explain an architecture you know out loud, start to finish", "Write three technical questions to ask them"],
  },
  "bar-raiser": {
    judged: ["Depth: they keep asking why until the story runs out", "Ownership and judgment", "Whether you raise the bar for the team"],
  },
  "onsite-loop": {
    how: "Several interviews back to back in one day, in person or on video, each with a different person and focus.",
    prep: ["Get the schedule: who, when and what each one covers", "Match a story to each interviewer so you don't repeat yourself", "Plan the breaks, food and travel", "Write one question for each person"],
  },
  meal: {
    how: "An informal meal with the team. It still counts.",
    judged: ["Rapport and curiosity", "How you treat everyone, staff included"],
    bring: ["Three things you are curious about, about them", "A short answer to why this company"],
    prep: ["Find out who is coming", "Pick three things to ask about them and their work", "Keep the order simple and skip the drink if unsure"],
    rehearse: "Nothing to drill. Reread your notes on the people.",
  },
  "product-demo": {
    how: "You demo their product, or one you know, to people playing the buyer. Often you get a scenario and a few days to prepare.",
    judged: ["Discovery before you show anything", "A story tailored to the buyer, not a feature tour", "Handling questions and objections live", "A clear next step at the end"],
    bring: ["A demo environment that works, and a backup", "A short agenda and the three things you will show", "Questions to open with"],
    prep: [
      "Get the scenario: who the buyer is, their problem and how long you have",
      "Get access to the product or a trial and build the flow",
      "Write the story: problem, three moments, result",
      "Run it end to end to time, with a backup if the demo breaks",
      "List the objections you expect and your answers",
    ],
    rehearse: "Run the demo out loud to time, then answer the objections you expect.",
  },
  "discovery-role-play": {
    how: "Someone plays a customer and you run a discovery call with them, usually 20 to 30 minutes.",
    judged: ["Open questions that find the real problem", "Listening and following up on what they say", "Qualifying: money, timing, who decides", "Summing up and agreeing a next step"],
    bring: ["A question plan: situation, problem, impact, decision", "A way to open the call and a way to close it"],
    prep: ["Get the scenario: the company, the persona and what they know", "Write your question plan", "Practice summing up what you heard in three lines", "Decide the next step you will ask for"],
    rehearse: "Have someone play the customer, or talk it through out loud to time.",
  },
  presentation: {
    how: "You present a topic, a past win or your plan to a panel, then take questions.",
    judged: ["Structure and story", "Executive presence and pace", "How you handle the questions after"],
    bring: ["The slides, sent ahead if they ask", "An opening line and a closing line you know by heart"],
  },
  "case-study": {
    how: "You get a business problem, some time to prepare or think, then walk them through your recommendation and defend it.",
    judged: ["How you frame the problem", "The numbers and facts you use", "A clear recommendation", "How you take pushback"],
    bring: ["A one-page or short-deck answer", "Your assumptions, written down", "Two options you rejected, and why"],
    prep: [
      "Read the case twice and write the question it asks in one sentence",
      "Work the numbers it gives you",
      "Draft your recommendation and two options you rejected",
      "Present it out loud to time",
      "List the pushback you expect and your answers",
    ],
    rehearse: "Present your recommendation out loud to time, then answer the pushback you expect.",
  },
  "take-home": {
    how: "They send an assignment to do on your own time, with a deadline. It is reviewed later, often in a follow-up call.",
  },
  "plan-30-60-90": {
    how: "You write, and often present, what you would do in your first 30, 60 and 90 days.",
    judged: ["That you listen and learn before you change things", "Clear priorities and early results", "That the plan fits their business, not any business"],
    bring: ["The plan on one to three pages", "What you would need from them", "How you would measure each stage"],
    prep: [
      "Collect what you have heard in earlier rounds about their problems",
      "Write the 30 days around listening, the 60 around first changes, the 90 around results",
      "Tie each stage to a number they care about",
      "Present it out loud to time",
      "List what they will challenge and your answers",
    ],
  },
  "org-plan": {
    how: "You lay out how you would structure, hire and measure the team, written or presented.",
    judged: ["Org design that fits their size and stage", "A hiring plan with an order and a reason", "The metrics you would run the team on", "Budget sense"],
    bring: ["An org chart for now and for a year from now", "The hiring order and why", "The handful of metrics you would report"],
  },
  "deal-review": {
    how: "They give you a real or mock deal, or an SE brings one, and you review it as their leader would.",
    judged: ["The questions you ask to qualify the deal", "Spotting the risk and the missing people", "Coaching the person, not taking the deal over", "A clear next step with an owner and a date"],
    bring: ["The qualification method you use, in your own words", "Five questions you ask in every deal review", "A way to end: the risk, the next step, who owns it"],
    prep: [
      "Find out whether they bring the deal or you do, and how long you have",
      "Write the questions you ask in every deal review",
      "Practice on a deal you know: risks, missing people, next step",
      "Decide how you coach when the answer is thin",
    ],
    rehearse: "Review a deal you know out loud: your questions, the risk, the next step.",
  },
  "customer-role-play": {
    how: "Someone plays an unhappy or doubtful customer: an objection, an escalation or a lost deal. You handle it live.",
    judged: ["Staying calm", "Showing you heard them before you answer", "Getting to a next step both sides accept"],
    bring: ["A way to open: thank, repeat back, ask", "Two real examples of turning a customer around"],
    prep: ["Get the scenario and who you are playing", "Write your opening lines", "List the three hardest things they could say and your answers", "Decide the next step you will offer"],
    rehearse: "Have someone play the customer and push hard, or talk it through out loud.",
  },
  "technical-exercise": {
    how: "A whiteboard problem, an architecture design or a hands-on build, done live while you talk it through.",
    judged: ["Asking about requirements before you design", "Trade-offs named out loud", "A design that works, explained clearly"],
    bring: ["A way to start: users, scale, limits", "A working setup if it is hands-on"],
    prep: ["Ask what kind of exercise it is and which tools you may use", "Practice one design problem out loud to time", "Refresh the areas the job description names", "Test your setup if it is hands-on"],
    rehearse: "Solve one design problem out loud to time, drawing as you go.",
  },
  "writing-sample": {
    how: "You write a memo, a proposal or an answer to an RFP question and send it in.",
    judged: ["Clear, short, persuasive writing", "That it answers what was asked", "No mistakes"],
    rehearse: "Read it out loud once. Cut every sentence that does not earn its place.",
  },
  "work-trial": {
    how: "A paid day or a short project with the team, doing real work.",
    judged: ["How you actually work with the team", "The questions you ask", "What you finish"],
    bring: ["Your questions about the work and the tools", "What you need to be useful on day one"],
    prep: ["Agree the scope, the hours and the pay in writing", "Ask what tools and access you need", "Read up on the team you will work with", "Decide what you want to learn about them"],
    rehearse: "Nothing to drill. Plan how you will spend the first hour.",
  },
  final: {
    judged: ["Any doubts left from earlier rounds", "Why you, over the other finalist", "That you want the job"],
    bring: ["Your answer to each concern raised so far", "Your closing case: why you, in one minute", "Your last open questions"],
    prep: ["Reread your debriefs and list every concern raised", "Write your answer to each one", "Rehearse your one-minute closing case", "Write the questions you still need answered"],
    rehearse: "Say your closing case out loud, then answer the concerns raised so far.",
  },
  "sell-call": {
    how: "They pitch you: the team, the pay and anything still open. It is your turn to ask.",
    prep: ["Write every question you still have", "Decide what would make you say yes", "Don't agree to anything on the call"],
  },
  references: {
    how: "They call the references you give them.",
    judged: ["Your track record, told by people you pick"],
    bring: ["Three or four references who have agreed", "A note to each on the role and what to stress"],
    prep: ["Ask each reference first", "Tell them about the role and who will call", "Remind them of the work you did together", "Thank them after"],
    rehearse: "Nothing to drill.",
  },
  backchannel: {
    how: "They ask people outside your list about you. You may not be told.",
    judged: ["What people who worked with you say unprompted"],
    bring: ["Nothing to hand in"],
    prep: ["Think about who they are likely to call", "If there is a hard story, tell the hiring manager yourself first"],
    rehearse: "Nothing to drill.",
  },
  "background-check": {
    how: "A firm checks your identity, employment and education.",
    judged: ["That your history matches what you told them"],
    bring: ["Exact dates and titles for each job", "Proof of your degree if they ask"],
    prep: ["Check your CV dates and titles against your records", "Tell them now about anything that will not match"],
    rehearse: "Nothing to drill.",
  },
  offer: {
    how: "They call with a verbal offer and its terms.",
    prep: ["Write the terms you need to hear: base, bonus, equity, start date", "Thank them and ask for it in writing", "Don't accept on the call"],
  },
  negotiation: {
    how: "You and they settle pay, equity, title and start date.",
    judged: ["Not a test: be clear, fair and firm"],
    bring: ["Your number and the reason for it", "What you would trade for what", "The least you would accept"],
    prep: ["Research the pay range for the role and level", "Decide your number, your reasons and your floor", "Decide what you would trade", "Say your ask out loud until it sounds calm"],
    rehearse: "Say your ask and your reason out loud until it sounds calm.",
  },
  accept: {
    how: "They send the written offer; you read it, sign it and agree a start date.",
    prep: ["Read every page of the written offer", "Check it matches what was said on the call", "Ask about anything unclear before you sign"],
    rehearse: "Nothing to drill.",
  },
};

const sentence = (s: string) => {
  const t = s.trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : t;
};

/** The built-in requirements for a kind, or for a round with no kind (a plain conversation). */
export function defaultPlaybook(kind: RoundKind | null): RoundPlaybook {
  const base = TEMPLATES[templateOf(kind)];
  const own = kind ? (KIND_OWN[kind.key] ?? {}) : {};
  // A kind with no lines of its own leads with what the catalog says it tests.
  const judged = own.judged ?? (kind && !/^not a test/i.test(kind.tests) ? [sentence(kind.tests.replace(/\.$/, "")), ...base.judged] : base.judged);
  return {
    how: own.how ?? kind?.description ?? "An interview: they ask, you answer with examples, then you ask your questions.",
    judged: [...judged],
    bring: [...(own.bring ?? base.bring)],
    prep: [...(own.prep ?? base.prep)],
    rehearse: own.rehearse ?? base.rehearse,
    asks: [],
  };
}

const clipLine = (s: unknown, max: number): string => (typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, max) : "");

function lines(value: unknown): string[] {
  const raw = Array.isArray(value) ? value : typeof value === "string" ? value.split(/\r?\n/) : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of raw) {
    const line = clipLine(typeof v === "string" ? v.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "") : v, MAX_PLAYBOOK_LINE_CHARS);
    const key = line.toLowerCase();
    if (!line || seen.has(key)) continue;
    seen.add(key);
    out.push(line);
    if (out.length >= MAX_PLAYBOOK_LINES) break;
  }
  return out;
}

/**
 * A playbook from stored JSON or a form (lists as arrays or one line per row),
 * tidied: short lines, no repeats, no empty ones. Null when nothing usable is in it.
 */
export function cleanPlaybook(value: unknown): RoundPlaybook | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  const p: RoundPlaybook = {
    how: clipLine(v.how, MAX_PLAYBOOK_HOW_CHARS),
    judged: lines(v.judged),
    bring: lines(v.bring),
    prep: lines(v.prep),
    rehearse: clipLine(v.rehearse, MAX_PLAYBOOK_HOW_CHARS),
    asks: lines(v.asks),
  };
  return p.how || p.judged.length || p.bring.length || p.prep.length || p.rehearse || p.asks.length ? p : null;
}

export function samePlaybook(a: RoundPlaybook, b: RoundPlaybook): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** The requirements for a kind: the user's edit when there is one, else the built-in ones. */
export function kindPlaybook(kind: RoundKind | null, edits: ReadonlyMap<string, RoundPlaybook>): RoundPlaybook {
  return (kind ? edits.get(kind.key) : undefined) ?? defaultPlaybook(kind);
}

export const PLAYBOOK_LISTS = ["asks", "judged", "bring", "prep"] as const;
export type PlaybookList = (typeof PLAYBOOK_LISTS)[number];

export const PLAYBOOK_LIST_LABELS: Record<PlaybookList, string> = {
  asks: "What this one asks",
  judged: "What they judge",
  bring: "What you bring",
  prep: "How to prepare",
};

/** Every catalog kind with its template, for the page that lists them. */
export function kindsByTemplate(): { template: RoundTemplate; kinds: RoundKind[] }[] {
  return ROUND_TEMPLATES.map((template) => ({ template, kinds: ROUND_KINDS.filter((k) => templateOf(k) === template) }));
}

export function isKnownKind(key: string): boolean {
  return roundKind(key) !== null;
}
