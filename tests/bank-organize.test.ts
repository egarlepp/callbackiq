import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { questions } from "@/lib/db/schema";
import { groupKeyFor } from "@/lib/questions/bank-groups";
import {
  DEFAULT_PAGE_SIZE,
  groupRows,
  groupSizes,
  hasAnyAnswer,
  matchesRailFilters,
  NO_GROUP,
  pageWindow,
  paginate,
  parseGroupBy,
  parsePage,
  parsePageSize,
  parseRailFilters,
  savedViewQuery,
} from "@/lib/questions/bank-view";
import { listQuestions } from "@/lib/services/bank";
import { bankWithProgress } from "@/lib/services/overview";
import { deleteView, listSavedViews, MAX_SAVED_VIEWS, saveView } from "@/lib/services/saved-views";
import { addCategory, setQuestionCategoryIds } from "@/lib/services/work-categories";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: no real companies, people or interviews.

describe("Question bank pages", () => {
  it("reads page and rows per page, falling back to safe values", () => {
    expect(parsePageSize("50")).toBe(50);
    expect(parsePageSize("100")).toBe(100);
    expect(parsePageSize("37")).toBe(DEFAULT_PAGE_SIZE);
    expect(parsePageSize(undefined)).toBe(DEFAULT_PAGE_SIZE);
    expect(parsePage("3")).toBe(3);
    expect(parsePage("0")).toBe(1);
    expect(parsePage("-2")).toBe(1);
    expect(parsePage("abc")).toBe(1);
  });

  it("cuts out one page and clamps a page past the end to the last page", () => {
    const items = Array.from({ length: 53 }, (_, i) => i + 1);
    const p2 = paginate(items, 2, 25);
    expect(p2).toMatchObject({ page: 2, pages: 3, total: 53, from: 26, to: 50 });
    expect(p2.items[0]).toBe(26);
    const past = paginate(items, 9, 25);
    expect(past).toMatchObject({ page: 3, from: 51, to: 53 });
    expect(paginate([], 4, 25)).toMatchObject({ page: 1, pages: 1, total: 0, from: 0, to: 0, items: [] });
  });

  it("shows the first, last and nearby page numbers with gaps", () => {
    expect(pageWindow(1, 5)).toEqual([1, 2, 3, 4, 5]);
    expect(pageWindow(6, 13)).toEqual([1, "gap", 5, 6, 7, "gap", 13]);
    expect(pageWindow(1, 13)).toEqual([1, 2, 3, 4, "gap", 13]);
    expect(pageWindow(13, 13)).toEqual([1, "gap", 10, 11, 12, 13]);
  });
});

describe("Question bank grouping", () => {
  const key = (k: string | null) => (k ? { key: k, label: k } : { key: NO_GROUP, label: "None" });

  it("orders groups by label, puts the empty group last and keeps the sort inside each group", () => {
    const rows = [
      { id: "a", g: "Strategy" },
      { id: "b", g: null },
      { id: "c", g: "Coaching" },
      { id: "d", g: "Strategy" },
      { id: "e", g: "Coaching" },
    ];
    const grouped = groupRows(rows, (r) => key(r.g));
    expect(grouped.map((g) => g.row.id)).toEqual(["c", "e", "a", "d", "b"]);
    expect(grouped.map((g) => g.first)).toEqual([true, false, true, false, true]);
    expect(groupSizes(grouped).get("Strategy")).toBe(2);
    expect(groupSizes(grouped).get(NO_GROUP)).toBe(1);
  });

  it("reads only known groupings", () => {
    expect(parseGroupBy("company")).toBe("company");
    expect(parseGroupBy("salary")).toBeNull();
    expect(parseGroupBy(undefined)).toBeNull();
  });
});

