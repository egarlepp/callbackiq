import { EXTRACT_OPTIONS, type ExtractOption, type ExtractPlan } from "../db/schema";

/*
 * The "Also do" list for question extraction: labels, defaults and reading the
 * picks from a form. No database or Claude access, so the Import page's
 * client form can use it too.
 */

export interface ExtractOptionInfo {
  option: ExtractOption;
  label: string;
  hint: string;
  /** "extract": runs right after extraction. "review": runs when the review is saved. */
  when: "extract" | "review";
}

export const EXTRACT_OPTION_INFO: readonly ExtractOptionInfo[] = [
  { option: "debrief", label: "Debrief summary draft", hint: "fills in the interview's debrief for you to check", when: "extract" },
  { option: "thankYou", label: "Thank-you note drafts", hint: "one per interviewer, from the debrief; nothing is sent", when: "extract" },
  { option: "prepQuestions", label: "Prep questions for the next interview", hint: "when you save the review", when: "review" },
  { option: "bestAnswers", label: "Best answer drafts", hint: "when you save the review; from your verified facts, up to 10", when: "review" },
];

/** Ticked until the user says otherwise. */
export const DEFAULT_EXTRACT_OPTIONS: readonly ExtractOption[] = ["debrief"];

/** The form field each tick posts, and the marker that the list was on the form at all. */
export const EXTRACT_OPTION_FIELD = "extractOption";
export const EXTRACT_OPTIONS_SHOWN_FIELD = "extractOptionsShown";

const known = new Set<string>(EXTRACT_OPTIONS);

/** Known options only, each once, in the list's order. */
export function cleanExtractOptions(values: readonly unknown[]): ExtractOption[] {
  const picked = new Set(values.filter((v): v is string => typeof v === "string" && known.has(v)));
  return EXTRACT_OPTIONS.filter((o) => picked.has(o));
}

/**
 * The picks on a form, or null when the form had no "Also do" list (so a
 * missing list never reads as "nothing ticked").
 */
export function extractOptionsFromForm(form: FormData): ExtractOption[] | null {
  if (!form.get(EXTRACT_OPTIONS_SHOWN_FIELD)) return null;
  return cleanExtractOptions(form.getAll(EXTRACT_OPTION_FIELD));
}

/** What the checkboxes start as: the saved picks, or the defaults. */
export function pickedOptions(plan: ExtractPlan | null | undefined): readonly ExtractOption[] {
  return plan?.picks ?? DEFAULT_EXTRACT_OPTIONS;
}

export const optionLabel = (option: ExtractOption): string => EXTRACT_OPTION_INFO.find((i) => i.option === option)?.label ?? option;
