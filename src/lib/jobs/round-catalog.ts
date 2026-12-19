/*
 * The catalog of round kinds: every kind of step a hiring process can have,
 * from the first screen to the signed offer. It is the one list of round kinds
 * in the app. The job page's Rounds picker uses it, and so do the "Asked in"
 * tags on questions and the stage tags on questions to ask.
 *
 * Keys are stored on hiring steps: never rename one, only add. Labels may
 * change. Older round names (the "Asked in" defaults before this catalog, and
 * the interview name suggestions) map onto a kind through `aliases`, so tags
 * already saved keep working without being rewritten.
 */

export const ROUND_GROUPS = ["screens", "interviews", "panels", "work", "closing"] as const;
export type RoundGroup = (typeof ROUND_GROUPS)[number];

export const ROUND_GROUP_LABELS: Record<RoundGroup, string> = {
  screens: "Screens",
  interviews: "Interviews",
  panels: "Panels and groups",
  work: "Show your work",
  closing: "Closing",
};

export const ROUND_GROUP_BLURBS: Record<RoundGroup, string> = {
  screens: "Short first calls that decide whether you get the interviews.",
  interviews: "One-to-one conversations. Who you meet tells you what they are testing.",
  panels: "More than one interviewer, or more than one candidate.",
  work: "Assessments where you produce something. Most SE leader processes have at least one.",
  closing: "The steps after they decide they want you.",
};

/** Icon names, drawn by the RoundKindIcon component. */
export const ROUND_ICONS = [
  "phone",
  "user",
  "users",
  "briefcase",
  "video",
  "brain",
  "layers",
  "building",
  "crown",
  "star",
  "code",
  "chat",
  "table",
  "meal",
  "presentation",
  "search",
  "file",
  "map",
  "kanban",
  "pen",
  "shield",
  "eye",
  "gift",
  "handshake",
  "signature",
  "flag",
] as const;
export type RoundIcon = (typeof ROUND_ICONS)[number];

export interface RoundKind {
  key: string;
  label: string;
  group: RoundGroup;
  icon: RoundIcon;
  /** One line on what happens in it. */
  description: string;
  /** What this kind of round usually tests, for prep. */
  tests: string;
  /** Common in solutions engineering and SE leader processes. */
  se?: boolean;
  /** Older or looser names that mean this kind, lower case. */
  aliases?: readonly string[];
  /** The usual format, offered first when adding one. */
  format?: RoundFormat;
}

export const ROUND_FORMATS = ["video", "phone", "onsite", "take-home", "other"] as const;
export type RoundFormat = (typeof ROUND_FORMATS)[number];
export const ROUND_FORMAT_LABELS: Record<RoundFormat, string> = {
  video: "Video",
  phone: "Phone",
  onsite: "Onsite",
  "take-home": "Take-home",
  other: "Other",
};

const isRoundFormat = (v: string): v is RoundFormat => (ROUND_FORMATS as readonly string[]).includes(v);

/**
 * A round can have several formats: a case study is take-home work that is
 * then presented by video or onsite. They are stored in one text column,
 * separated by commas, in the order of ROUND_FORMATS.
 */
export function parseRoundFormats(stored: unknown): RoundFormat[] {
  const raw = Array.isArray(stored) ? stored : typeof stored === "string" ? stored.split(",") : [];
  const picked = new Set(raw.flatMap((v) => (typeof v === "string" && isRoundFormat(v.trim().toLowerCase()) ? [v.trim().toLowerCase() as RoundFormat] : [])));
  return ROUND_FORMATS.filter((f) => picked.has(f));
}

export function joinRoundFormats(formats: readonly RoundFormat[]): string | null {
  return parseRoundFormats([...formats]).join(",") || null;
}

/** "Take-home + Video or Onsite": the work you prepare, then the ways it can be delivered. */
export function roundFormatsLabel(stored: unknown): string | null {
  const formats = parseRoundFormats(stored);
  if (!formats.length) return null;
  const work = formats.filter((f) => f === "take-home").map((f) => ROUND_FORMAT_LABELS[f]);
  const held = formats.filter((f) => f !== "take-home").map((f) => ROUND_FORMAT_LABELS[f]);
  return [...work, held.join(" or ")].filter(Boolean).join(" + ");
}

