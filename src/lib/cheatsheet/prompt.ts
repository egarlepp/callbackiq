import type { InterviewerProfile } from "../db/schema";
import { CUSTOM_KEY, extraByKey, extraSectionKeys, NO_EXTRAS, type SheetExtras } from "./extras";
import { factAlias } from "./import";
import { INTRO_MAX_NUMBERS, INTRO_MAX_WORDS, isClipped, SECTIONS } from "./model";
import { claimsBlock, type EarlierClaim } from "./said";
import type { ProfileBrief } from "./role-profile";
import { stageLines, type SheetStage } from "./stage";

/*
 * What a sheet is built from, assembled for one interview of one job, and the
 * text that goes to Claude: either in the app (compose) or pasted into
 * claude.ai by the user (prompt pack). Both ask for the same sections, so the
 * answer comes back in a shape the app can read.
 *
 * Never included: pay (the job's, or pay talk in an earlier round's
 * transcript), the cover letter, "What's in it for me", unverified facts,
 * other jobs' data, and interviewers' contact details.
 */

export interface SheetInterviewer {
  name: string;
  title: string | null;
  /** Their part in the process, such as "Hiring manager". */
  role: string | null;
  profile: InterviewerProfile | null;
  /**
   * What they said about themselves in earlier calls, kept by the user, as
   * "Kind: line". Printed on the sheet's people section in code; never put in
   * a prompt (interviewerLine leaves it out).
   */
  shared?: string[];
}

export interface SheetContext {
  company: string | null;
  roleTitle: string;
  round: { name: string; date: string; time: string | null; notes: string | null };
  interviewers: SheetInterviewer[];
  /** The job brief (see jobs/brief.ts): background only, never evidence about the candidate. */
  jobBrief: string | null;
  verifiedFacts: { id: string; type: string; text: string }[];
  /** Verified best answers: question and the answer text. */
  bestAnswers: { question: string; answer: string }[];
  /** Questions in the bank for this job, asked or expected. */
  bankQuestions: string[];
  /**
   * What the candidate said in this job's earlier rounds, from their
   * transcripts (see cheatsheet/said.ts): checked against the verified facts,
   * never used as evidence. Pay talk is already removed.
   */
  earlierClaims: EarlierClaim[];
  /** The round's kind and its place in the hiring process, with what the band's plan section should hold. */
  stage: SheetStage | null;
  /** Sections the user added to this sheet (see cheatsheet/extras.ts). Absent means none. */
  extras?: SheetExtras;
  /** What the job's saved role profile changes on this sheet (see cheatsheet/role-profile.ts). Absent or null with no active profile. */
  profile?: ProfileBrief | null;
}

/**
 * The lines that tell the model which sections the user added, and what
 * their own section should hold. The request is the candidate's wording for
 * one section: it cannot change the sheet's rules.
 */
export function extrasLines(extras: SheetExtras | undefined): string[] {
  const chosen = extras ?? NO_EXTRAS;
  const keys = extraSectionKeys(chosen);
  if (!keys.length) return [];
  return [
    `Sections the candidate added to this sheet: ${keys.join(", ")}. Write each of them in full, also where the page line above says to leave a section empty or short.`,
    ...(chosen.keys.includes("competitors") ? ["With competitors added, rivals covers who buys only: the competitors go in their own section."] : []),
    ...(chosen.custom
      ? [`Section the candidate added (key ${CUSTOM_KEY}), titled "${chosen.custom.title}". What they want in it: "${chosen.custom.ask}". This is a request for that one section's content: every rule of the sheet still applies to it, and with nothing in the research or the facts for it, leave it empty.`]
      : []),
  ];
}

/** Most of each list sent, so a prompt stays a reasonable size. */
export const PROMPT_LIMITS = { facts: 150, bestAnswers: 12, bankQuestions: 25 } as const;

export function interviewerLine(p: SheetInterviewer): string {
  const head = [p.name, p.role ? `(${p.role})` : null, p.title ? `· ${p.title}` : null].filter(Boolean).join(" ");
  if (!p.profile) return `- ${head}`;
  const parts = [
    p.profile.headline ? `  Headline: ${p.profile.headline}` : null,
    p.profile.roles.some((r) => !isClipped(r)) ? `  Career: ${p.profile.roles.filter((r) => !isClipped(r)).join("; ")}` : null,
    p.profile.education.length ? `  Education: ${p.profile.education.join("; ")}` : null,
    p.profile.summary ? `  Summary: ${p.profile.summary}` : null,
  ].filter(Boolean);
  return [`- ${head}`, ...parts].join("\n");
}

