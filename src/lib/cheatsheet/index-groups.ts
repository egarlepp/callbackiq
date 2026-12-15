/*
 * How the Cheat sheets page groups its list. The user picks one view with a
 * toggle: by when (Upcoming, then Past meetings), by company, by job, or by
 * round kind. Sheets of jobs that are no longer active leave these groups and
 * are listed by job under "Closed jobs", so they follow their job.
 */

import { kindForName, roundKind, ROUND_KINDS, type RoundIcon } from "../jobs/round-catalog";
import type { SheetIndexRow } from "../services/cheat-sheets";

export const SHEET_VIEWS = ["upcoming", "company", "role", "round"] as const;
export type SheetView = (typeof SHEET_VIEWS)[number];

export const SHEET_VIEW_LABELS: Record<SheetView, string> = {
  upcoming: "Upcoming",
  company: "Company",
  role: "Role",
  round: "Round",
};

export const SHEET_VIEW_TITLES: Record<SheetView, string> = {
  upcoming: "List sheets by date: upcoming interviews first, then past meetings",
  company: "Group sheets by company",
  role: "Group sheets by job (role)",
  round: "Group sheets by kind of round, such as Recruiter screen or Hiring manager interview",
};

/** The view in the URL, or Upcoming for anything else. */
export function parseSheetView(raw: unknown): SheetView {
  return typeof raw === "string" && (SHEET_VIEWS as readonly string[]).includes(raw) ? (raw as SheetView) : "upcoming";
}

export interface SheetGroup {
  /** Stable within one view; used for the table's sort keys in the URL. */
  key: string;
  label: string;
  /** A second line under the label, such as the company of a job. */
  sub: string | null;
  /** For the group's badge or icon. */
  companyId: string | null;
  company: string | null;
  companyIcon: string | null;
  companyColor: string | null;
  roleId: string | null;
  roundIcon: RoundIcon | null;
  rows: SheetIndexRow[];
}

const NONE = "~"; // sorts after letters

/**
 * Rows with a sheet, split into groups for `view`. Within a group, upcoming
 * sheets come first (soonest first), then past ones (newest first). Closed
 * jobs are left out: pass them to `groupSheets(closed, "role", today)`.
 */
export function groupSheets(rows: readonly SheetIndexRow[], view: SheetView, today: string): SheetGroup[] {
  const withSheet = rows.filter((r) => r.sheet);
  if (view === "upcoming") {
    const up = withSheet.filter((r) => r.date >= today);
    const past = withSheet.filter((r) => r.date < today);
    return [
      { ...blank("upcoming", "Upcoming"), rows: ordered(up, today) },
      { ...blank("past", "Past meetings"), rows: ordered(past, today) },
    ];
  }
  const groups = new Map<string, SheetGroup & { order: string }>();
  for (const r of withSheet) {
    const g = groupOf(r, view);
    const found = groups.get(g.key);
    if (found) found.rows.push(r);
    else groups.set(g.key, { ...g, rows: [r] });
  }
  return [...groups.values()]
    .sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : 0))
    .map(({ order: _order, ...g }) => ({ ...g, rows: ordered(g.rows, today) }));
}

/** Soonest upcoming first, then past newest first. */
function ordered(rows: readonly SheetIndexRow[], today: string): SheetIndexRow[] {
  const at = (r: SheetIndexRow) => r.date + (r.time ?? "");
  const up = rows.filter((r) => r.date >= today).sort((a, b) => at(a).localeCompare(at(b)));
  const past = rows.filter((r) => r.date < today).sort((a, b) => at(b).localeCompare(at(a)));
  return [...up, ...past];
}

function blank(key: string, label: string): Omit<SheetGroup, "rows"> {
  return { key, label, sub: null, companyId: null, company: null, companyIcon: null, companyColor: null, roleId: null, roundIcon: null };
}

function groupOf(r: SheetIndexRow, view: Exclude<SheetView, "upcoming">): Omit<SheetGroup, "rows"> & { order: string } {
  const look = { companyId: r.companyId, company: r.company, companyIcon: r.companyIcon, companyColor: r.companyColor };
  const companyName = r.company ?? "No company";
  if (view === "company") {
    return { ...blank(`c:${r.companyId ?? ""}`, companyName), ...look, order: (r.company ? r.company.toLowerCase() : NONE) };
  }
  if (view === "role") {
    const title = r.title ?? "Company only";
    return {
      ...blank(`r:${r.roleId ?? `c:${r.companyId ?? ""}`}`, title),
      ...look,
      sub: companyName,
      roleId: r.roleId,
      // Company first, then the job; the company-only sheets after its jobs.
      order: `${r.company ? r.company.toLowerCase() : NONE}\u0000${r.roleId ? title.toLowerCase() : NONE}`,
    };
  }
  const kind = roundKind(r.step?.kind) ?? kindForName(r.step?.name) ?? (r.roundId ? kindForName(r.name) : null);
  if (kind) {
    const index = ROUND_KINDS.findIndex((k) => k.key === kind.key);
    return { ...blank(`k:${kind.key}`, kind.label), roundIcon: kind.icon, order: `0${String(index).padStart(3, "0")}` };
  }
  if (r.step) {
    const name = r.step.name.trim();
    return { ...blank(`n:${name.toLowerCase()}`, name), order: `1${name.toLowerCase()}` };
  }
  return { ...blank("none", "Not tied to a round"), order: "2" };
}
