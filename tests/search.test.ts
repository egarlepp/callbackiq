import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppRuntime } from "@/lib/app/runtime";
import { createBackup } from "@/lib/backup/backup";
import { loadConfig } from "@/lib/config";
import type { AppDatabase } from "@/lib/db/client";
import {
  aiAnswers,
  answerLibrary,
  askedBack,
  askQuestions,
  attempts,
  cheatSheets,
  companies,
  companyPackItems,
  facts,
  hiringSteps,
  interviewers,
  interviewRounds,
  jobFiles,
  lessons,
  personDetails,
  questions,
  researchBriefs,
  roles,
  roundInterviewers,
  sourceDocuments,
  stories,
} from "@/lib/db/schema";
import { bestLine, matchQuery, SEARCH_CLOSE, SEARCH_OPEN, splitMarks } from "@/lib/search/query";
import { INDEX_TABLE } from "@/lib/search/search-index";
import { searchEverything, type SearchHit } from "@/lib/services/search";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

/* All people, companies and words below are fictional. */

const plain = (s: string) => s.replaceAll(SEARCH_OPEN, "").replaceAll(SEARCH_CLOSE, "");

describe("matchQuery", () => {
  it("needs a word to search for", () => {
    expect(matchQuery("")).toBeNull();
    expect(matchQuery("  ?! \" * ")).toBeNull();
  });

  it("quotes every word, so typed search syntax is only text", () => {
    expect(matchQuery('budget" OR NEAR(x)')).not.toMatch(/budget" OR NEAR\(/);
  });

  it("caps very long input", () => {
    expect(matchQuery("word ".repeat(500))!.split(" AND ").length).toBeLessThanOrEqual(12);
  });
});

describe("bestLine", () => {
  const m = (s: string) => `${SEARCH_OPEN}${s}${SEARCH_CLOSE}`;

  it("picks the line that holds the most different words", () => {
    const text = [`the ${m("budget")} and the ${m("budget")}`, "nothing here", `a ${m("budget")} with ${m("finance")}`].join("\n");
    expect(bestLine(text)).toMatchObject({ line: 2 });
  });

  it("returns null when nothing matched", () => {
    expect(bestLine("no marks here")).toBeNull();
  });

  it("trims a long line around the match and keeps the marks whole", () => {
    const text = `${"filler words ".repeat(60)}then ${m("finance")} said yes ${"more filler ".repeat(60)}`;
    const out = bestLine(text)!.excerpt;
    expect(plain(out).length).toBeLessThan(260);
    expect(out).toContain(m("finance"));
    expect(out.startsWith("…")).toBe(true);
    expect(out.endsWith("…")).toBe(true);
  });

  it("splits marks into plain and matched pieces", () => {
    expect(splitMarks(`a ${m("b")} c`)).toEqual([
      { text: "a ", hit: false },
      { text: "b", hit: true },
      { text: " c", hit: false },
    ]);
  });
});

describe("searchEverything", () => {
  let tmp: { dir: string; cleanup: () => void };
  let runtime: AppRuntime;
  let db: AppDatabase;
  const sqlite = () => runtime.require().database.sqlite;
  const find = (q: string, group?: Parameters<typeof searchEverything>[1]["group"]) => searchEverything(runtime.require().database, { q, group });
  const hits = (q: string): SearchHit[] => find(q).groups.flatMap((g) => g.hits);
  const kinds = (q: string) => hits(q).map((h) => h.kind).sort();

  beforeEach(async () => {
    tmp = makeTempDir();
    runtime = new AppRuntime(loadConfig({ CALLBACKIQ_DATA_DIR: tmp.dir }));
    await runtime.setup(PASSPHRASE, FAST_KDF);
    db = runtime.require().database.db;
  });
  afterEach(() => {
    runtime.lock();
    tmp.cleanup();
  });

  function seedJob() {
    const co = db.insert(companies).values({ name: "Fernbrook Logistics", notes: "Cold chain specialists" }).returning().get();
    const role = db.insert(roles).values({ companyId: co.id, title: "Platform Lead", about: "Owns the tachyon roadmap" }).returning().get();
    const who = db
      .insert(interviewers)
      .values({ name: "Priya Example", title: "VP Engineering", companyId: co.id, styleNotes: "Likes brevity", profile: { headline: "Builder", roles: ["Kestrel Labs"], education: [], summary: "" } })
      .returning()
      .get();
    const round = db
      .insert(interviewRounds)
      .values({
        roleId: role.id,
        name: "Hiring manager",
        date: "2026-12-04",
        notes: "Bring the zeppelin chart",
        debrief: { rating: 4, topics: "Asked about marmalade", wentWell: "", improve: "", nextSteps: "" },
      })
      .returning()
      .get();
    db.insert(roundInterviewers).values({ roundId: round.id, interviewerId: who.id }).run();
    return { co, role, who, round };
  }

  it("finds nothing in an empty vault and says so", () => {
    expect(find("anything")).toEqual({ total: 0, groups: [] });
  });

  it("finds a person by name, title, background and personal details, and links to their card", () => {
    const { co, who } = seedJob();
    db.insert(personDetails).values({ interviewerId: who.id, kind: "background", detail: "Rows on the river before dawn" }).run();
    for (const q of ["priya", "Kestrel", "brevity", "river dawn"]) {
      const person = hits(q).find((h) => h.kind === "person");
      expect(person, q).toBeDefined();
      expect(plain(person!.title)).toBe("Priya Example");
      expect(person!.href).toBe(`/companies/${co.id}?person=${who.id}#person-${who.id}`);
    }
  });

  it("links a person with no company to the interview they were on", () => {
    const { role, round } = seedJob();
    const loose = db.insert(interviewers).values({ name: "Quentin Loose" }).returning().get();
    db.insert(roundInterviewers).values({ roundId: round.id, interviewerId: loose.id }).run();
    expect(hits("quentin").find((h) => h.kind === "person")!.href).toBe(`/jobs/${role.id}/interview/${round.id}`);
  });

  it("finds companies, jobs, and interview notes and debriefs", () => {
    const { co, role, round } = seedJob();
    db.insert(askedBack).values({ roundId: round.id, question: "Who owns pricing?", questionKey: "pricing", answer: "The walrus team" }).run();
    expect(hits("cold chain")[0]).toMatchObject({ kind: "company", href: `/companies/${co.id}` });
    expect(hits("tachyon")[0]).toMatchObject({ kind: "job", href: `/jobs/${role.id}` });
    for (const q of ["zeppelin", "marmalade", "walrus"]) expect(hits(q)[0]!.href, q).toContain(`/jobs/${role.id}/interview/${round.id}`);
    expect(hits("marmalade")[0]).toMatchObject({ label: "Debrief", href: `/jobs/${role.id}/interview/${round.id}?tab=after#debrief` });
  });

  it("finds a question by its text, another wording, and its answers", () => {
    const q = db.insert(questions).values({ text: "Tell me about a conflict", category: "behavioral" }).returning().get();
    db.insert(questions).values({ text: "Describe a quarrel", category: "behavioral", canonicalId: q.id }).run();
    db.insert(answerLibrary).values({ questionId: q.id, answer: [{ text: "I mediated the turbine dispute.", factIds: [], gap: null, framing: false }] }).run();
    db.insert(aiAnswers).values({ questionId: q.id, answer: [{ text: "Drafted by lantern light.", factIds: [], gap: null, framing: false }] }).run();
    for (const text of ["conflict", "quarrel", "turbine", "lantern"]) {
      expect(hits(text), text).toHaveLength(1);
      expect(hits(text)[0]).toMatchObject({ kind: "question", title: expect.stringContaining("Tell me about a"), href: `/questions?open=${q.id}` });
    }
  });

  it("finds stories, facts, lessons and questions to ask", () => {
    const s = db.insert(stories).values({ title: "Orbit launch", situation: "s", task: "t", action: "used gyroscopes", result: "r" }).returning().get();
    db.insert(facts).values({ type: "achievement", text: "Cut gyroscopes cost by 12%" }).run();
    const l = db.insert(lessons).values({ title: "Lead with gyroscopes" }).returning().get();
    db.insert(askQuestions).values({ text: "Do you use gyroscopes?" }).run();
    expect(kinds("gyroscopes")).toEqual(["ask", "fact", "lesson", "story"]);
    expect(hits("gyroscopes").find((h) => h.kind === "story")!.href).toBe(`/stories/library?id=${s.id}`);
    expect(hits("gyroscopes").find((h) => h.kind === "lesson")!.href).toBe(`/lessons?open=${l.id}#lesson-${l.id}`);
  });

  it("finds the part of a transcript, who said it, and links to that part", () => {
    const { role, round } = seedJob();
    const doc = db
      .insert(sourceDocuments)
      .values({
        kind: "transcript",
        format: "text",
        title: "Hiring manager call",
        parsedText: "old text",
        roleId: role.id,
        roundId: round.id,
        speakers: {
          speakers: [
            { id: "a", name: "You" },
            { id: "b", name: "Priya Example" },
          ],
          parts: [
            { speaker: "a", text: "Thanks for having me." },
            { speaker: "b", text: "Our churn\nis the thing\nthat worries finance." },
            { speaker: "a", text: "Understood." },
          ],
          labeledBy: "manual",
        },
      })
      .returning()
      .get();
    const hit = hits("churn finance")[0]!;
    expect(hit).toMatchObject({ kind: "transcript", label: "Priya Example", href: `/sources/${doc.id}?part=1` });
    expect(plain(hit.excerpt!)).toBe("Our churn is the thing that worries finance.");
    // A person's name plus a topic finds what was said in their interview.
    expect(hits("priya churn").some((h) => h.kind === "transcript")).toBe(true);
  });

  it("finds unlabeled transcripts, notes and practice answers", () => {
    const t = db.insert(sourceDocuments).values({ kind: "transcript", format: "text", title: "Raw call", parsedText: "line one\nthe pelican crossed" }).returning().get();
    const n = db.insert(sourceDocuments).values({ kind: "notes", format: "text", title: "My notes", parsedText: "remember the pelican" }).returning().get();
    const q = db.insert(questions).values({ text: "Why us?", category: "motivation" }).returning().get();
    const a = db.insert(attempts).values({ questionId: q.id, attemptNo: 1, transcript: "Because of the pelican." }).returning().get();
    const found = Object.fromEntries(hits("pelican").map((h) => [h.kind, h.href]));
    expect(found).toEqual({ transcript: `/sources/${t.id}`, notes: `/sources/${n.id}`, practice: `/practice/attempts/${a.id}` });
  });

  it("finds documents: job files, job descriptions, packs, research and cheat sheets", () => {
    const { co, role, round } = seedJob();
    const jd = db.insert(sourceDocuments).values({ kind: "job_description", format: "text", title: "JD", parsedText: "wants quokka skills" }).returning().get();
    db.update(roles).set({ jobDescriptionDocId: jd.id }).where(eq(roles.id, role.id)).run();
    const file = db.insert(jobFiles).values({ roleId: role.id, kind: "other", title: "Brief", text: "quokka brief" }).returning().get();
    db.insert(companyPackItems).values({ companyId: co.id, kind: "text", title: "Guide", text: "quokka guide", readAt: new Date() }).run();
    db.insert(researchBriefs).values({ companyId: co.id, briefMarkdown: "## News\nquokka **merger**", sources: [] }).run();
    const sheet = db.insert(cheatSheets).values({ roundId: round.id, mode: "app_data", content: { headline: "Lead", pills: [], sections: { any: [{ label: "Animal", text: "quokka line", factIds: [], sources: [], flag: null, note: null }] } }, sources: [] }).returning().get();
    const hrefs = find("quokka", "documents").groups[0]!.hits.map((h) => h.href).sort();
    expect(hrefs).toEqual(
      [`/jobs/${role.id}?tab=artifacts&item=jd`, `/jobs/${role.id}?tab=artifacts&item=file-${file.id}`, `/companies/${co.id}#pack`, `/companies/${co.id}#research`, `/cheat-sheets/${sheet.id}`].sort(),
    );
  });

  it("finds a planned round's notes on the job page", () => {
    const { role } = seedJob();
    const step = db.insert(hiringSteps).values({ roleId: role.id, position: 1, name: "Case study", notes: "Present the narwhal case" }).returning().get();
    expect(hits("narwhal")[0]!.href).toBe(`/jobs/${role.id}?step=${step.id}#step-${step.id}`);
  });

  it("matches other forms of a word, and words still being typed", () => {
    db.insert(stories).values({ title: "Negotiation with vendors", situation: "Many stories were told", task: "t", action: "a", result: "r" }).run();
    for (const q of ["negot", "negotiati", "negotiating", "vendor", "story", "NEGOTIATION"]) expect(hits(q), q).toHaveLength(1);
    expect(hits("negotiation walrus")).toEqual([]);
  });

  it("ignores accents and treats search operators as text", () => {
    db.insert(facts).values({ type: "skill", text: "Résumé screening for Zoë" }).run();
    expect(hits("resume zoe")).toHaveLength(1);
    for (const q of ['"', "AND", "title:x", "a* OR", "NEAR(", "-", "(((", "^x"]) expect(() => find(q), q).not.toThrow();
  });

  it("ranks a match in the title above one in the text", () => {
    db.insert(stories).values({ title: "Long story", situation: "the harbor plan", task: "t", action: "a", result: "r" }).run();
    db.insert(stories).values({ title: "The harbor plan", situation: "s", task: "t", action: "a", result: "r" }).run();
    expect(plain(hits("harbor")[0]!.title)).toBe("The harbor plan");
  });

  it("marks matched words and never returns text as markup", () => {
    db.insert(facts).values({ type: "skill", text: "Wrote <b>falcon</b> docs" }).run();
    expect(hits("falcon")[0]!.title).toBe(`Wrote <b>${SEARCH_OPEN}falcon${SEARCH_CLOSE}</b> docs`);
  });

  it("shows a few per group with the full count, and more when one group is picked", () => {
    for (let i = 0; i < 9; i++) db.insert(facts).values({ type: "skill", text: `Beacon number ${i}` }).run();
    const all = find("beacon");
    expect(all.total).toBe(9);
    expect(all.groups).toHaveLength(1);
    expect(all.groups[0]).toMatchObject({ group: "stories", total: 9 });
    expect(all.groups[0]!.hits).toHaveLength(4);
    const one = find("beacon", "stories");
    expect(one.groups[0]!.hits).toHaveLength(9);
    expect(one.groups[0]!.total).toBe(9);
    // The other groups keep their counts, so the filter tabs don't change.
    db.insert(questions).values({ text: "What is your beacon?", category: "behavioral" }).run();
    expect(find("beacon", "stories").groups.map((g) => [g.group, g.total])).toEqual(expect.arrayContaining([["stories", 9], ["questions", 1]]));
  });

  it("follows edits, renames and deletes right away, cascades included", () => {
    const { co, role } = seedJob();
    expect(hits("zeppelin")).toHaveLength(1);
    db.update(interviewRounds).set({ notes: "Bring the sextant" }).run();
    expect(hits("zeppelin")).toEqual([]);
    expect(hits("sextant")).toHaveLength(1);
    db.update(companies).set({ name: "Harborline" }).where(eq(companies.id, co.id)).run();
    expect(hits("harborline sextant")).toHaveLength(1);
    expect(hits("fernbrook")).toEqual([]);
    db.delete(roles).where(eq(roles.id, role.id)).run();
    expect(hits("sextant")).toEqual([]);
  });

  it("keeps the index in the encrypted database and leaves it out of backups", async () => {
    seedJob();
    expect(hits("zeppelin")).toHaveLength(1);
    const rows = () => (sqlite().prepare(`SELECT count(*) AS n FROM ${INDEX_TABLE}`).get() as { n: number }).n;
    expect(rows()).toBeGreaterThan(0);
    await createBackup({ sqlite: sqlite(), dataDir: tmp.dir, appVersion: "9.9.9" });
    expect(rows()).toBe(0);
    expect(hits("zeppelin")).toHaveLength(1);
  });

  it("rebuilds a missing or older index instead of failing", () => {
    seedJob();
    expect(hits("zeppelin")).toHaveLength(1);
    sqlite().exec(`DROP TABLE ${INDEX_TABLE}; CREATE VIRTUAL TABLE ${INDEX_TABLE} USING fts5(old)`);
    expect(hits("zeppelin")).toHaveLength(1);
  });

  it("works again after a lock and unlock", async () => {
    seedJob();
    expect(hits("zeppelin")).toHaveLength(1);
    runtime.lock();
    expect(() => find("zeppelin")).toThrow();
    await runtime.unlock(PASSPHRASE);
    expect(hits("zeppelin")).toHaveLength(1);
  });
});
