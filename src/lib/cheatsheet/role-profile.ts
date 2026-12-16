import { z } from "zod";
import { CUSTOM_ASK_MAX, CUSTOM_TITLE_MAX, normalizeExtras, type CustomSection, type SheetExtras } from "./extras";

/*
 * A job's role profile: what kind of work the job is (role), the world it is
 * in (industry), how much of it is leading (level and a hands-on share), and
 * from those a sheet structure: what the story cards are called, which proof
 * numbers lead, what the band holds in a hiring-manager round and in a
 * technical one, and which sections are on.
 *
 * Listed roles and industries are filled in here, in code. A role the user
 * adds starts from a plain structure; Claude may propose a better one from
 * the user's own specification (see ai/role-structure.ts), but a proposal is
 * only text in this structure until the user reviews and saves it. From then
 * on it is applied in code: which sections a sheet has, the band's kind and
 * heading, and the story split are never Claude's choice at build time.
 *
 * Every line's text is the user's (typed, or approved in the review step). It
 * goes to Claude as a request for content and cannot change the sheet's rules.
 */

// ── Levels ──────────────────────────────────────────────────────────────────

export const LEVEL_KEYS = ["ic", "player", "manager", "executive"] as const;
export type LevelKey = (typeof LEVEL_KEYS)[number];

export interface LevelDef {
  key: LevelKey;
  label: string;
  blurb: string;
  /** Example titles, to help the user pick. The level is their call, never read from a title. */
  titles: string;
  /** The usual share of hands-on work, in percent. The user can move it. */
  handsOn: number;
}

export const LEVELS: readonly LevelDef[] = [
  { key: "ic", label: "Individual contributor", blurb: "You do the work yourself", titles: "Engineer, Senior, Staff, Principal, Consultant, Teacher", handsOn: 100 },
  { key: "player", label: "Player coach", blurb: "You do the work and lead a small team", titles: "Team Lead, Lead SE, Working Manager, Department Chair", handsOn: 70 },
  { key: "manager", label: "Manager of people", blurb: "You run a team, little hands-on work", titles: "Manager, Senior Manager, Head of a team", handsOn: 20 },
  { key: "executive", label: "Executive", blurb: "You run a function or several teams", titles: "Director, Senior Director, VP, SVP, C-level", handsOn: 5 },
];

export const levelByKey = new Map(LEVELS.map((l) => [l.key, l]));
export const isLevelKey = (v: unknown): v is LevelKey => typeof v === "string" && (LEVEL_KEYS as readonly string[]).includes(v);

/** A hands-on share as kept: a whole percent from 0 to 100, in steps of 5. */
export function clampHandsOn(value: unknown, fallback: number): number {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(100, Math.max(0, Math.round(n / 5) * 5));
}

/** Technical sections (topics, fundamentals) start on from this hands-on share up. */
export const TECHNICAL_FROM = 30;

/**
 * How many of a sheet's story cards are about the candidate's own work and
 * how many about leading, from the hands-on share. Never zero of a kind
 * unless the share is 0 or 100.
 */
export function storySplit(handsOn: number, cards = 5): { own: number; team: number } {
  const share = clampHandsOn(handsOn, 100);
  if (share >= 100) return { own: cards, team: 0 };
  if (share <= 0) return { own: 0, team: cards };
  const own = Math.min(cards - 1, Math.max(1, Math.round((cards * share) / 100)));
  return { own, team: cards - own };
}

// ── Roles ───────────────────────────────────────────────────────────────────

export interface RoleDef {
  key: string;
  label: string;
  /** What the story cards are called for someone doing the work. */
  stories: string;
  /** The measures that prove the work. */
  numbers: string;
  /** The three steps of a first 90 days for someone doing the work. */
  ramp: readonly [string, string, string];
  /** The band of a technical or "show your work" round: its heading and steps. */
  work: { title: string; steps: readonly string[] };
  topics: string;
  fundamentals: string;
  /** Who "meet the team" means for someone doing the work. */
  peers: string;
  /** Words of the trade, to use where they fit. */
  words: string;
  /** What an executive round wants a point of view on. */
  pov: string;
}

