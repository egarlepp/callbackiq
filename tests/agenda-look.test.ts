import { describe, expect, it } from "vitest";
import { agendaIcon, agendaShades } from "@/lib/jobs/agenda-look";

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

  it("shades parts by their length when none has a number: the longest is the darkest", () => {
    expect(
      agendaShades([{ minutes: 25 }, { minutes: 20 }, { minutes: 10 }, { minutes: 5 }, { minutes: null }]),
    ).toEqual([0, 1, 3, 4, 5]);
    expect(agendaShades([{ minutes: 25 }, { minutes: 24 }])).toEqual([0, 0]);
    expect(agendaShades([{ minutes: null }, { minutes: null }])).toEqual([3, 3]);
    expect(agendaShades([])).toEqual([]);
  });

  it("puts numbered parts first, 1 the darkest, whatever their length", () => {
    expect(
      agendaShades([
        { minutes: 5, rank: 2 },
        { minutes: 25 },
        { minutes: 10, rank: 1 },
        { minutes: 5 },
        { minutes: null },
      ]),
    ).toEqual([1, 2, 0, 4, 5]);
    // Parts with the same number share a shade.
    expect(agendaShades([{ minutes: 10, rank: 1 }, { minutes: 20, rank: 1 }, { minutes: 30 }])).toEqual([0, 0, 1]);
    // Numbered parts with nothing else known: the rest are the lightest.
    expect(agendaShades([{ minutes: null, rank: 1 }, { minutes: null }])).toEqual([0, 5]);
    // More numbers than shades still spread over the whole range.
    expect(agendaShades(Array.from({ length: 8 }, (_, i) => ({ minutes: 5, rank: i + 1 })))).toEqual([0, 1, 1, 2, 3, 4, 4, 5]);
  });
});
