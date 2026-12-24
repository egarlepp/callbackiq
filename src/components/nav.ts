import {
  BarChart3,
  BookOpen,
  Briefcase,
  Building2,
  CalendarPlus,
  FileText,
  Gift,
  Layers,
  Lightbulb,
  Mail,
  Map as MapIcon,
  MessageCircleQuestion,
  MessagesSquare,
  Mic,
  ScanSearch,
  ScrollText,
  Settings,
  Star,
  Tags,
  TrendingUp,
  Upload,
  UserRound,
  Users,
  type LucideIcon,
  Ruler,
} from "lucide-react";

/*
 * The main navigation, left to right, in the order you work: run the search
 * (Jobs), get through each round (Interviews), build up the questions you are
 * asked and your answers to them, calibrate (are your stories covered, are the
 * scores fair), then practice and watch how it is going. Inside
 * each menu the items follow the same working order, and each hint fits on
 * one line of the menu. Your Profile, Settings and the Guide live in the photo
 * menu at the right of the header (USER_MENU). Plain links sit on the bar;
 * groups open a menu of sections. Add new pages here.
 */

/** The loop's three kinds of work, as Home and the job page name them. */
export type NavP = "prepare" | "practice" | "prove";

export const NAV_P_LABELS: Record<NavP, string> = { prepare: "Prepare", practice: "Practice", prove: "Prove" };

export interface NavLink {
  href: string;
  label: string;
  /** One line under the label in a group's menu. */
  hint?: string;
  /** Shown to the left of the label in menus. */
  icon?: LucideIcon;
  /** Which of the 3Ps the page serves (Prepare, Practice, Prove): it colors the menu icon. */
  p?: NavP;
  /** Other paths that belong to this page, such as a second tab with its own address. */
  also?: readonly string[];
}

export interface NavSection {
  /** A small heading over the section's links; none for a menu of one section. */
  title?: string;
  items: readonly NavLink[];
}

export interface NavGroup {
  label: string;
  sections: readonly NavSection[];
}

export type NavEntry = NavLink | NavGroup;

export const NAV: readonly NavEntry[] = [
  { href: "/", label: "Home" },
  {
    label: "Jobs",
    sections: [
      {
        title: "Your search",
        items: [
          { p: "prepare", href: "/jobs", label: "Jobs", hint: "Each job's stage and how well you fit", icon: Briefcase, also: ["/targeting"] },
          { p: "prepare", href: "/companies", label: "Companies", hint: "Their jobs, their people, a research brief", icon: Building2 },
          { p: "prepare", href: "/jobs/calendar", label: "Calendar invites", hint: "Turn calendar invites into interviews", icon: CalendarPlus },
          { p: "prepare", href: "/jobs/offers", label: "Offers", hint: "Compare them, answer in time, negotiate", icon: Gift },
        ],
      },
      {
        title: "Set up once",
        items: [
          { p: "prepare", href: "/roles", label: "Roles", hint: "Job types and their question categories", icon: Users },
        ],
      },
    ],
  },
  {
    label: "Interviews",
    sections: [
      {
        title: "Before the call",
        items: [
          { p: "prepare", href: "/questions-to-ask", label: "Questions to ask", hint: "What you ask them, by stage and person", icon: MessagesSquare },
          { p: "prepare", href: "/cheat-sheets", label: "Cheat sheets", hint: "One page to read before each call", icon: FileText },
        ],
      },
      {
        title: "After the call",
        items: [
          { p: "prove", href: "/import", label: "Imports", hint: "Bring in a transcript, notes or recording", icon: Upload, also: ["/sources"] },
          { p: "prove", href: "/thank-you-notes", label: "Thank-you notes", hint: "Drafted and sent, by interview", icon: Mail },
          { p: "prove", href: "/lessons", label: "Lessons learned", hint: "What each interview taught you", icon: Lightbulb },
        ],
      },
    ],
  },
  {
    label: "Questions",
    sections: [
      {
        title: "What they ask",
        items: [
          { p: "prepare", href: "/questions", label: "Question bank", hint: "Every question asked, by company", icon: MessageCircleQuestion },
          { p: "prepare", href: "/questions/categories", label: "Categories", hint: "What each question tests", icon: Tags },
          { p: "prepare", href: "/patterns", label: "Patterns", hint: "What each interviewer and round asks", icon: ScanSearch },
        ],
      },
      {
        title: "What you answer",
        items: [
          { p: "prepare", href: "/library", label: "My best answers", hint: "Your verified answer to each question", icon: Star },
          { p: "prepare", href: "/stories/library", label: "Stories", hint: "The events your answers tell, as STAR", icon: ScrollText },
        ],
      },
    ],
  },
  {
    label: "Calibrate",
    sections: [
      {
        title: "Where you stand",
        items: [
          { p: "prepare", href: "/stories", label: "Story map", hint: "Which stories cover which competency", icon: MapIcon },
          { p: "prove", href: "/next-round", label: "Next round", hint: "What the rounds you passed had in common", icon: TrendingUp },
        ],
      },
      {
        title: "Trust the scores",
        items: [
          { p: "prepare", href: "/rubrics", label: "Scoring", hint: "Rubrics, then review, then check the AI", icon: Ruler, also: ["/grading"] },
        ],
      },
    ],
  },
  {
    label: "Practice",
    sections: [
      {
        title: "Easiest first",
        items: [
          { p: "practice", href: "/library/drill", label: "Drill", hint: "Flashcards of your best answers", icon: Layers },
          { p: "practice", href: "/practice", label: "Practice out loud", hint: "One question, scored straight away", icon: Mic },
          { p: "practice", href: "/mock", label: "Mock interview", hint: "A full interview with follow-ups", icon: Users },
        ],
      },
      {
        title: "How it's going",
        items: [
          { p: "practice", href: "/progress", label: "Progress", hint: "Score and delivery over time", icon: BarChart3 },
        ],
      },
    ],
  },
];