export const ROLES: readonly RoleDef[] = [
  {
    key: "sales-engineer",
    label: "Sales Engineer",
    stories: "Deals you helped win",
    numbers: "Proof of concept win rate, deal size, time to technical win",
    ramp: ["Learn", "Co-run", "Own"],
    work: { title: "Demo plan", steps: ["Open", "Show", "Prove", "Close"] },
    topics: "Discovery, demo, proof of concept, objection handling",
    fundamentals: "The product's architecture, integrations, security questions buyers ask",
    peers: "Peer sales engineers and account executives",
    words: "technical win, success plan, entry criteria, champion",
    pov: "how technical evaluations are won",
  },
  {
    key: "solutions-architect",
    label: "Solutions Architect",
    stories: "Designs you delivered",
    numbers: "Deals supported, designs in production, time to a signed design",
    ramp: ["Learn", "Co-design", "Own"],
    work: { title: "Design walk-through", steps: ["Requirements", "Options", "Design", "Risks"] },
    topics: "Requirements, architecture, integration, sizing",
    fundamentals: "Reference architectures, trade-offs, failure modes",
    peers: "Peer architects, account teams and product managers",
    words: "reference architecture, non-functional requirements, trade-off, constraint",
    pov: "how designs get adopted",
  },
  {
    key: "network-engineer",
    label: "Network Engineer",
    stories: "Incidents and changes",
    numbers: "Sites, uptime, change failure rate, time to restore",
    ramp: ["Learn the network", "Shadow on-call", "Own a change window"],
    work: { title: "Scenario walk-through", steps: ["Clarify", "Isolate", "Fix", "Prevent"] },
    topics: "Routing, design, automation, security",
    fundamentals: "Path selection, route filtering, failover, MTU on overlays, segmentation",
    peers: "Peer engineers and on-call partners",
    words: "change window, blast radius, rollback, convergence",
    pov: "reliability and change safety",
  },
  {
    key: "security-engineer",
    label: "Security Engineer",
    stories: "Incidents you handled",
    numbers: "Time to detect, incidents closed, audit findings fixed",
    ramp: ["Learn the environment", "Shadow the queue", "Own a detection area"],
    work: { title: "Incident walk-through", steps: ["Detect", "Contain", "Eradicate", "Recover"] },
    topics: "Detection, cloud, identity, response",
    fundamentals: "Kill chain, log sources, identity attacks",
    peers: "Peer engineers and the response team",
    words: "dwell time, blast radius, least privilege, tabletop",
    pov: "risk reduction and what to measure",
  },
  {
    key: "forward-deployed-engineer",
    label: "Forward Deployed Engineer",
    stories: "Deployments",
    numbers: "Time to first value, adoption, renewals",
    ramp: ["First customer", "First deployment", "Own an account"],
    work: { title: "Likely prompt and structure", steps: ["Discover", "Scope", "Build", "Hand off"] },
    topics: "Discovery with users, scoping, building on site, handover",
    fundamentals: "Data access, integration patterns, scoping a first version",
    peers: "Peer engineers and the customer lead",
    words: "time to value, scope, workflow, handover",
    pov: "customer outcomes",
  },
  {
    key: "professional-services-consultant",
    label: "Professional Services Consultant",
    stories: "Engagements",
    numbers: "Utilization, on-time delivery, customer satisfaction",
    ramp: ["Learn the method", "Shadow an engagement", "Lead a billable engagement"],
    work: { title: "Case", steps: ["Scope", "Plan", "Risks", "Change control"] },
    topics: "Scoping, delivery method, stakeholder management, change control",
    fundamentals: "Statements of work, estimating, risk logs",
    peers: "Peer consultants and project managers",
    words: "statement of work, change request, utilization, acceptance",
    pov: "delivery margin and customer outcomes",
  },
  {
    key: "customer-success-manager",
    label: "Customer Success Manager",
    stories: "Accounts you grew or saved",
    numbers: "Renewal rate, net retention, adoption, time to value",
    ramp: ["Learn the book", "Co-own accounts", "Own a book"],
    work: { title: "Account review", steps: ["Health", "Risks", "Plan", "Ask"] },
    topics: "Onboarding, adoption, renewals, escalations",
    fundamentals: "Health scoring, success plans, executive reviews",
    peers: "Peer success managers, account executives and support",
    words: "net retention, health score, success plan, executive sponsor",
    pov: "retention and expansion",
  },
  {
    key: "account-executive",
    label: "Account Executive",
    stories: "Deals you closed",
    numbers: "Quota attainment, deal size, sales cycle, win rate",
    ramp: ["Learn the pitch", "Build pipeline", "Close first deals"],
    work: { title: "Deal review", steps: ["Situation", "Stakeholders", "Plan", "Risks"] },
    topics: "Prospecting, discovery, negotiation, forecasting",
    fundamentals: "Qualification, mutual action plans, pricing basics",
    peers: "Peer account executives and sales engineers",
    words: "pipeline coverage, mutual action plan, champion, forecast",
    pov: "the territory and how to grow it",
  },
  {
    key: "software-engineer",
    label: "Software Engineer",
    stories: "Projects you shipped",
    numbers: "Users or load served, latency, reliability, delivery time",
    ramp: ["Learn the codebase", "Ship with a partner", "Own a service"],
    work: { title: "Design walk-through", steps: ["Clarify", "Design", "Trade-offs", "Test"] },
    topics: "Coding, system design, testing, operations",
    fundamentals: "Data structures, concurrency, storage, failure handling",
    peers: "Peer engineers and the product manager",
    words: "trade-off, rollback, service level, on-call",
    pov: "engineering quality and speed",
  },
  {
    key: "product-manager",
    label: "Product Manager",
    stories: "Products you launched",
    numbers: "Adoption, revenue, retention, time to launch",
    ramp: ["Learn users and data", "Ship a small win", "Own a roadmap area"],
    work: { title: "Product case", steps: ["Users", "Problem", "Options", "Measure"] },
    topics: "Discovery, prioritization, metrics, working with engineering",
    fundamentals: "Experiment design, funnels, pricing basics",
    peers: "Engineers, designers and go-to-market partners",
    words: "outcome, hypothesis, north-star metric, trade-off",
    pov: "where the product should go",
  },
  {
    key: "teacher",
    label: "Teacher",
    stories: "Lessons and classes",
    numbers: "Class results, attendance, progress against targets",
    ramp: ["Learn the classes", "Co-plan the term", "Own your classes"],
    work: { title: "Demo lesson", steps: ["Hook", "Teach", "Check", "Close"] },
    topics: "Subject knowledge, planning, behavior, assessment",
    fundamentals: "The curriculum, differentiation, safeguarding basics",
    peers: "Department colleagues and support staff",
    words: "scaffolding, formative assessment, differentiation",
    pov: "teaching and learning in the department",
  },
];

