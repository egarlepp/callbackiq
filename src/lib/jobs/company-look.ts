import { z } from "zod";

/*
 * A company's icon and color, so companies can be told apart at a glance on
 * Home, the calendar and the job page. The icon names the space the company
 * is in (software, healthcare, finance...); the color defaults to that
 * space's color, or to one picked from the company's name for "General", and
 * the user can pick any color instead.
 *
 * Every color is a light tint drawn with a navy icon on top, so one badge
 * reads the same on the navy banner, in light mode and in dark mode (the navy
 * icon is over 7:1 against every swatch).
 */

export const COMPANY_COLORS = {
  teal: { label: "Teal", hex: "#6CC3D5" },
  blue: { label: "Blue", hex: "#8DB2F7" },
  violet: { label: "Violet", hex: "#BAA6F2" },
  pink: { label: "Pink", hex: "#F3A5C9" },
  red: { label: "Red", hex: "#F6A397" },
  orange: { label: "Orange", hex: "#F7BA85" },
  amber: { label: "Amber", hex: "#EDD27E" },
  green: { label: "Green", hex: "#A6D795" },
  mint: { label: "Mint", hex: "#7FD7BA" },
  slate: { label: "Slate", hex: "#B5C2D0" },
} as const;
export type CompanyColor = keyof typeof COMPANY_COLORS;
export const COMPANY_COLOR_KEYS = Object.keys(COMPANY_COLORS) as CompanyColor[];

/** The navy drawn on every swatch. */
export const BADGE_INK = "#0B1828";

/** Icons by the space a company is in, each with the color it gets unless the user picks one. */
export const COMPANY_ICONS = {
  // Keys are stored on companies: never rename one, only add. The order here is the picker's order.
  building: { label: "General", color: null },
  cpu: { label: "Software and AI", color: "blue" },
  code: { label: "Developer tools", color: "teal" },
  cloud: { label: "Cloud and infrastructure", color: "teal" },
  shield: { label: "Security", color: "slate" },
  chart: { label: "Data and analytics", color: "blue" },
  microchip: { label: "Semiconductors and hardware", color: "blue" },
  radio: { label: "Telecom and media", color: "pink" },
  banknote: { label: "Finance and fintech", color: "green" },
  umbrella: { label: "Insurance", color: "teal" },
  coins: { label: "Crypto and Web3", color: "amber" },
  scale: { label: "Legal", color: "violet" },
  handshake: { label: "Consulting and services", color: "violet" },
  people: { label: "HR and recruiting", color: "violet" },
  megaphone: { label: "Marketing and advertising", color: "pink" },
  heart: { label: "Healthcare", color: "red" },
  flask: { label: "Biotech and pharma", color: "violet" },
  cart: { label: "Retail and e-commerce", color: "orange" },
  shirt: { label: "Fashion and beauty", color: "pink" },
  utensils: { label: "Food, drink and restaurants", color: "orange" },
  wheat: { label: "Agriculture", color: "green" },
  house: { label: "Real estate and property", color: "orange" },
  hardhat: { label: "Construction and engineering", color: "amber" },
  factory: { label: "Manufacturing", color: "amber" },
  car: { label: "Automotive and mobility", color: "red" },
  satellite: { label: "Aerospace and defense", color: "slate" },
  truck: { label: "Logistics and transport", color: "amber" },
  ship: { label: "Maritime and shipping", color: "teal" },
  zap: { label: "Energy and utilities", color: "amber" },
  fuel: { label: "Oil, gas and mining", color: "slate" },
  leaf: { label: "Climate and sustainability", color: "green" },
  school: { label: "Education", color: "mint" },
  landmark: { label: "Government and public sector", color: "slate" },
  charity: { label: "Nonprofit and social impact", color: "red" },
  plane: { label: "Travel and hospitality", color: "teal" },
  gamepad: { label: "Gaming and entertainment", color: "pink" },
  dumbbell: { label: "Sports and fitness", color: "mint" },
  rocket: { label: "Startup", color: "pink" },
} as const satisfies Record<string, { label: string; color: CompanyColor | null }>;
export type CompanyIcon = keyof typeof COMPANY_ICONS;
export const COMPANY_ICON_KEYS = Object.keys(COMPANY_ICONS) as CompanyIcon[];

export const companyIconSchema = z.enum(COMPANY_ICON_KEYS as [CompanyIcon, ...CompanyIcon[]]);
export const companyColorSchema = z.enum(COMPANY_COLOR_KEYS as [CompanyColor, ...CompanyColor[]]);

/** What the user picked; null for either means "automatic". */
export const companyLookSchema = z.object({
  icon: companyIconSchema.nullable().default(null),
  color: companyColorSchema.nullable().default(null),
});
export type CompanyLookInput = z.input<typeof companyLookSchema>;

/** A company's badge, resolved: always an icon and a color. */
export interface CompanyLook {
  icon: CompanyIcon;
  color: CompanyColor;
  hex: string;
  /** The space the icon stands for, such as "Healthcare". */
  space: string;
}

const isIcon = (v: unknown): v is CompanyIcon => typeof v === "string" && v in COMPANY_ICONS;
const isColor = (v: unknown): v is CompanyColor => typeof v === "string" && v in COMPANY_COLORS;

/** A stable color from a name, so two "General" companies usually differ. */
export function colorFromName(name: string): CompanyColor {
  let h = 0;
  for (const ch of name.trim().toLowerCase()) h = (h * 31 + (ch.codePointAt(0) ?? 0)) >>> 0;
  return COMPANY_COLOR_KEYS[h % COMPANY_COLOR_KEYS.length] as CompanyColor;
}

/**
 * The badge for a company from what is stored. Unknown stored values (from a
 * newer version, say) fall back to the defaults instead of failing.
 */
export function companyLook(name: string | null, icon: string | null | undefined, color: string | null | undefined): CompanyLook {
  const i: CompanyIcon = isIcon(icon) ? icon : "building";
  const c: CompanyColor = isColor(color) ? color : (COMPANY_ICONS[i].color ?? colorFromName(name ?? ""));
  return { icon: i, color: c, hex: COMPANY_COLORS[c].hex, space: COMPANY_ICONS[i].label };
}

/**
 * The icon for an industry name as written by a person or by research, such
 * as "Legal" or "legal tech": the exact label or key first, then a label that
 * contains the words or is contained in them. Null when nothing fits.
 */
export function iconForIndustry(value: string | null | undefined): CompanyIcon | null {
  const v = (value ?? "").toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, " ").trim();
  if (!v) return null;
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  for (const key of COMPANY_ICON_KEYS) if (key === v || norm(COMPANY_ICONS[key].label) === v) return key;
  for (const key of COMPANY_ICON_KEYS) {
    if (key === "building") continue;
    const words = norm(COMPANY_ICONS[key].label).split(" ").filter((w) => w.length > 3 && w !== "and");
    if (words.some((w) => v.split(" ").includes(w))) return key;
  }
  return null;
}
