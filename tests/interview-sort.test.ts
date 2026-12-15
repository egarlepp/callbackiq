import { describe, expect, it } from "vitest";
import { nextSortDir, parseInterviewSort, sortInterviews, type SortableRound } from "@/lib/jobs/interview-sort";

// Synthetic interviews only.
const r = (id: string, name: string, date: string, interviewers: string[], debriefed = false, time: string | null = null): SortableRound => ({
  id,
  name,
  date,
  time,
  interviewers,
  debriefed,
});
const ROUNDS = [
  r("c", "Panel", "2026-12-10", ["Zoe"], true),
  r("a", "Screen", "2026-12-01", ["Ana"], false),
  r("d", "Final", "2026-12-20", []),
  r("b", "Hiring manager", "2026-12-05", ["Ben"], false, "09:00"),
];
const TODAY = "2026-12-11";
const ids = (sort: Parameters<typeof sortInterviews>[1], dir: "asc" | "desc" = "asc") => sortInterviews(ROUNDS, sort, dir, TODAY).map((x) => `${x.number}${x.round.id}`);

describe("the Interviews table's sorting", () => {
  it("numbers interviews by date and keeps the number whatever the sort", () => {
    expect(ids("number")).toEqual(["1a", "2b", "3c", "4d"]);
    expect(ids("when", "desc")).toEqual(["4d", "3c", "2b", "1a"]);
    expect(ids("name")).toEqual(["4d", "2b", "3c", "1a"]);
  });

  it("sorts by first interviewer, with none last, and by status: upcoming, to debrief, debriefed", () => {
    expect(ids("people")).toEqual(["1a", "2b", "3c", "4d"]);
    expect(ids("status")).toEqual(["4d", "1a", "2b", "3c"]);
  });

  it("falls back to number order for unknown input", () => {
    expect(parseInterviewSort("drop table", "sideways")).toEqual({ sort: "number", dir: "desc" });
    expect(parseInterviewSort(undefined, undefined)).toEqual({ sort: "number", dir: "desc" });
    expect(parseInterviewSort("name", undefined)).toEqual({ sort: "name", dir: "asc" });
    expect(parseInterviewSort("number", "asc")).toEqual({ sort: "number", dir: "asc" });
    expect(parseInterviewSort("status", "desc")).toEqual({ sort: "status", dir: "desc" });
  });

  it("defaults to latest first and flips the active column", () => {
    expect(nextSortDir("number", { sort: "number", dir: "desc" })).toBe("asc");
    expect(nextSortDir("when", { sort: "number", dir: "desc" })).toBe("desc");
    expect(nextSortDir("name", { sort: "number", dir: "desc" })).toBe("asc");
  });
});