describe("Question bank lists and saved views", () => {
  it("reads the rail's lists and ignores nonsense", () => {
    expect(parseRailFilters({ answered: "no", asked: "2", recent: "7" })).toEqual({ answered: "no", minAsked: 2, recentDays: 7 });
    expect(parseRailFilters({ answered: "maybe", asked: "1", recent: "-3" })).toEqual({ answered: undefined, minAsked: undefined, recentDays: undefined });
  });

  it("filters by answers, times asked and when it was added", () => {
    const now = new Date("2026-12-17T12:00:00Z");
    const row = { id: "q1", timesAsked: 1, addedAt: new Date("2026-12-14T12:00:00Z") };
    const answered = (id: string) => id === "q1";
    expect(matchesRailFilters(row, { answered: "yes" }, answered, now)).toBe(true);
    expect(matchesRailFilters(row, { answered: "no" }, answered, now)).toBe(false);
    expect(matchesRailFilters(row, { minAsked: 2 }, answered, now)).toBe(false);
    expect(matchesRailFilters(row, { recentDays: 7 }, answered, now)).toBe(true);
    expect(matchesRailFilters({ ...row, addedAt: new Date("2026-11-01T00:00:00Z") }, { recentDays: 7 }, answered, now)).toBe(false);
  });

  it("counts an answer given together with other questions as an answer", () => {
    const none = { mine: [], best: [], ai: [] };
    expect(hasAnyAnswer("q1", none, undefined)).toBe(false);
    expect(hasAnyAnswer("q1", { ...none, ai: [{}] }, undefined)).toBe(true);
    expect(hasAnyAnswer("q1", none, [{ answers: [{ questionId: "q1" }] }])).toBe(false);
    expect(hasAnyAnswer("q1", none, [{ answers: [{ questionId: "q2" }] }])).toBe(true);
  });

  it("keeps filters, sort, grouping and rows per page in a saved view, never the page, open question or banners", () => {
    const q = savedViewQuery(
      Object.entries({ status: "new", page: "3", open: "abc", tagged: "4", group: "company", qSort: "status", size: "50", q: " " }),
    );
    expect(q).toBe("group=company&qSort=status&size=50&status=new");
  });
});

describe("Question bank with a vault", () => {
  let cleanup: () => void;
  let runtime: AppRuntime;
  let ctx: UnlockedContext;

  beforeEach(async () => {
    let dir: string;
    ({ dir, cleanup } = makeTempDir());
    runtime = new AppRuntime(loadConfig({ CALLBACKIQ_DATA_DIR: dir }));
    await runtime.setup(PASSPHRASE, FAST_KDF);
    ctx = runtime.require();
  });
  afterEach(() => {
    runtime.lock();
    cleanup();
  });

  it("saves, replaces by name and deletes views", () => {
    const db = ctx.database.db;
    const a = saveView(db, "  Prep for   Acme ", "status=new&page=2&company=c1");
    expect(a.name).toBe("Prep for Acme");
    expect(a.query).toBe("company=c1&status=new");
    const b = saveView(db, "prep for acme", "status=due");
    expect(b.id).toBe(a.id);
    expect(listSavedViews(db)).toEqual([{ id: a.id, name: "prep for acme", query: "status=due" }]);
    expect(() => saveView(db, "   ", "")).toThrow(/name/);
    deleteView(db, a.id);
    expect(listSavedViews(db)).toEqual([]);
  });

  it("caps how many views you can keep", () => {
    const db = ctx.database.db;
    for (let i = 0; i < MAX_SAVED_VIEWS; i++) saveView(db, `View ${i}`, "");
    expect(() => saveView(db, "One more", "")).toThrow(/up to/);
    expect(() => saveView(db, "View 3", "status=new")).not.toThrow();
  });

  it("groups a question by its first category, and one with none in the last group", () => {
    const db = ctx.database.db;
    const hiring = addCategory(db, { name: "Zeta hiring" });
    const coaching = addCategory(db, { name: "Alpha coaching" });
    const q1 = db.insert(questions).values({ text: "How do you hire for curiosity?", category: "behavioral" }).returning().get().id;
    const q2 = db.insert(questions).values({ text: "Why this company?", category: "motivation" }).returning().get().id;
    setQuestionCategoryIds(db, q1, [hiring, coaching]);
    const rows = bankWithProgress(db, listQuestions(db));
    const labels = { type: (c: string) => c, status: (s: string) => s };
    const g1 = groupKeyFor(rows.find((r) => r.id === q1)!, "category", labels);
    const g2 = groupKeyFor(rows.find((r) => r.id === q2)!, "category", labels);
    expect(g1).toMatchObject({ label: "Alpha coaching", filter: { param: "cat", value: coaching } });
    expect(g2).toMatchObject({ key: NO_GROUP, label: "No category yet", filter: { param: "cat", value: "none" } });
    expect(groupKeyFor(rows.find((r) => r.id === q2)!, "type", labels)).toMatchObject({ key: "motivation", filter: { param: "category", value: "motivation" } });
    expect(rows.every((r) => r.addedAt instanceof Date)).toBe(true);
  });
});

describe("Question bank page", () => {
  const page = readFileSync(path.join(__dirname, "../src/app/questions/page.tsx"), "utf8");

  it("sorts on the server, since it only sends one page to the browser", () => {
    expect(page).toMatch(/<SortableTable[\s\S]*?serverSort/);
  });
});
