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
  Upload,
  UserRound,
  Users,
  type LucideIcon,
} from "lucide-react";

/*
 * The main navigation, left to right, in the order you work: run the search
 * (Jobs), get through each round (Interviews), build up the questions you are
 * asked and your answers to them, practice, then see how it is going. Inside
 * each menu the items follow the same working order, and each hint fits on
 * one line of the menu. Your Profile, Settings and the Guide live in the photo
 * menu at the right of the header (USER_MENU). Plain links sit on the bar;
 * groups open a menu of sections. Add new pages here.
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
          { href: "/jobs", label: "Jobs", hint: "Each job's stage, and how well you fit", icon: Briefcase, also: ["/targeting"] },
          { href: "/companies", label: "Companies", hint: "Their jobs, their people, a research brief", icon: Building2 },
          { href: "/jobs/calendar", label: "Calendar invites", hint: "Turn calendar invites into interviews", icon: CalendarPlus },
        ],
      },
      {
        title: "Set up once",
        items: [
          { href: "/roles", label: "Roles", hint: "Job types and their question categories", icon: Users },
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
          { href: "/questions-to-ask", label: "Questions to ask", hint: "What you ask them, by stage and person", icon: MessagesSquare },
          { href: "/cheat-sheets", label: "Cheat sheets", hint: "One page to read before each call", icon: FileText },
        ],
      },
      {
        title: "After the call",
        items: [
          { href: "/import", label: "Imports", hint: "Bring in a transcript, notes or recording", icon: Upload, also: ["/sources"] },
          { href: "/thank-you-notes", label: "Thank-you notes", hint: "Drafted and sent, by interview", icon: Mail },
          { href: "/lessons", label: "Lessons learned", hint: "What each interview taught you", icon: Lightbulb },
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
          { href: "/questions", label: "Question bank", hint: "Every question asked, by company", icon: MessageCircleQuestion },
          { href: "/questions/categories", label: "Categories", hint: "What each question tests", icon: Tags },
        ],
      },
      {
        title: "What you answer",
        items: [
          { href: "/library", label: "My best answers", hint: "Your verified answer to each question", icon: Star },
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
          { href: "/library/drill", label: "Drill", hint: "Flashcards of your best answers", icon: Layers },
          { href: "/practice", label: "Practice out loud", hint: "One question, scored straight away", icon: Mic },
          { href: "/mock", label: "Mock interview", hint: "A full interview with follow-ups", icon: Users },
        ],
      },
    ],
  },
  {
    label: "Insights",
    sections: [
      {
        items: [
          { href: "/progress", label: "Progress", hint: "Score and delivery over time", icon: BarChart3 },
          { href: "/stories", label: "Story map", hint: "Which stories cover which competency", icon: MapIcon },
          { href: "/grading", label: "Grading", hint: "Check the scorer against your grades", icon: ClipboardCheck },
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
