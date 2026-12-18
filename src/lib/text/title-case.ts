/**
 * Capitalizes the first letter of every word for display ("stakeholder
 * management" -> "Stakeholder Management"). The rest of each word is left
 * alone, so "SaaS" and "AI" keep their capitals. Words start after a space,
 * hyphen, slash, bracket or quote. Display only: stored names never change.
 */
export function titleCase(text: string): string {
  return text.replace(/(^|[\s\-/(“"'‘])(\p{Ll})/gu, (_, before: string, letter: string) => before + letter.toUpperCase());
}