export const ROUND_KINDS: readonly RoundKind[] = [
  // Screens
  { key: "recruiter-screen", label: "Recruiter screen", group: "screens", icon: "phone", format: "phone", description: "The talent team checks fit, pay range, timing and why you.", tests: "Fit, pay range, motivation and timeline.", aliases: ["recruiter", "phone screen", "talent screen", "hr screen"] },
  { key: "hiring-manager-screen", label: "Hiring manager screen", group: "screens", icon: "user", format: "video", description: "A short first call with your future boss.", tests: "Whether your background fits the role, and your questions." },
  { key: "search-firm-screen", label: "Search firm screen", group: "screens", icon: "briefcase", format: "video", description: "An executive recruiter vets you before the company meets you.", tests: "Your story, level, pay range and fit for the brief.", aliases: ["agency screen", "headhunter"] },
  { key: "async-video", label: "Async video screen", group: "screens", icon: "video", format: "video", description: "Recorded answers to set prompts, with no one on the call.", tests: "Clear, short answers to standard questions." },
  { key: "online-assessment", label: "Online assessment", group: "screens", icon: "brain", format: "other", description: "A skills, cognitive or personality test before interviews.", tests: "Reasoning, skills or work style, depending on the test.", aliases: ["assessment", "psychometric test"] },
  // Interviews
  { key: "hiring-manager", label: "Hiring manager interview", group: "interviews", icon: "user", format: "video", description: "A deep dive on scope, leadership and how you work.", tests: "Leadership, results, how you work with the team and the business.", aliases: ["hiring manager", "hiring manager round", "manager interview"] },
  { key: "peer", label: "Peer interview", group: "interviews", icon: "users", format: "video", description: "A leader at your level, often in Sales, CS or Product.", tests: "Collaboration, how you handle disagreement, shared goals.", aliases: ["peer round"] },
  { key: "cross-functional", label: "Cross-functional partner", group: "interviews", icon: "layers", format: "video", description: "A Product, Marketing, CS or RevOps lead you would work with.", tests: "How you work across teams, feedback loops and trade-offs.", aliases: ["sales leader round", "cross functional", "partner interview", "stakeholder interview"] },
  { key: "skip-level", label: "Skip-level interview", group: "interviews", icon: "user", format: "video", description: "Your manager's manager.", tests: "Strategy, judgment and whether you can grow with the company.", aliases: ["skip level"] },
  { key: "executive", label: "Executive interview", group: "interviews", icon: "building", format: "video", description: "A VP or C-level leader beyond your line, such as the CRO or CTO.", tests: "Business impact, executive presence and strategic thinking.", aliases: ["executive", "executive round", "leadership round", "exec interview", "vp interview"] },
  { key: "founder", label: "Founder or CEO interview", group: "interviews", icon: "crown", format: "video", description: "Vision, values and why this company, why now.", tests: "Mission fit, values, ambition and judgment.", aliases: ["ceo interview", "founder call", "founder interview", "ceo call"] },
  { key: "board", label: "Board or investor call", group: "interviews", icon: "star", format: "video", description: "Common for senior roles at startups.", tests: "Credibility at the top level and how you would grow the business.", aliases: ["investor call", "board interview"] },
  { key: "meet-team", label: "Meet your team", group: "interviews", icon: "users", format: "video", se: true, description: "Your future direct reports interview you.", tests: "How you lead, coach and support the people you would manage.", aliases: ["team interview", "direct reports", "reverse interview"] },
  { key: "technical", label: "Technical deep dive", group: "interviews", icon: "code", format: "video", se: true, description: "Architecture, product knowledge and integration depth.", tests: "Technical depth, how you explain it, and where you would go deeper.", aliases: ["technical", "technical round", "technical interview"] },
  { key: "behavioral", label: "Behavioral or values interview", group: "interviews", icon: "chat", format: "video", description: "Structured questions on competencies or culture.", tests: "STAR stories that show the company's values or competencies.", aliases: ["behavioral", "values interview", "culture interview", "culture fit"] },
  { key: "bar-raiser", label: "Bar raiser", group: "interviews", icon: "star", format: "video", description: "An outside interviewer who can veto the hire.", tests: "Whether you raise the bar: depth, judgment and ownership." },
  // Panels and groups
  { key: "panel", label: "Panel interview", group: "panels", icon: "users", format: "video", description: "Several interviewers in one session.", tests: "Answers that land with mixed audiences, and reading the room.", aliases: ["panel", "team panel", "panel round"] },
  { key: "round-table", label: "Round table", group: "panels", icon: "table", format: "onsite", description: "An informal group conversation with a team.", tests: "How you engage a group and connect your work to theirs.", aliases: ["roundtable"] },
  { key: "onsite-loop", label: "Onsite loop", group: "panels", icon: "building", format: "onsite", description: "Back-to-back interviews in one day, on site or virtual.", tests: "Consistency and energy across several interviewers.", aliases: ["onsite", "superday", "final loop", "virtual onsite"] },
  { key: "group-interview", label: "Group interview", group: "panels", icon: "users", format: "onsite", description: "Several candidates together, often with an exercise.", tests: "Collaboration and leadership in a group." },
  { key: "meal", label: "Lunch or dinner", group: "panels", icon: "meal", format: "onsite", description: "An informal meal that still counts.", tests: "Rapport, curiosity and how you treat people.", aliases: ["lunch", "dinner"] },
  // Show your work
  { key: "product-demo", label: "Product demo", group: "work", icon: "presentation", format: "video", se: true, description: "Demo their product, or one you know, to a mock buyer.", tests: "Discovery to demo story, tailoring and handling questions live.", aliases: ["demo", "mock demo", "demo round"] },
  { key: "discovery-role-play", label: "Discovery role play", group: "work", icon: "chat", format: "video", se: true, description: "Run a discovery call with someone playing the customer.", tests: "Questioning, listening, qualifying and next steps.", aliases: ["discovery call", "mock discovery"] },
  { key: "presentation", label: "Presentation", group: "work", icon: "presentation", format: "video", se: true, description: "Present a topic, a past win or your plan to a panel.", tests: "Structure, story, executive presence and Q&A.", aliases: ["presentation round", "demo presentation"] },
  { key: "case-study", label: "Case study", group: "work", icon: "search", format: "video", description: "Work through a business problem live.", tests: "How you frame a problem, use data and recommend.", aliases: ["case", "business case"] },
  { key: "take-home", label: "Take-home assignment", group: "work", icon: "file", format: "take-home", description: "Work done on your own time, reviewed later.", tests: "The quality of your work and how you explain it.", aliases: ["take home", "homework", "assignment"] },
  { key: "plan-30-60-90", label: "30/60/90-day plan", group: "work", icon: "map", format: "take-home", se: true, description: "Your first three months, written or presented.", tests: "How you listen, prioritize and show early results.", aliases: ["30 60 90", "30-60-90", "306090", "first 90 days"] },
  { key: "org-plan", label: "Team or org plan", group: "work", icon: "layers", format: "take-home", se: true, description: "How you would hire, structure and measure the team.", tests: "Org design, hiring plan, metrics and budget sense.", aliases: ["org design", "team plan", "strategy plan"] },
  { key: "deal-review", label: "Deal review", group: "work", icon: "kanban", format: "video", se: true, description: "Coach a real or mock deal, as you would with an SE.", tests: "Deal qualification, coaching and how you drive the win.", aliases: ["pipeline review", "deal coaching"] },
  { key: "customer-role-play", label: "Customer scenario role play", group: "work", icon: "chat", format: "video", se: true, description: "Handle an objection, an escalation or a lost deal.", tests: "Composure, empathy and getting to a next step.", aliases: ["role play", "objection handling", "roleplay"] },
  { key: "technical-exercise", label: "Technical exercise", group: "work", icon: "code", format: "video", description: "A whiteboard, architecture design or hands-on build.", tests: "Problem solving, design trade-offs and clear explanation.", aliases: ["whiteboard", "architecture design", "system design", "coding exercise"] },
  { key: "writing-sample", label: "Writing sample", group: "work", icon: "pen", format: "take-home", description: "A memo, proposal or RFP answer.", tests: "Clear, persuasive writing.", aliases: ["written exercise", "memo"] },
  { key: "work-trial", label: "Work trial", group: "work", icon: "briefcase", format: "onsite", description: "Paid days or a short project with the team.", tests: "How you actually work with the team.", aliases: ["trial", "paid project"] },
  // Closing
  { key: "final", label: "Final interview", group: "closing", icon: "flag", format: "video", description: "The last conversation before a decision.", tests: "Any doubts left, and why you are the one.", aliases: ["final", "final round", "final interview"] },
  { key: "sell-call", label: "Sell call", group: "closing", icon: "phone", format: "phone", description: "They pitch you: team, pay and your open questions.", tests: "Not a test: your chance to get answers before an offer.", aliases: ["closing call"] },
  { key: "references", label: "Reference checks", group: "closing", icon: "shield", format: "phone", description: "Calls with references you choose.", tests: "Your track record, told by people you pick.", aliases: ["references", "reference check"] },
  { key: "backchannel", label: "Backchannel", group: "closing", icon: "eye", format: "other", description: "Off-list references they find themselves.", tests: "What people outside your list say about you.", aliases: ["back channel", "backchannel references"] },
  { key: "background-check", label: "Background check", group: "closing", icon: "shield", format: "other", description: "Identity, employment and education checks.", tests: "That your history checks out.", aliases: ["background"] },
  { key: "offer", label: "Offer call", group: "closing", icon: "gift", format: "phone", description: "A verbal offer and its terms.", tests: "Not a test: hear the terms, ask questions, do not accept on the spot.", aliases: ["offer", "verbal offer"] },
  { key: "negotiation", label: "Negotiation", group: "closing", icon: "handshake", format: "phone", description: "Pay, equity, title and start date.", tests: "Knowing your number and trade-offs.", aliases: ["negotiate", "offer negotiation", "offer and negotiation"] },
  { key: "accept", label: "Accept and sign", group: "closing", icon: "signature", format: "other", description: "The written offer, signature and start date.", tests: "Reading the written offer closely before you sign.", aliases: ["signing", "accept offer"] },
];