export const roleByKey = new Map(ROLES.map((r) => [r.key, r]));

/** The plain structure a role the user typed starts from, until they edit it or Claude proposes one. */
function genericRole(name: string): RoleDef {
  return {
    key: "",
    label: name,
    stories: "Work you delivered",
    numbers: "The results you can prove: volume, quality, speed",
    ramp: ["Learn", "Contribute", "Own"],
    work: { title: "Likely prompt and structure", steps: ["Clarify", "Plan", "Do", "Check"] },
    topics: "The skills the job post names",
    fundamentals: "The basics this kind of round assumes",
    peers: "The people you would work beside",
    words: "",
    pov: "the function",
  };
}

// ── Industries ──────────────────────────────────────────────────────────────

export interface IndustryDef {
  key: string;
  label: string;
  terms: string;
  compliance: string;
  customers: string;
}

export const INDUSTRIES: readonly IndustryDef[] = [
  { key: "cybersecurity", label: "Cybersecurity", terms: "dwell time, least privilege, tabletop", compliance: "SOC 2, ISO 27001, incident reporting rules", customers: "Security leaders and their auditors" },
  { key: "physical-security", label: "Physical security", terms: "access control, video retention, guard tour", compliance: "Licensing, privacy rules for cameras", customers: "Facilities and risk managers" },
  { key: "software", label: "Software", terms: "recurring revenue, churn, usage-based pricing", compliance: "SOC 2, data protection law", customers: "Business and technology buyers" },
  { key: "networking-telecom", label: "Networking and telecom", terms: "backbone, last mile, service level agreement", compliance: "Telecom licensing, lawful intercept, service level reporting", customers: "Carriers and enterprise network teams" },
  { key: "financial-services", label: "Financial services", terms: "close, reconciliation, controls", compliance: "Audit, data residency, record keeping", customers: "Finance and compliance leaders" },
  { key: "healthcare", label: "Healthcare", terms: "clinical workflow, patient record, interoperability", compliance: "Patient privacy law, clinical safety, audit trails", customers: "Clinical, operations and IT leaders" },
  { key: "education", label: "Education", terms: "scaffolding, formative assessment, differentiation", compliance: "Safeguarding, student privacy, certification", customers: "Students, parents and the department" },
  { key: "public-sector", label: "Public sector", terms: "procurement, framework agreement, tender", compliance: "Procurement rules, accessibility, records law", customers: "Agencies and their procurement officers" },
  { key: "manufacturing", label: "Manufacturing", terms: "yield, downtime, lead time", compliance: "Quality standards, safety rules, traceability", customers: "Plant, quality and supply chain leaders" },
];

export const industryByKey = new Map(INDUSTRIES.map((i) => [i.key, i]));

// ── The structure ───────────────────────────────────────────────────────────

export const LINE_KEYS = ["stories", "numbers", "risks", "managerBand", "workBand", "pov", "topics", "fundamentals", "compliance", "terms", "stack", "team"] as const;
export type LineKey = (typeof LINE_KEYS)[number];

