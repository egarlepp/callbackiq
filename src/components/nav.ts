import {
  BarChart3,
  BookOpen,
  Briefcase,
  Building2,
  CalendarPlus,
  ClipboardCheck,
  FileText,
  Layers,
  Lightbulb,
  Mail,
  Map as MapIcon,
  MessageCircleQuestion,
  MessagesSquare,
  Mic,
  Settings,
  Star,
  Tags,
  Target,
  Upload,
  UserRound,
  Users,
  type LucideIcon,
} from "lucide-react";

/*
 * The main navigation, left to right, in the order you work: run the search
 * (Jobs), get through each round (Interviews), build up the questions you are
 * asked, practice, then see how it is going. Your Profile, Settings and the
 * Guide live in the photo menu at the right of the header (USER_MENU). Plain
 * links sit on the bar; groups open a menu of sections. Add new pages here.
 */

export interface NavLink {
  href: string;
  label: string;
  /** One line under the label in a group's menu. */
  hint?: string;
  /** Shown to the left of the label in menus. */
  icon?: LucideIcon;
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
          { href: "/companies", label: "Companies", hint: "Each company: its jobs, its people and a research brief", icon: Building2 },
          { href: "/jobs", label: "Jobs", hint: "Each role: stage, rounds, documents and debriefs", icon: Briefcase },
          { href: "/roles", label: "Roles", hint: "The kinds of job you go for: their question categories, coverage and sheet structure", icon: Users },
          { href: "/targeting", label: "Job descriptions", hint: "What each posting asks for, matched to your stories", icon: Target },
          { href: "/jobs/calendar", label: "Calendar invites", hint: "Add interviews from your Google or Outlook calendar", icon: CalendarPlus },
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
          { href: "/cheat-sheets", label: "Cheat sheets", hint: "One page per interview, to read before the call", icon: FileText },
          { href: "/questions-to-ask", label: "Questions to ask", hint: "What you ask them back, by stage, interviewer and company", icon: MessagesSquare },
        ],
      },
      {
        title: "After the call",
        items: [
          { href: "/import", label: "Imports", hint: "Transcripts, notes and recordings: bring one in, or pick up the next step on one", icon: Upload, also: ["/sources"] },
          { href: "/thank-you-notes", label: "Thank-you notes", hint: "Every note by interview: drafted or sent", icon: Mail },
          { href: "/lessons", label: "Lessons learned", hint: "What past interviews taught you, shown on every job", icon: Lightbulb },
        ],
      },
    ],
  },
  {
    label: "Questions",
    sections: [
      {
        items: [
          { href: "/questions", label: "Question bank", hint: "Every question you were asked, by company, round and interviewer", icon: MessageCircleQuestion },
          { href: "/questions/categories", label: "Categories", hint: "Your list of what each question tests: hiring, coaching, demos…", icon: Tags },
        ],
      },
    ],
  },
  {
    label: "Practice",
    sections: [
      {
        items: [
          { href: "/practice", label: "Practice out loud", hint: "One question at a time, scored straight away", icon: Mic },
          { href: "/mock", label: "Mock interview", hint: "A full interview with follow-ups, then a debrief", icon: Users },
          { href: "/library/drill", label: "Drill", hint: "Flashcards of your best answers", icon: Layers },
          { href: "/library", label: "My best answers", hint: "Your verified answer to each question", icon: Star },
        ],
      },
    ],
  },
  {
    label: "Insights",
    sections: [
      {
        items: [
          { href: "/progress", label: "Progress", hint: "Score and delivery trends", icon: BarChart3 },
          { href: "/stories", label: "Story map", hint: "Which of your stories cover which competency", icon: MapIcon },
          { href: "/grading", label: "Grading", hint: "Grade answers and check the scorer agrees", icon: ClipboardCheck },
        ],
      },
    ],
  },
];

/** The menu under your photo at the right of the header. Lock sits at its foot. */
export const USER_MENU: readonly NavLink[] = [
  { href: "/profile", label: "Profile", hint: "Your photo, facts, proof points and imports", icon: UserRound },
  { href: "/settings", label: "Settings", hint: "Claude key, speech, calendar feeds, backup", icon: Settings },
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
