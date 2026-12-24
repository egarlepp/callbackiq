/* What Search everywhere finds, and the groups its results come in. Safe to import in the browser. */

export const SEARCH_GROUPS = ["people", "jobs", "questions", "stories", "notes", "transcripts", "documents"] as const;
export type SearchGroup = (typeof SEARCH_GROUPS)[number];

export const SEARCH_GROUP_LABELS: Record<SearchGroup, string> = {
  people: "People",
  jobs: "Jobs and companies",
  questions: "Questions",
  stories: "Stories and facts",
  notes: "Interviews and notes",
  transcripts: "Transcripts",
  documents: "Documents",
};

/** Each kind of record, the group it shows in and what it is called on a result. */
export const SEARCH_KINDS = {
  person: { group: "people", label: "Person" },
  company: { group: "jobs", label: "Company" },
  job: { group: "jobs", label: "Job" },
  question: { group: "questions", label: "Question" },
  ask: { group: "questions", label: "Question to ask" },
  story: { group: "stories", label: "Story" },
  fact: { group: "stories", label: "Fact" },
  lesson: { group: "stories", label: "Lesson" },
  interview: { group: "notes", label: "Interview" },
  round: { group: "notes", label: "Planned round" },
  notes: { group: "notes", label: "Notes" },
  transcript: { group: "transcripts", label: "Transcript" },
  practice: { group: "transcripts", label: "Practice answer" },
  sheet: { group: "documents", label: "Cheat sheet" },
  file: { group: "documents", label: "Document" },
  link: { group: "documents", label: "Link" },
  research: { group: "documents", label: "Research brief" },
} as const satisfies Record<string, { group: SearchGroup; label: string }>;

export type SearchKind = keyof typeof SEARCH_KINDS;

export interface SearchHit {
  /** Unique across kinds: "story:<id>". */
  key: string;
  kind: SearchKind;
  /** Matched words sit between SEARCH_OPEN and SEARCH_CLOSE (see splitMarks). */
  title: string;
  /** Where it belongs: company, job, people, date. */
  context: string;
  /** The matching line, marked like the title. Null when only the title or context matched. */
  excerpt: string | null;
  /** What the matching line is: who said it, or "Debrief", "Your answer". */
  label: string | null;
  href: string;
}

export interface SearchResults {
  total: number;
  /** Best match first. A group left out by the filter keeps its count and has no hits. */
  groups: { group: SearchGroup; total: number; hits: SearchHit[] }[];
}
