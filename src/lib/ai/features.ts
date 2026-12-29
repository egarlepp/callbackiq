/*
 * Every app feature that calls Claude. Each Claude request names one, so the
 * usage log can say what the money went on. Adding a new Claude call means
 * adding its feature here (the request type requires one).
 *
 * Ids are stored in the usage table: never rename one, only add.
 */

export const AI_FEATURES = {
  "extract-questions": "Question extraction",
  "extract-answers": "Answer extraction",
  "extract-facts": "Profile facts",
  "link-facts": "Fact linking",
  "similar-facts": "Similar facts check",
  "score-answer": "Answer scoring",
  "suggest-answer": "Suggested answer",
  "clean-answer": "Clean up an answer",
  "analyze-job": "Job targeting",
  "research-company": "Company research",
  "research-more": "Company research, added topics",
  "company-details": "Company details for About",
  "mock-follow-up": "Mock interview follow-up",
  "mock-interrupt": "Mock interview interruption",
  "mock-debrief": "Mock interview debrief",
  "prep-questions": "Prep questions",
  "debrief-synopsis": "Debrief fill-in",
  "thank-you": "Thank-you note",
  "interviewer-profile": "Interviewer profile",
  "sheet-research": "Cheat sheet research",
  "sheet-compose": "Cheat sheet build",
  "sheet-sort": "Cheat sheet import",
  "sheet-shorten": "Cheat sheet shortened to one page",
  "sheet-check": "Cheat sheet check",
  "hiring-process": "Hiring process read",
  "web-profile-facts": "GitHub and portfolio facts",
  "bank-answer": "Question bank AI answer",
  "label-speakers": "Speaker labels",
  "role-structure": "Cheat sheet role structure",
  "transcript-sections": "Run of show from a transcript",
  "own-questions": "Your questions from a transcript",
  "suggest-categories": "Suggest question categories",
  "lesson-score": "Lessons followed in a call",
  "lesson-checks": "Lesson check drafts",
  "lesson-suggestions": "Possible lessons from your calls",
  "person-details": "What interviewers shared",
  "brief-digest": "Digests for What the AI sees",
  "round-adapt": "Round requirements from documents",
  "person-insights": "What interviewers care about and common ground",
  "question-match": "Likely questions matched to interviewers",
  "pack-highlights": "Interview pack highlights",
  "cv-check": "CV check against a posting",
  "draft-stories": "Stories drafted from your answers",
  "negotiation-reply": "Negotiation practice, the recruiter",
  "negotiation-debrief": "Negotiation practice debrief",
  "clean-best-answer": "Clean up a best answer",
  "write-best-answer": "Write a best answer",
} as const satisfies Record<string, string>;

export type AiFeature = keyof typeof AI_FEATURES;

export const AI_FEATURE_IDS = Object.keys(AI_FEATURES) as AiFeature[];

export function isAiFeature(value: unknown): value is AiFeature {
  return typeof value === "string" && Object.hasOwn(AI_FEATURES, value);
}

/** The feature's name for display; an id from a later version shows as stored. */
export function featureLabel(id: string): string {
  return isAiFeature(id) ? AI_FEATURES[id] : id;
}