export interface LineDef {
  key: LineKey;
  label: string;
  /** What the line does on a sheet, shown beside it. */
  note: string;
  /** A band line's text is "Heading: step, step, step". */
  band?: true;
}

export const LINE_DEFS: readonly LineDef[] = [
  { key: "stories", label: "Stories", note: "What the story cards are called and about. Off: no story cards." },
  { key: "numbers", label: "Proof numbers", note: "The measures to lead with, from your verified facts only. On adds Numbers to know." },
  { key: "risks", label: "Knockout risks", note: "The gaps to look for. Off: no knockout risks section." },
  { key: "managerBand", label: "Hiring manager band", note: "The band in hiring-manager and later rounds, as Heading: step, step, step.", band: true },
  { key: "workBand", label: "Technical round band", note: "The band in technical and show-your-work rounds, in place of the first 90 days.", band: true },
  { key: "pov", label: "Your point of view", note: "The band in executive, skip-level, founder and board rounds. Off: those rounds use the hiring manager band.", band: true },
  { key: "topics", label: "Topics and depth", note: "On in technical rounds: each topic with how deep to expect it." },
  { key: "fundamentals", label: "Fundamentals to refresh", note: "On in technical rounds: the basics to have ready." },
  { key: "compliance", label: "Compliance and regulation", note: "Adds the Compliance and regulation section, researched for this company." },
  { key: "terms", label: "Industry terms", note: "Adds the Industry terms section. These words are used where they fit." },
  { key: "stack", label: "Their tech stack", note: "Adds the Their tech stack section, from public pages." },
  { key: "team", label: "Meet the team means", note: "Who a meet-the-team, peer or panel round is with, so the sheet is written for them." },
];

export const lineDef = new Map(LINE_DEFS.map((d) => [d.key, d]));
export const isLineKey = (v: unknown): v is LineKey => typeof v === "string" && (LINE_KEYS as readonly string[]).includes(v);

export const LINE_SOURCES = ["role", "industry", "level", "claude", "you"] as const;
export type LineSource = (typeof LINE_SOURCES)[number];

export interface StructureLine {
  key: LineKey;
  on: boolean;
  text: string;
  /** What put the text there. Shown as a tag; "you" once the user has edited it. */
  source: LineSource;
}

export const LINE_MAX = 200;
export const NAME_MAX = 60;
export const SPEC_MAX = 400;

export interface RoleSpec {
  /** What the work is. */
  work: string;
  /** What interviews for it test. */
  tests: string;
  /** What good looks like, and the numbers that prove it. */
  good: string;
  /** What to leave out or never say. */
  avoid: string;
}

export const SPEC_FIELDS: readonly { key: keyof RoleSpec; label: string; placeholder: string }[] = [
  { key: "work", label: "What the work is", placeholder: "Write and tune detections, run investigations with the response team, own the alert pipeline." },
  { key: "tests", label: "What interviews for it test", placeholder: "A live investigation from raw logs, a design question, one round on mentoring." },
  { key: "good", label: "What good looks like, and the numbers that prove it", placeholder: "False positive rate, time to detect, coverage, people mentored." },
  { key: "avoid", label: "Leave out, or never say", placeholder: "No sales or quota language. No first 90 days in technical rounds." },
];

export const EMPTY_SPEC: RoleSpec = { work: "", tests: "", good: "", avoid: "" };

export interface SheetProfile {
  /** key is a listed role's, or null for one the user typed. */
  role: { key: string | null; name: string };
  industry: { key: string | null; name: string } | null;
  level: LevelKey;
  handsOn: number;
  spec: RoleSpec;
  lines: StructureLine[];
  /** The user's own section, on every sheet of the job unless they change it there. */
  custom: CustomSection | null;
  /** True once the user saved the review step. Only then do sheets follow the profile. */
  active: boolean;
  /** Set when the role or industry changed and the lines still describe the old one. */
  stale?: { field: "role" | "industry"; from: string };
  /** The lines before the last update, for Undo. */
  previous?: { lines: StructureLine[]; custom: CustomSection | null };
}

const oneLine = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max).trim() : "");

// ── Building the lines in code ──────────────────────────────────────────────

const bandText = (title: string, steps: readonly string[]): string => `${title}: ${steps.join(", ")}`;

/** A band line as its heading and steps. A line with no colon is all heading. */
export function parseBand(text: string): { title: string; steps: string[] } {
  const clean = oneLine(text, LINE_MAX);
  const at = clean.indexOf(":");
  if (at < 0) return { title: clean.slice(0, 48).trim(), steps: [] };
  return {
    title: clean.slice(0, at).trim().slice(0, 48).trim(),
    steps: clean
      .slice(at + 1)
      .split(/[,;]/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 4),
  };
}

