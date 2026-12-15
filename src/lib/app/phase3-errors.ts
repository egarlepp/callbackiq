import { friendlyError } from "./server";

/*
 * Messages for the outcome codes of job-description analysis and answer
 * import. Claude API codes fall through to the shared messages.
 */
const MESSAGES: Record<string, string> = {
  ROLE_NOT_FOUND: "That role no longer exists.",
  NO_JOB_DESCRIPTION: "Add a job description to this role first.",
  IMPORT_NOT_FOUND: "That document no longer exists.",
  NO_VERIFIED_FACTS: "Verify some facts on your Profile first. Only verified facts can be linked.",
  UNEXPECTED: "Something went wrong. Try again.",
};

export function outcomeMessage(code: string): string {
  return MESSAGES[code] ?? friendlyError(code);
}
