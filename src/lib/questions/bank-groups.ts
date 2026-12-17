import type { BankRow } from "../services/overview";
import { LAST_ROUND_NUMBER } from "../services/bank";
import { PREP_LABELS } from "./prep-status";
import { regionLabels } from "./regions";
import { NO_GROUP, type GroupBy, type GroupKey } from "./bank-view";

/** Labels the page already owns, passed in so this stays free of React. */
export interface GroupLabels {
  type: (category: string) => string;
  status: (status: BankRow["progress"]["status"]) => string;
}

const none = (label: string, filter?: GroupKey["filter"]): GroupKey => ({ key: NO_GROUP, label, filter });

/**
 * Which group a question goes in. A question with several values (two
 * companies, three categories) goes under its first, matching what the
 * column shows first and sorts by.
 */
export function groupKeyFor(q: BankRow, by: GroupBy, labels: GroupLabels): GroupKey {
  switch (by) {
    case "category": {
      const c = q.categories[0];
      return c ? { key: c.id, label: c.name, filter: { param: "cat", value: c.id } } : none("No category yet", { param: "cat", value: "none" });
    }
    case "type":
      return { key: q.category, label: labels.type(q.category), filter: { param: "category", value: q.category } };
    case "theme":
      return q.theme ? { key: q.theme, label: q.theme, filter: { param: "theme", value: q.theme } } : none("No theme");
    case "company": {
      const c = q.companyLinks[0];
      return c ? { key: c.id, label: c.name, filter: { param: "company", value: c.id } } : none("No company");
    }
    case "job": {
      const j = q.jobs[0];
      return j ? { key: j.roleId, label: j.company ? `${j.title} (${j.company})` : j.title, filter: { param: "role", value: j.roleId } } : none("No job");
    }
    case "round": {
      const r = q.rounds[0];
      if (!r) return none("Not tied to an interview");
      const n = Math.min(r.number, LAST_ROUND_NUMBER);
      const label = n >= LAST_ROUND_NUMBER ? `Round ${LAST_ROUND_NUMBER}+` : `Round ${n}`;
      return { key: `#${n}`, label, filter: { param: "round", value: `#${n}` } };
    }
    case "askedBy": {
      const a = q.askers[0];
      if (!a) return none("Nobody named");
      return { key: a.id ?? `name:${a.name}`, label: a.name, filter: a.id ? { param: "interviewer", value: a.id } : undefined };
    }
    case "region": {
      const r = regionLabels(q.regions)[0];
      return r ? { key: r, label: r, filter: { param: "region", value: r } } : none("No region");
    }
    case "status":
      return { key: q.progress.status, label: labels.status(q.progress.status), filter: { param: "status", value: q.progress.status } };
    case "prep":
      return q.prepStatus
        ? { key: q.prepStatus, label: PREP_LABELS[q.prepStatus], filter: { param: "prep", value: q.prepStatus } }
        : none("Prep not set", { param: "prep", value: "none" });
  }
}