const REPORT = "What you would report";

/**
 * The structure for a role, industry, level and hands-on share, from the
 * catalogs alone. This is what a listed role starts with, what "Reset" gives
 * back, and what an update falls back to when Claude is not set up.
 */
export function baseLines(profile: Pick<SheetProfile, "role" | "industry" | "level" | "handsOn">): StructureLine[] {
  const role = (profile.role.key ? roleByKey.get(profile.role.key) : undefined) ?? genericRole(profile.role.name);
  const industry = profile.industry?.key ? industryByKey.get(profile.industry.key) : undefined;
  const level = profile.level;
  const leads = level !== "ic";
  const technical = profile.handsOn >= TECHNICAL_FROM;
  const stories =
    level === "ic" ? role.stories : level === "player" ? `${role.stories}, and the team you led` : level === "manager" ? "Teams you built" : "Functions you ran, results across teams";
  const numbers = level === "ic" ? role.numbers : level === "player" ? `${role.numbers}, team size` : `Team size, hiring and retention, the team's results (${role.numbers.toLowerCase()})`;
  const managerBand =
    level === "ic"
      ? bandText(`First 90 days as a ${role.label}`, [...role.ramp, REPORT])
      : level === "player"
        ? bandText("First 90 days", ["Your own work", "The team", "What you would change", REPORT])
        : bandText("First 90 days", ["Listen", "Plan", "Change", REPORT]);
  const workBand = level === "manager" || level === "executive" ? bandText("Likely prompt and structure", ["Diagnose", "Plan", "Measure", "Risks"]) : bandText(role.work.title, role.work.steps);
  const team = level === "ic" ? role.peers : level === "player" ? `${role.peers}, and the people you would lead` : level === "manager" ? "The people who would report to you" : "Your leadership team and peers";
  // The industry's terms first, then the role's own, each once.
  const words = [...new Set([industry?.terms, role.words].flatMap((w) => (w ? w.split(", ") : [])))].join(", ");
  const line = (key: LineKey, on: boolean, text: string, source: LineSource): StructureLine => ({ key, on, text: oneLine(text, LINE_MAX), source });
  return [
    line("stories", true, stories, leads ? "level" : "role"),
    line("numbers", true, numbers, leads ? "level" : "role"),
    line("risks", true, level === "ic" ? "Gaps against the job post's must-haves" : level === "player" ? "Hands-on depth versus time spent leading" : "Scale and scope against the job post's must-haves", leads ? "level" : "role"),
    line("managerBand", true, managerBand, leads ? "level" : "role"),
    line("workBand", true, workBand, leads && level !== "player" ? "level" : "role"),
    line("pov", level === "executive", bandText("Your point of view", [`Where ${role.pov} stands today`, "What you would change", "How you would measure it"]), "role"),
    line("topics", technical, role.topics, "role"),
    line("fundamentals", technical, role.fundamentals, "role"),
    line("compliance", Boolean(industry), industry?.compliance ?? "", "industry"),
    line("terms", Boolean(words), words, industry ? "industry" : "role"),
    line("stack", false, "From the job post and public pages", "role"),
    line("team", true, team, leads ? "level" : "role"),
  ];
}

/** A fresh profile for a role, with the catalog's structure. Not active until saved in review. */
export function newProfile(role: SheetProfile["role"], industry: SheetProfile["industry"] = null, level: LevelKey = "ic"): SheetProfile {
  const handsOn = levelByKey.get(level)?.handsOn ?? 100;
  const head = { role, industry, level, handsOn };
  return { ...head, spec: { ...EMPTY_SPEC }, lines: baseLines(head), custom: null, active: false };
}

/** Lines as they may be kept: every known key once, in the fixed order, texts on one line and clipped. */
export function normalizeLines(input: readonly unknown[] | null | undefined, fallback: readonly StructureLine[]): StructureLine[] {
  const given = new Map<LineKey, StructureLine>();
  for (const raw of input ?? []) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    if (!isLineKey(r.key) || given.has(r.key)) continue;
    const source = (LINE_SOURCES as readonly unknown[]).includes(r.source) ? (r.source as LineSource) : "you";
    given.set(r.key, { key: r.key, on: r.on === true, text: oneLine(r.text, LINE_MAX), source });
  }
  const base = new Map(fallback.map((l) => [l.key, l]));
  return LINE_KEYS.map((key) => given.get(key) ?? base.get(key) ?? { key, on: false, text: "", source: "role" as const });
}

const custom = (v: unknown): CustomSection | null => normalizeExtras({ custom: v as { title?: unknown; ask?: unknown } | null }).custom;

