import { describe, expect, it } from "vitest";
import { agendaIcon, agendaWeights } from "@/lib/jobs/agenda-look";

describe("agenda look", () => {
  it("picks an icon from the part's name, then its note", () => {
    expect(agendaIcon("Presentation")).toBe("present");
    expect(agendaIcon("Panel questions")).toBe("questions");
    expect(agendaIcon("Pricing objection")).toBe("objection");
    expect(agendaIcon("Your questions")).toBe("ask");
    expect(agendaIcon("Introductions")).toBe("intro");
    expect(agendaIcon("Live scenario")).toBe("live");
    expect(agendaIcon("Technical deep dive")).toBe("technical");
    expect(agendaIcon("Wrap-up and next steps")).toBe("wrap");
    expect(agendaIcon("Part two", "they walk through the brief")).toBe("present");
    expect(agendaIcon("Part two")).toBe("other");
  });

  it("weighs parts by their share of the longest one", () => {
    expect(agendaWeights([{ minutes: 25 }, { minutes: 20 }, { minutes: 10 }, { minutes: 5 }, { minutes: null }])).toEqual([
      "main",
      "main",
      "mid",
      "light",
      "light",
    ]);
    expect(agendaWeights([{ minutes: null }, { minutes: null }])).toEqual(["mid", "mid"]);
    expect(agendaWeights([])).toEqual([]);
  });
});