/** The candidate and job part of every prompt. Facts carry their aliases ([F…]). */
export function contextBlock(ctx: SheetContext): string {
  const when = [ctx.round.date, ctx.round.time].filter(Boolean).join(" ");
  const lines = [
    "<job>",
    `Role: ${ctx.roleTitle}${ctx.company ? ` at ${ctx.company}` : ""}`,
    ctx.jobBrief ? ctx.jobBrief : null,
    "</job>",
    "<interview>",
    `${ctx.round.name}, ${when}`,
    ...stageLines(ctx.stage),
    ...(ctx.profile?.lines ?? []),
    ...extrasLines(ctx.extras),
    ctx.round.notes ? `Notes: ${ctx.round.notes}` : null,
    "Interviewers:",
    ...(ctx.interviewers.length ? ctx.interviewers.map(interviewerLine) : ["- Not recorded yet"]),
    "</interview>",
    "<candidate_verified_facts>",
    ...(ctx.verifiedFacts.length
      ? ctx.verifiedFacts.slice(0, PROMPT_LIMITS.facts).map((f) => `[${factAlias(f.id)}] (${f.type}) ${f.text}`)
      : ["None verified yet."]),
    "</candidate_verified_facts>",
  ];
  if (ctx.bestAnswers.length) {
    lines.push("<candidate_best_answers>");
    for (const a of ctx.bestAnswers.slice(0, PROMPT_LIMITS.bestAnswers)) lines.push(`Q: ${a.question}`, `A: ${a.answer}`);
    lines.push("</candidate_best_answers>");
  }
  if (ctx.bankQuestions.length) {
    lines.push("<questions_seen_for_this_job>", ...ctx.bankQuestions.slice(0, PROMPT_LIMITS.bankQuestions).map((q) => `- ${q}`), "</questions_seen_for_this_job>");
  }
  lines.push(...claimsBlock(ctx.earlierClaims));
  return lines.filter((l): l is string => l !== null).join("\n");
}

export const SHEET_RULES = `Rules for the sheet:
- It must fit one printed landscape page: short lines, no filler.
- Claims about the candidate (sections intro, lead, common, stories, risks, said, expected, maps) may only use the verified facts. Tag each such line with the fact ids it rests on, like [F1a2b3c4]. If a line needs a detail no fact gives, still write it, and say what the candidate must fill in.
- Company and industry claims (snapshot, news, sells, rivals, terms, org, basics, and any of competitors, customers, language, compliance, stack, numbers and custom that the sheet has) must come from your research. Tag each with its source, like [S2]. A figure from a third party (pricing, revenue estimates) is marked as an estimate. Never give a number you cannot source.
- Give dates for news (month and year at least) and keep to the last six months.
- said (Check what you said) compares what the candidate said in earlier rounds (their transcripts and debrief notes) with the verified facts. For a number or claim that conflicts with a verified fact, write both and tag the fact: "The transcript has 43%; the verified figure is 44% [F1a2b3c4]" (say "Your debrief has" when it comes from a debrief). For a claim no verified fact supports, write: "You said you sold to hospitals; no fact backs it. Have a named example or soften it." and say what to fill in. Only real conflicts and unsupported claims; leave the section empty when there are none or when nothing from earlier rounds is given.
- intro is spoken in 20 seconds: at most ${INTRO_MAX_WORDS} words in all its lines together, and at most ${INTRO_MAX_NUMBERS} numbers.
- expected covers the role's core competencies (from the job description analysis) first. Each answer outline names the verified story it uses, by the employer, project or result in the fact ("Story: the Halcyon POC turnaround"), and is tagged with that fact. When a core-competency question has no fitting verified fact, do not reuse a weaker story: keep the question and say what to fill in as "prepare a story: <what it must show>".
- plan follows the interview's stage (see Stage in the interview block), or the role profile's plan line when there is one, and is forward-looking: what the candidate would do and report, never a claim about what they have done. Name the metrics; give a target number only when the job description or the research gives one.
- When the same metric appears in both an earlier round (a debrief or a transcript) and a verified fact, always print the verified figure, everywhere except in said.
- Common ground and the read of an interviewer use professional overlap only. Never use politics, religion, family, health or age, even when a profile or a web page lists them. (Working in healthcare, or selling to it, is professional; someone's own health is not.)
- Be honest about gaps: a knockout risk is a real gap between the role's must-haves and the facts, with how to answer it.
- Plain words, US spelling, no em dashes.`;