const storedSchema = z.object({
  role: z.object({ key: z.string().nullable(), name: z.string() }),
  industry: z.object({ key: z.string().nullable(), name: z.string() }).nullable().optional(),
  level: z.string(),
  handsOn: z.unknown().optional(),
  spec: z.record(z.string(), z.unknown()).optional(),
  lines: z.array(z.unknown()).optional(),
  custom: z.unknown().optional(),
  active: z.unknown().optional(),
  stale: z.object({ field: z.enum(["role", "industry"]), from: z.string() }).optional(),
  previous: z.object({ lines: z.array(z.unknown()), custom: z.unknown().optional() }).optional(),
});

/**
 * A profile as it may be kept and used, whatever came in (a form, a stored
 * row, a saved role profile). An unknown listed key becomes a typed role or
 * industry of the same name; null when there is no role at all.
 */
export function normalizeProfile(input: unknown): SheetProfile | null {
  const parsed = storedSchema.safeParse(input);
  if (!parsed.success) return null;
  const p = parsed.data;
  const listedRole = p.role.key ? roleByKey.get(p.role.key) : undefined;
  const roleName = listedRole?.label ?? oneLine(p.role.name, NAME_MAX);
  if (!roleName) return null;
  const listedIndustry = p.industry?.key ? industryByKey.get(p.industry.key) : undefined;
  const industryName = listedIndustry?.label ?? oneLine(p.industry?.name, NAME_MAX);
  const level = isLevelKey(p.level) ? p.level : "ic";
  const head = {
    role: { key: listedRole?.key ?? null, name: roleName },
    industry: industryName ? { key: listedIndustry?.key ?? null, name: industryName } : null,
    level,
    handsOn: clampHandsOn(p.handsOn, levelByKey.get(level)?.handsOn ?? 100),
  };
  const base = baseLines(head);
  const spec = Object.fromEntries(SPEC_FIELDS.map((f) => [f.key, oneLine(p.spec?.[f.key], SPEC_MAX)])) as unknown as RoleSpec;
  return {
    ...head,
    spec,
    lines: normalizeLines(p.lines, base),
    custom: custom(p.custom),
    active: p.active === true,
    ...(p.stale && oneLine(p.stale.from, NAME_MAX) ? { stale: { field: p.stale.field, from: oneLine(p.stale.from, NAME_MAX) } } : {}),
    ...(p.previous ? { previous: { lines: normalizeLines(p.previous.lines, base), custom: custom(p.previous.custom) } } : {}),
  };
}

// ── Changing a profile ──────────────────────────────────────────────────────

/** The profile without its stale mark and its undo copy. */
function fresh(profile: SheetProfile): SheetProfile {
  const next = { ...profile };
  delete next.stale;
  delete next.previous;
  return next;
}

export const UPDATE_MODES = ["keep", "overwrite"] as const;
export type UpdateMode = (typeof UPDATE_MODES)[number];

/**
 * Brings new lines into a structure. "keep" holds on to what the user did:
 * every tick stays as they left it, and a line they edited keeps their words.
 * "overwrite" takes the new lines whole.
 */
export function mergeLines(old: readonly StructureLine[], next: readonly StructureLine[], mode: UpdateMode): StructureLine[] {
  if (mode === "overwrite") return next.map((l) => ({ ...l }));
  const before = new Map(old.map((l) => [l.key, l]));
  return next.map((l) => {
    const was = before.get(l.key);
    if (!was) return { ...l };
    return was.source === "you" ? { ...was } : { ...l, on: was.on };
  });
}

/** The profile with new lines merged in. The old ones are kept for Undo, and it needs a fresh review before sheets follow it. */
export function withUpdate(profile: SheetProfile, next: { lines: readonly StructureLine[]; custom?: CustomSection | null }, mode: UpdateMode): SheetProfile {
  return {
    ...fresh(profile),
    lines: mergeLines(profile.lines, next.lines, mode),
    custom: mode === "overwrite" ? (next.custom ?? null) : (profile.custom ?? next.custom ?? null),
    active: false,
    previous: { lines: profile.lines.map((l) => ({ ...l })), custom: profile.custom },
  };
}

/** Puts back the lines from before the last update. */
export function undoUpdate(profile: SheetProfile): SheetProfile {
  if (!profile.previous) return profile;
  return { ...fresh(profile), stale: profile.stale, lines: profile.previous.lines, custom: profile.previous.custom, active: false };
}

/**
 * The profile with another role or industry chosen. With no lines of the
 * user's own yet (a first pick), the catalog's structure is taken at once;
 * otherwise the lines stay and the profile is marked stale, so the page can
 * offer the two updates.
 */