/** The menu under your photo at the right of the header. Lock sits at its foot. */
export const USER_MENU: readonly NavLink[] = [
  { href: "/profile", label: "Profile", hint: "Your photo, facts, proof points and imports", icon: UserRound },
  { href: "/settings", label: "Settings", hint: "AI services, speech, calendar feeds, backup", icon: Settings },
  { href: "/guide", label: "Guide", hint: "Setup, and the order to work in", icon: BookOpen },
];

export function isGroup(entry: NavEntry): entry is NavGroup {
  return "sections" in entry;
}

/** A group's links, in menu order. */
export function groupLinks(group: NavGroup): NavLink[] {
  return group.sections.flatMap((s) => [...s.items]);
}

/** Every page in the bar's navigation, flattened. */
export function navLinks(nav: readonly NavEntry[] = NAV): NavLink[] {
  return nav.flatMap((e) => (isGroup(e) ? groupLinks(e) : [e]));
}

/** Every page reachable from the header: the bar and the photo menu. */
export function headerLinks(): NavLink[] {
  return [...navLinks(), ...USER_MENU];
}

/**
 * The link the current path belongs to. The longest matching href wins, so
 * /library/drill belongs to Drill, not My best answers.
 */
export function activeHref(pathname: string, links: readonly NavLink[] = headerLinks()): string | null {
  let best: string | null = null;
  let bestLength = -1;
  for (const { href, also = [] } of links) {
    for (const path of [href, ...also]) {
      const match = path === "/" ? pathname === "/" : pathname === path || pathname.startsWith(`${path}/`);
      if (match && path.length > bestLength) {
        best = href;
        bestLength = path.length;
      }
    }
  }
  return best;
}

/** One step of the menu trail: the menu a page sits in, then the page itself. */
export interface NavCrumb {
  label: string;
  href?: string;
  /** A menu name on the bar, not a page: shown, not linked. */
  menu?: boolean;
}

/**
 * Where the current page sits in the header's menus: Interviews › Imports, Questions › My best
 * answers. A page whose menu has the same name as the page (Jobs › Jobs) shows once. Pages under
 * the photo menu (Profile, Settings, Guide) show just their own name; Home and pages outside the
 * menus (unlock, setup) have no trail.
 */
export function navTrail(pathname: string): NavCrumb[] {
  const href = activeHref(pathname);
  if (!href || href === "/") return [];
  for (const entry of NAV) {
    if (!isGroup(entry)) continue;
    const link = groupLinks(entry).find((l) => l.href === href);
    if (!link) continue;
    return link.label === entry.label
      ? [{ label: link.label, href: link.href }]
      : [{ label: entry.label, menu: true }, { label: link.label, href: link.href }];
  }
  const own = headerLinks().find((l) => l.href === href);
  return own ? [{ label: own.label, href: own.href }] : [];
}