const BY_KEY = new Map(ROUND_KINDS.map((k) => [k.key, k]));

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const BY_NAME = new Map<string, RoundKind>();
for (const k of ROUND_KINDS) {
  BY_NAME.set(norm(k.label), k);
  for (const a of k.aliases ?? []) if (!BY_NAME.has(norm(a))) BY_NAME.set(norm(a), k);
}

/** Every kind's label, in catalog order: the round choices offered everywhere. */
export const ROUND_KIND_LABELS: readonly string[] = ROUND_KINDS.map((k) => k.label);

export function roundKind(key: string | null | undefined): RoundKind | null {
  return key ? (BY_KEY.get(key) ?? null) : null;
}

export function isRoundKindKey(key: unknown): key is string {
  return typeof key === "string" && BY_KEY.has(key);
}

/**
 * The kind a round name means, matching labels and aliases exactly (after
 * lower-casing and dropping punctuation), then by a known name contained in
 * it, longest first, such as "Round 2: Hiring manager" or "Demo with the SEs".
 * Null when nothing fits.
 */
export function kindForName(name: string | null | undefined): RoundKind | null {
  if (!name) return null;
  const n = norm(name);
  if (!n) return null;
  const exact = BY_NAME.get(n);
  if (exact) return exact;
  let best: { kind: RoundKind; len: number } | null = null;
  for (const [alias, kind] of BY_NAME) {
    if (alias.length < 4) continue;
    if (new RegExp(`(^| )${alias.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}( |$)`).test(n) && (!best || alias.length > best.len)) {
      best = { kind, len: alias.length };
    }
  }
  return best?.kind ?? null;
}