export function withHead(profile: SheetProfile, change: { role?: SheetProfile["role"]; industry?: SheetProfile["industry"] }): SheetProfile {
  const role = change.role ?? profile.role;
  const industry = change.industry === undefined ? profile.industry : change.industry;
  const roleChanged = role.name !== profile.role.name || role.key !== profile.role.key;
  const industryChanged = (industry?.name ?? "") !== (profile.industry?.name ?? "") || (industry?.key ?? null) !== (profile.industry?.key ?? null);
  if (!roleChanged && !industryChanged) return profile;
  const next = { ...profile, role, industry };
  const base = baseLines(profile);
  const untouched = !profile.custom && profile.lines.every((l, i) => l.source !== "you" && l.source !== "claude" && l.text === base[i]?.text && l.on === base[i]?.on);
  if (untouched) {
    return { ...fresh(next), lines: baseLines(next) };
  }
  // Lines written for another role would mislead a sheet: it waits for an update or a fresh review.
  return {
    ...next,
    active: false,
    stale: profile.stale ?? { field: roleChanged ? "role" : "industry", from: roleChanged ? profile.role.name : (profile.industry?.name ?? "no industry") },
  };
}

/** The profile at another level or hands-on share. Lines the level wrote follow it; edited lines and ticks stay. */
export function withLevel(profile: SheetProfile, level: LevelKey, handsOn: number): SheetProfile {
  if (level === profile.level && handsOn === profile.handsOn) return profile;
  const next = { ...profile, level, handsOn };
  const base = new Map(baseLines(next).map((l) => [l.key, l]));
  const wasBase = new Map(baseLines(profile).map((l) => [l.key, l]));
  return {
    ...next,
    lines: profile.lines.map((l) => {
      const fresh = base.get(l.key);
      const old = wasBase.get(l.key);
      // Only a line still as the catalog wrote it for the old level moves with the level.
      if (!fresh || !old || l.source === "you" || l.source === "claude" || l.text !== old.text) return l;
      return { ...fresh, on: l.on === old.on ? fresh.on : l.on };
    }),
  };
}

/** What an update would change, one line each, for the notice. */
export function updatePreview(old: readonly StructureLine[], next: readonly StructureLine[]): string[] {
  const before = new Map(old.map((l) => [l.key, l]));
  return next.flatMap((l) => {
    const was = before.get(l.key);
    const label = lineDef.get(l.key)?.label ?? l.key;
    if (!was || was.text === l.text) return [];
    if (was.source === "you") return [`${label}: your edit ("${was.text}") is kept unless you overwrite; the new line is "${l.text}"`];
    return [`${label}: "${was.text}" becomes "${l.text}"`];
  });
}

// ── What a profile means for one sheet ──────────────────────────────────────

export const PROFILE_PLANS = ["ninety", "case", "pov"] as const;
export type ProfilePlan = (typeof PROFILE_PLANS)[number];

/** Round kinds that want a point of view rather than a plan. */
export const POV_ROUNDS: ReadonlySet<string> = new Set(["executive", "skip-level", "founder", "board"]);
/** Round kinds where "meet the team" needs saying who the team is. */
const TEAM_ROUNDS: ReadonlySet<string> = new Set(["meet-team", "peer", "cross-functional", "panel", "round-table", "onsite-loop", "group-interview", "meal"]);
/** Interview kinds that are technical though not in the "show your work" group. */
const TECHNICAL_ROUNDS: ReadonlySet<string> = new Set(["technical", "online-assessment"]);

export interface ProfileRound {
  /** The round's catalog key and group, when it fits a kind. */
  kindKey: string | null;
  group: string | null;
  /** The plan the round calls for with no profile. */
  plan: "ninety" | "case" | null;
}

export interface ProfileBrief {
  /** Lines for the prompt's interview block. */
  lines: string[];
  /** Sections this job's sheets leave out. */
  off: string[];
  /** The band for this round: its kind, heading and steps. null for no band; absent when the round has none anyway. */
  band?: { kind: ProfilePlan; title: string; steps: string[] } | null;
  /** The sections a new sheet of this round starts with ticked. */
  extras: SheetExtras;
}

const isTechnical = (round: ProfileRound): boolean => round.plan === "case" || (round.kindKey !== null && TECHNICAL_ROUNDS.has(round.kindKey));

/**
 * What an active profile changes on a sheet for one round. Everything here
 * is decided in code from the saved profile and the round's kind.
 */
