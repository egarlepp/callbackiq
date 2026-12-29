/** Longest linking sentence allowed; anything longer is probably making a claim. */
export const MAX_FRAMING_WORDS = 20;

/** Whether a sentence can pass as linking words that claim nothing: short, and without a figure. */
export function canBeFraming(text: string): boolean {
  return !/\d/.test(text) && text.trim().split(/\s+/).filter(Boolean).length <= MAX_FRAMING_WORDS;
}
