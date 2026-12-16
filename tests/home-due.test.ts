import { describe, expect, it } from "vitest";
import type { CatchUp } from "@/lib/services/agenda";
import { dueAcrossJobs } from "@/lib/services/home-due";
import type { CalendarEvent } from "@/lib/services/jobs";

// Fictional companies only.
function event(id: string, company: string, date: string): CalendarEvent {
  return {
    id,
    roleId: `role-${id}`,
    name: "Panel round",
    date,
    time: "14:00",
    company,
    title: "Director",
    look: {},
  } as unknown as CalendarEvent;
}

const followUp = (
  e: CalendarEvent,
  needsDebrief: boolean,
  needsThankYou: boolean,
): CatchUp => ({
  kind: "followUp",
  roleId: e.roleId,
  roundId: e.id,
  event: e,
  needsDebrief,
  needsThankYou,
});
const prep = (
  e: CalendarEvent,
  overdue: string[],
  dueNow: string[],
): CatchUp => ({
  kind: "prep",
  roleId: e.roleId,
  roundId: e.id,
  event: e,
  overdue,
  dueNow,
});

describe("Due across all jobs", () => {
  it("lists debriefs first, then thank-you notes, then overdue prep before prep due now", () => {
    const fernbrook = event("a", "Fernbrook", "2026-12-15");
    const quillmark = event("b", "Quillmark", "2026-12-12");
    const tidewell = event("c", "Tidewell", "2026-12-17");
    const orchid = event("d", "Orchid Labs", "2026-12-20");
    // homeAgenda puts prep first and follow-ups newest first.
    const items = dueAcrossJobs([
      prep(orchid, [], ["Read the job description"]),
      prep(tidewell, ["Build the cheat sheet"], []),
      followUp(fernbrook, true, true),
      followUp(quillmark, false, true),
    ]);
    expect(items.map((i) => `${i.kind}:${i.event.company}`)).toEqual([
      "debrief:Fernbrook",
      "thanks:Quillmark",
      "thanks:Fernbrook",
      "prep:Tidewell",
      "prep:Orchid Labs",
    ]);
    // Fernbrook's notes wait for its debrief; Quillmark's can be drafted now.
    expect(
      items.find((i) => i.kind === "thanks" && i.event.id === "a")
        ?.afterDebrief,
    ).toBe(true);
    expect(
      items.find((i) => i.kind === "thanks" && i.event.id === "b")
        ?.afterDebrief,
    ).toBe(false);
    expect(items.find((i) => i.event.id === "c")?.overdue).toEqual([
      "Build the cheat sheet",
    ]);
  });

  it("is empty when nothing is owed", () => {
    expect(dueAcrossJobs([])).toEqual([]);
  });
});