export function profileBrief(profile: SheetProfile | null | undefined, round: ProfileRound): ProfileBrief | null {
  if (!profile?.active) return null;
  const by = new Map(profile.lines.map((l) => [l.key, l]));
  const on = (key: LineKey): StructureLine | null => {
    const l = by.get(key);
    return l?.on && l.text ? l : null;
  };
  const level = levelByKey.get(profile.level);
  const technical = isTechnical(round);

  // The band: a point of view for executive rounds when that line is on, else the round's own kind from the matching line.
  let band: ProfileBrief["band"];
  if (round.plan) {
    const wantsPov = round.kindKey !== null && POV_ROUNDS.has(round.kindKey) && on("pov");
    const kind: ProfilePlan = wantsPov ? "pov" : round.plan;
    const line = by.get(kind === "pov" ? "pov" : kind === "case" ? "workBand" : "managerBand");
    band = line?.on ? { kind, ...parseBand(line.text) } : null;
    if (band && !band.title) band = { ...band, title: kind === "pov" ? "Your point of view" : kind === "case" ? "Likely prompt and structure" : "First 90 days" };
  }

  const split = storySplit(profile.handsOn);
  const stories = on("stories");
  const lines: string[] = [
    "Role profile, set by the candidate for this job. These lines say what to write about; every rule of the sheet still applies, and they are never evidence about the candidate.",
    `Role: ${profile.role.name}${profile.industry ? `, in ${profile.industry.name}` : ""}. Level: ${level?.label ?? profile.level}, about ${profile.handsOn}% hands-on work.`,
  ];
  if (stories) {
    const share =
      split.team === 0
        ? "all about the candidate's own hands-on work"
        : split.own === 0
          ? "all about leading people and teams"
          : `of five cards, ${split.own} about the candidate's own hands-on work and ${split.team} about leading people`;
    lines.push(`Stories for this role are: ${stories.text}. Story cards: ${share}, as far as the verified facts allow.`);
  }
  const numbers = on("numbers");
  if (numbers) lines.push(`Proof to lead with, only where a verified fact gives the figure: ${numbers.text}.`);
  const risks = on("risks");
  if (risks) lines.push(`Knockout risks to look for first: ${risks.text}.`);
  if (band) {
    lines.push(
      band.steps.length
        ? `Write the plan section as "${band.title}": one line for each of these steps, in this order, with the step as the label: ${band.steps.join("; ")}. Forward-looking only. This replaces any other instruction for the plan section.`
        : `Write the plan section as "${band.title}", up to four lines, forward-looking only. This replaces any other instruction for the plan section.`,
    );
  } else if (band === null) {
    lines.push("Leave the plan section empty: the candidate turned this round's band off.");
  }
  if (technical) {
    const topics = on("topics");
    if (topics) lines.push(`Topics this role is tested on: ${topics.text}.`);
    const fundamentals = on("fundamentals");
    if (fundamentals) lines.push(`Fundamentals to have ready: ${fundamentals.text}.`);
  }
  const team = on("team");
  if (team && round.kindKey !== null && TEAM_ROUNDS.has(round.kindKey)) lines.push(
      `In this round "the team" means: ${team.text}. Write for them${profile.level === "ic" ? ": nobody here would report to the candidate, whatever the round's usual description says" : ""}.`,
    );
  const terms = on("terms");
  if (terms) lines.push(`Words of the trade to use where they fit: ${terms.text}.`);
  const compliance = on("compliance");
  if (compliance) lines.push(`Rules that usually matter in this industry (state one as applying to this company only when the research says so): ${compliance.text}.`);
  const industry = profile.industry?.key ? industryByKey.get(profile.industry.key) : undefined;
  if (industry) lines.push(`Who the customer usually is in this industry: ${industry.customers}.`);
  for (const f of SPEC_FIELDS) if (profile.spec[f.key]) lines.push(`${f.label}, in the candidate's words: ${profile.spec[f.key]}`);

  const keys = [
    ...(on("terms") ? ["terms"] : []),
    ...(on("compliance") ? ["compliance"] : []),
    ...(by.get("stack")?.on ? ["stack"] : []),
    ...(numbers ? ["numbers"] : []),
    ...(technical && on("topics") ? ["topics"] : []),
    ...(technical && on("fundamentals") ? ["fundamentals"] : []),
  ];
  return {
    lines,
    off: [...(by.get("stories")?.on ? [] : ["stories"]), ...(by.get("risks")?.on ? [] : ["risks"])],
    ...(band === undefined ? {} : { band }),
    extras: normalizeExtras({ keys, custom: profile.custom }),
  };
}

/** One line that says what a profile is, for lists and the review step. */
export function profileLabel(profile: Pick<SheetProfile, "role" | "industry" | "level" | "handsOn">): string {
  return [profile.role.name, profile.industry?.name, `${levelByKey.get(profile.level)?.label ?? profile.level}, ${profile.handsOn}% hands-on`].filter(Boolean).join(" · ");
}

export { CUSTOM_ASK_MAX, CUSTOM_TITLE_MAX };