/** The kind a name is exactly (a label or alias, ignoring case and punctuation); null when it only contains one. */
export function exactKindForName(name: string | null | undefined): RoundKind | null {
  return name ? (BY_NAME.get(norm(name)) ?? null) : null;
}

/** The catalog label a saved tag means, or the tag as typed when it is not in the catalog. */
export function canonicalRoundLabel(tag: string): string {
  return kindForName(tag)?.label ?? tag.trim();
}

/**
 * Round choices for a tag picker: the catalog first, then every tag in use
 * that is not a catalog name or alias, in the order given. Saved tags are
 * never rewritten, so an old "Team panel" tag still shows on its question.
 */
export function roundChoices(inUse: readonly string[]): string[] {
  const seen = new Set(ROUND_KIND_LABELS.map(norm));
  const extra: string[] = [];
  for (const t of inUse) {
    const v = t.trim();
    if (!v) continue;
    const n = norm(v);
    if (seen.has(n) || BY_NAME.has(n)) continue;
    seen.add(n);
    extra.push(v);
  }
  return [...ROUND_KIND_LABELS, ...extra];
}

/** Whether a question tagged `tag` belongs to rounds of this kind. */
export function tagMatchesKind(tag: string, kindKey: string): boolean {
  return kindForName(tag)?.key === kindKey;
}

export function kindsInGroup(group: RoundGroup): RoundKind[] {
  return ROUND_KINDS.filter((k) => k.group === group);
}