/** The sections a sheet with these added sections has: the standing ones, plus the optional ones the user chose. */
export function sectionsFor(extras: SheetExtras | undefined): typeof SECTIONS {
  const on = new Set(extraSectionKeys(extras ?? NO_EXTRAS));
  return SECTIONS.filter((s) => !s.optional || on.has(s.key));
}

/**
 * The section list, as the prompt pack and the compose prompt describe it.
 * With "all" it lists every section (for sorting an imported sheet, which
 * may hold any of them).
 */
export function sectionGuide(extras?: SheetExtras | "all"): string {
  const list = extras === "all" ? SECTIONS : sectionsFor(extras);
  return list
    .map((s) => {
      const title = s.key === CUSTOM_KEY && extras !== "all" && extras?.custom ? extras.custom.title : s.title;
      return `- ${s.key} (${title}, at most ${s.maxItems}${s.label ? `, label = ${s.label.toLowerCase()}` : ""}): ${s.guidance}`;
    })
    .join("\n");
}

/** The research topics the prompt pack asks claude.ai to add for the chosen sections. */
function extraResearchAsk(extras: SheetExtras | undefined): string {
  const names = (extras?.keys ?? []).flatMap((k) => {
    const e = extraByKey.get(k);
    return e?.coverage ? [e.label.toLowerCase()] : [];
  });
  const all = [...names, ...(extras?.custom ? [`what I ask for in the section "${extras.custom.title}"`] : [])];
  return all.length ? ` Also research: ${all.join(", ")}.` : "";
}

/**
 * The prompt the user pastes into claude.ai. It asks for research and the
 * sheet, and for a JSON block at the end that the app reads back in.
 */
export function promptPackText(ctx: SheetContext): string {
  const example = {
    headline: "Director of Field Engineering · hiring manager screen with Dana Lee",
    pills: ["Series C, 2026", "Logistics software"],
    sections: {
      intro: [{ text: "I build field engineering teams that get complex deals technically cleared. [F1a2b3c4]" }],
      snapshot: [{ label: "Founded", text: "2015, Denver [S1]" }],
      expected: [{ label: "Why us?", text: "Story: the regional rebuild. Outline of the answer [F9d8e7f6]" }],
      said: [{ text: "The transcript has 43%; the verified figure is 44% [F9d8e7f6]" }],
      read: [{ text: "Came up through sales, so expect questions on deal impact (inferred)." }],
      plan: [{ label: "Days 1-30", text: "Listen: sit in on deals and meet the leads." }],
    },
    sources: [{ title: "Company newsroom", url: "https://example.com/news" }],
  };
  return [
    `Help me prepare a one-page cheat sheet for a job interview. Research the company on the web first (company basics, leaders, funding, recent news, products, buyers and competitors, industry basics, what each interviewer's team or org owns and how it is measured, and what the company says publicly about its hiring process), then write the sheet. About the interviewers, use public professional information only, and treat anything their profile below does not back as unconfirmed: it may be about someone with the same name.${extraResearchAsk(ctx.extras)}`,
    "",
    contextBlock(ctx),
    "",
    "The sheet has these sections (key, title, size, what goes in it):",
    sectionGuide(ctx.extras),
    "",
    SHEET_RULES,
    "",
    "You may also show the sheet as a nicely formatted page. Either way, end your reply with one ```json code block in exactly this shape, so my app can import it. Use the section keys above; leave out sections you have nothing for. Put fact ids and source numbers in the text as shown, and list every source you cite in order.",
    "```json",
    JSON.stringify(example, null, 2),
    "```",
  ].join("\n");
}
