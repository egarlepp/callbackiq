import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ClaudeClient } from "@/lib/ai/client";
import { type PersonInsightsOutput, type PersonInsightsRequest, resolvePersonInsights } from "@/lib/ai/person-insights";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { companies, facts, interviewers, interviewRounds, personDetails, roles, roundInterviewers } from "@/lib/db/schema";
import { interviewPage } from "@/lib/services/interview-page";
import { readPersonInsights, readRoundInsights, tryPersonInsights } from "@/lib/services/person-insights";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: fictional companies and people.

const NOW = new Date("2026-06-01T12:00:00Z");
const PROFILE = {
  headline: "VP of Revenue at Northwind Ledger",
  roles: ["VP of Revenue at Northwind Ledger (2023 to present)", "Support engineer at Fernbrook (2009 to 2012)"],
  education: ["BSc, Alder University"],
  summary: "Ana leads revenue. Ana started in support.",
};

describe("resolvePersonInsights", () => {
  const req: PersonInsightsRequest = { name: "Ana Ruiz", role: "Hiring manager", title: null, company: "Northwind Ledger", profile: PROFILE, shared: [], facts: [{ id: "f1", text: "Started in support at Larkspur" }] };
  const run = (out: Partial<PersonInsightsOutput>) => resolvePersonInsights({ points: [], cares: [], common: [], ...out }, req, NOW);

  it("keeps common ground only when it cites a fact it was sent and words from the profile", () => {
    const { common } = run({
      common: [
        { text: "You both ran sales", fact: "F2", theirs: "Support engineer at Fernbrook" },
        { text: "You both sailed", fact: "F1", theirs: "sails every weekend" },
        { text: "You both did port work", fact: "F1", theirs: "port engineer at Fernbrook" },
        { text: "You both started in support.", fact: "F1", theirs: "Support engineer at Fernbrook" },
      ],
    });
    expect(common).toEqual([{ text: "You both started in support", factId: "f1", theirs: "Support engineer at Fernbrook" }]);
  });

  it("drops empty and repeated lines, and caps each list", () => {
    const out = run({ points: ["Leads revenue.", "leads revenue", " "], cares: ["a", "b", "c", "d", "e"] });
    expect(out.points).toEqual(["Leads revenue"]);
    expect(out.cares).toHaveLength(4);
  });
});

describe("reading the people on an interview", () => {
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

  function seed() {
    const { db } = ctx.database;
    const co = db.insert(companies).values({ name: "Northwind Ledger" }).returning().get();
    const job = db.insert(roles).values({ companyId: co.id, title: "Director" }).returning().get();
    const round = db.insert(interviewRounds).values({ roleId: job.id, name: "Panel", date: "2099-06-01" }).returning().get();
    const ana = db.insert(interviewers).values({ name: "Ana Ruiz", companyId: co.id, interviewRole: "Hiring manager", profile: PROFILE, profileAt: NOW }).returning().get();
    const ben = db.insert(interviewers).values({ name: "Ben Okafor", companyId: co.id }).returning().get();
    for (const p of [ana, ben]) db.insert(roundInterviewers).values({ roundId: round.id, interviewerId: p.id }).run();
    db.insert(personDetails)
      .values([
        { interviewerId: ana.id, kind: "priorities", detail: "Fewer handoffs" },
        { interviewerId: ana.id, kind: "personal", detail: "Training for a marathon" },
      ])
      .run();
    const fact = db.insert(facts).values({ type: "role", text: "Started in support at Larkspur", verified: true }).returning().get();
    db.insert(facts)
      .values([
        { type: "role", text: "An unchecked claim" },
        { type: "recommendation", text: "A kind quote", verified: true },
      ])
      .run();
    return { jobId: job.id, roundId: round.id, ana: ana.id, ben: ben.id, factId: fact.id };
  }
  function fake(during?: () => void) {
    const sent: string[] = [];
    const client = {
      async generateStructured(req: { input: string }) {
        sent.push(req.input);
        during?.();
        return { data: { points: ["Leads revenue"], cares: ["Fewer handoffs"], common: [{ text: "You both started in support", fact: "F1", theirs: "Support engineer at Fernbrook" }] }, usage: {}, model: "fake" };
      },
    } as unknown as ClaudeClient;
    return { client, sent };
  }
  const profileOf = (id: string) => ctx.database.db.select().from(interviewers).where(eq(interviewers.id, id)).get()?.profile;

  it("reads everyone with a profile, and sends no personal details or unverified facts", async () => {
    const x = seed();
    const { client, sent } = fake();
    expect(await readRoundInsights(ctx.database.db, client, x.roundId, null, NOW)).toBe(1);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("Fewer handoffs");
    for (const kept of ["marathon", "unchecked claim", "kind quote"]) expect(sent[0]).not.toContain(kept);
    expect(profileOf(x.ana)).toMatchObject({ ...PROFILE, insights: { cares: ["Fewer handoffs"], common: [{ factId: x.factId }] } });
    await expect(readRoundInsights(ctx.database.db, client, x.roundId, x.ben)).rejects.toThrow(/LinkedIn PDF/);
  });

  it("hides common ground once its fact is no longer verified", async () => {
    const x = seed();
    const { db } = ctx.database;
    await readPersonInsights(db, fake().client, x.ana, NOW);
    const shown = () => interviewPage(db, x.jobId, x.roundId).people.find((p) => p.id === x.ana)?.profile?.insights?.common.length;
    expect(shown()).toBe(1);
    db.update(facts).set({ verified: false }).where(eq(facts.id, x.factId)).run();
    expect(shown()).toBe(0);
  });

  it("does not bring back a profile removed while the AI worked", async () => {
    const x = seed();
    const { db } = ctx.database;
    const { client } = fake(() => db.update(interviewers).set({ profile: null, profileAt: null }).where(eq(interviewers.id, x.ana)).run());
    await readPersonInsights(db, client, x.ana, NOW);
    expect(profileOf(x.ana)).toBeNull();
  });

  it("keeps the summary when the read after a PDF fails", async () => {
    const x = seed();
    const failing = { generateStructured: () => Promise.reject(new Error("offline")) } as unknown as ClaudeClient;
    expect(await tryPersonInsights(ctx.database.db, failing, x.ana)).toBe(false);
    expect(profileOf(x.ana)).toEqual(PROFILE);
  });
});
