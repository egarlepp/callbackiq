import type Anthropic from "@anthropic-ai/sdk";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { composeInput, resolveCompose } from "@/lib/ai/cheat-sheet";
import { ClaudeClient } from "@/lib/ai/client";
import { resolveStructure, structureInput } from "@/lib/ai/role-structure";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { EXTRA_KEYS } from "@/lib/cheatsheet/extras";
import { sectionForHeading } from "@/lib/cheatsheet/import";
import { normalizeContent, planTitle, sectionByKey, sheetToText } from "@/lib/cheatsheet/model";
import { contextBlock, promptPackText, type SheetContext } from "@/lib/cheatsheet/prompt";
import {
  baseLines,
  clampHandsOn,
  INDUSTRIES,
  LEVELS,
  LINE_KEYS,
  LINE_MAX,
  mergeLines,
  newProfile,
  normalizeProfile,
  parseBand,
  profileBrief,
  ROLES,
  storySplit,
  undoUpdate,
  updatePreview,
  withHead,
  withLevel,
  withUpdate,
  type SheetProfile,
  type StructureLine,
} from "@/lib/cheatsheet/role-profile";
import { stageOf } from "@/lib/cheatsheet/stage";
import { loadConfig } from "@/lib/config";
import { ROUND_KINDS } from "@/lib/jobs/round-catalog";
import { sheetContext, roundRef } from "@/lib/services/cheat-sheets";
import { createJob, getJob } from "@/lib/services/jobs";
import { deleteSavedProfile, getJobProfile, listSavedProfiles, saveJobProfile, saveProfileAs, undoStructure, updateStructure } from "@/lib/services/role-profiles";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: fictional companies, people and candidate.
const SECURITY = { key: "security-engineer", name: "Security Engineer" };
const NETWORK = { key: "network-engineer", name: "Network Engineer" };
const CYBER = { key: "cybersecurity", name: "Cybersecurity" };

const active = (p: SheetProfile): SheetProfile => ({ ...p, active: true });
const line = (p: SheetProfile, key: string): StructureLine => p.lines.find((l) => l.key === key) as StructureLine;
const edit = (p: SheetProfile, key: string, change: Partial<StructureLine>): SheetProfile => ({ ...p, lines: p.lines.map((l) => (l.key === key ? { ...l, ...change } : l)) });
const round = (name: string) => {
  const s = stageOf({ name }, null, null, []);
  return { kindKey: s.kindKey, group: s.group, plan: s.plan === "pov" ? "ninety" : s.plan } as const;
};

describe("role profile catalogs", () => {
  it("fills every listed role and industry, and shows example titles for every level", () => {
    for (const r of ROLES) {
      for (const text of [r.label, r.stories, r.numbers, r.topics, r.fundamentals, r.peers, r.pov, r.work.title]) expect(text.length, r.key).toBeGreaterThan(3);
      expect(r.work.steps.length, r.key).toBeGreaterThanOrEqual(3);
      // Measures are named, never given as figures.
      expect(r.numbers, r.key).not.toMatch(/\d/);
    }
    expect(new Set(ROLES.map((r) => r.key)).size).toBe(ROLES.length);
    expect(ROLES.map((r) => r.label)).toEqual(expect.arrayContaining(["Sales Engineer", "Network Engineer", "Forward Deployed Engineer", "Professional Services Consultant", "Teacher"]));
    expect(INDUSTRIES.map((i) => i.label)).toEqual(expect.arrayContaining(["Cybersecurity", "Physical security", "Education"]));
    expect(LEVELS.map((l) => [l.key, l.handsOn])).toEqual([["ic", 100], ["player", 70], ["manager", 20], ["executive", 5]]);
    expect(LEVELS.find((l) => l.key === "executive")?.titles).toMatch(/Director.*VP.*SVP/);
    for (const l of LEVELS) expect(l.titles.split(",").length).toBeGreaterThanOrEqual(3);
  });

  it("keeps every round kind the profile rules name in the round catalog", () => {
    const keys = new Set(ROUND_KINDS.map((k) => k.key));
    for (const k of ["executive", "skip-level", "founder", "board", "meet-team", "peer", "panel", "technical"]) expect(keys.has(k), k).toBe(true);
  });

  it("has Topics and depth and Fundamentals to refresh as sections any sheet can add", () => {
    expect(EXTRA_KEYS).toEqual(expect.arrayContaining(["topics", "fundamentals"]));
    expect(sectionByKey.get("topics")).toMatchObject({ optional: true, kind: "plan" });
    expect(sectionByKey.get("fundamentals")).toMatchObject({ optional: true, kind: "plan" });
    expect(sectionForHeading("Topics and depth")).toBe("topics");
    expect(sectionForHeading("Fundamentals to refresh")).toBe("fundamentals");
  });
});

describe("hands-on share and story split", () => {
  it("clamps the share to 0 to 100 in steps of 5", () => {
    expect(clampHandsOn("42", 70)).toBe(40);
    expect(clampHandsOn(140, 70)).toBe(100);
    expect(clampHandsOn(-5, 70)).toBe(0);
    expect(clampHandsOn("", 70)).toBe(70);
    expect(clampHandsOn("lots", 20)).toBe(20);
  });

  it("splits five story cards by the share, for any level", () => {
    expect(storySplit(100)).toEqual({ own: 5, team: 0 });
    expect(storySplit(70)).toEqual({ own: 4, team: 1 });
    expect(storySplit(50)).toEqual({ own: 3, team: 2 });
    expect(storySplit(40)).toEqual({ own: 2, team: 3 });
    expect(storySplit(20)).toEqual({ own: 1, team: 4 });
    // Any share short of all or nothing keeps at least one card of each kind.
    expect(storySplit(5)).toEqual({ own: 1, team: 4 });
    expect(storySplit(95)).toEqual({ own: 4, team: 1 });
    expect(storySplit(0)).toEqual({ own: 0, team: 5 });
  });
});

describe("structure lines", () => {
  it("builds a role's lines for an individual contributor with no leader wording", () => {
    const p = newProfile(NETWORK);
    expect(p.active).toBe(false);
    expect(p.lines.map((l) => l.key)).toEqual([...LINE_KEYS]);
    expect(line(p, "stories").text).toBe("Incidents and changes");
    expect(line(p, "managerBand").text).toBe("First 90 days as a Network Engineer: Learn the network, Shadow on-call, Own a change window, What you would report");
    expect(line(p, "workBand").text).toBe("Scenario walk-through: Clarify, Isolate, Fix, Prevent");
    expect(line(p, "team").text).toBe("Peer engineers and on-call partners");
    expect(line(p, "pov").on).toBe(false);
    expect(line(p, "topics").on).toBe(true);
    expect(line(p, "compliance").on).toBe(false);
    expect(p.lines.map((l) => l.text).join(" ")).not.toMatch(/team you led|report to you|Teams you built/);
  });

  it("changes stories, bands and the team with the level, and technical sections with the share", () => {
    const player = withLevel(newProfile(SECURITY, CYBER), "player", 70);
    expect(line(player, "stories").text).toBe("Incidents you handled, and the team you led");
    expect(line(player, "team").text).toMatch(/and the people you would lead$/);
    expect(line(player, "topics").on).toBe(true);
    const manager = withLevel(player, "manager", 20);
    expect(line(manager, "stories").text).toBe("Teams you built");
    expect(line(manager, "team").text).toBe("The people who would report to you");
    expect(line(manager, "topics").on).toBe(false);
    const exec = withLevel(manager, "executive", 5);
    expect(line(exec, "pov")).toMatchObject({ on: true });
    // A hands-on executive keeps the technical sections.
    expect(line(withLevel(manager, "executive", 40), "topics").on).toBe(true);
    // The industry turns on its sections and adds its terms.
    expect(line(player, "compliance")).toMatchObject({ on: true, source: "industry", text: "SOC 2, ISO 27001, incident reporting rules" });
    expect(line(player, "terms").text).toContain("dwell time");
  });

  it("leaves an edited line and a changed tick alone when the level moves", () => {
    let p = newProfile(SECURITY);
    p = edit(p, "stories", { text: "Detections I shipped", source: "you" });
    p = edit(p, "team", { on: false });
    const next = withLevel(p, "manager", 20);
    expect(line(next, "stories").text).toBe("Detections I shipped");
    expect(line(next, "team")).toMatchObject({ on: false, text: "The people who would report to you" });
  });

  it("starts a typed role from a plain structure with its own name", () => {
    const p = newProfile({ key: null, name: "Detection Engineer" });
    expect(line(p, "managerBand").text).toMatch(/^First 90 days as a Detection Engineer: /);
    expect(line(p, "stories").text).toBe("Work you delivered");
  });

  it("reads a band line as a heading and up to four steps", () => {
    expect(parseBand("Scenario walk-through: Clarify, Isolate; Fix, Prevent, Extra")).toEqual({ title: "Scenario walk-through", steps: ["Clarify", "Isolate", "Fix", "Prevent"] });
    expect(parseBand("Just a heading")).toEqual({ title: "Just a heading", steps: [] });
    expect(parseBand(`${"x".repeat(80)}: a`).title).toHaveLength(48);
  });

  it("normalizes whatever is stored: known keys once, clipped, with a role", () => {
    expect(normalizeProfile(null)).toBeNull();
    expect(normalizeProfile({ role: { key: null, name: "  " }, level: "ic" })).toBeNull();
    const p = normalizeProfile({
      role: { key: "no-such-role", name: " Field   CTO " },
      industry: { key: "no-such", name: "Insurance" },
      level: "boss",
      handsOn: "63",
      spec: { work: "a\nb", extra: "ignored" },
      lines: [{ key: "stories", on: true, text: "x".repeat(400), source: "nobody" }, { key: "stories", on: false, text: "second" }, { key: "evil", on: true, text: "nope" }],
      custom: { title: "Partners", ask: "" },
      active: "yes",
    });
    expect(p).toMatchObject({ role: { key: null, name: "Field CTO" }, industry: { key: null, name: "Insurance" }, level: "ic", handsOn: 65, active: false, custom: null });
    expect(p?.spec).toEqual({ work: "a b", tests: "", good: "", avoid: "" });
    expect(p?.lines.map((l) => l.key)).toEqual([...LINE_KEYS]);
    expect(line(p as SheetProfile, "stories")).toMatchObject({ on: true, source: "you" });
    expect(line(p as SheetProfile, "stories").text).toHaveLength(LINE_MAX);
    // A listed key wins over a stale name.
    expect(normalizeProfile({ role: { key: "teacher", name: "Old name" }, level: "ic" })?.role).toEqual({ key: "teacher", name: "Teacher" });
  });
});

describe("changing the role or industry", () => {
  it("takes the new role's lines at once while nothing was edited", () => {
    const p = withHead(newProfile(SECURITY), { role: NETWORK });
    expect(p.stale).toBeUndefined();
    expect(line(p, "stories").text).toBe("Incidents and changes");
  });

  it("marks the profile stale, keeping the lines, once the user has edited or ticked", () => {
    const edited = active(edit(newProfile(SECURITY, CYBER), "stack", { on: true }));
    const p = withHead(edited, { role: NETWORK });
    expect(p.stale).toEqual({ field: "role", from: "Security Engineer" });
    // Sheets stop following it until it is updated or reviewed again.
    expect(p.active).toBe(false);
    expect(line(p, "stories").text).toBe("Incidents you handled");
    const i = withHead(edited, { industry: null });
    expect(i.stale).toEqual({ field: "industry", from: "Cybersecurity" });
    expect(withHead(edited, { role: SECURITY })).toBe(edited);
    expect(updatePreview(p.lines, baseLines(p))).toEqual(expect.arrayContaining(['Stories: "Incidents you handled" becomes "Incidents and changes"']));
  });

  it("offers two updates: one keeps edits and ticks, one overwrites everything", () => {
    let p = newProfile(SECURITY, CYBER);
    p = edit(p, "stories", { text: "Detections I shipped", source: "you" });
    p = edit(p, "risks", { on: false });
    p = { ...withHead(p, { role: NETWORK }), custom: { title: "Partners", ask: "their resellers" } };
    const next = baseLines(p);

    const kept = withUpdate(p, { lines: next }, "keep");
    expect(line(kept, "stories")).toMatchObject({ text: "Detections I shipped", source: "you" });
    expect(line(kept, "risks").on).toBe(false);
    expect(line(kept, "workBand").text).toBe("Scenario walk-through: Clarify, Isolate, Fix, Prevent");
    expect(kept.custom).toEqual({ title: "Partners", ask: "their resellers" });

    const over = withUpdate(p, { lines: next }, "overwrite");
    expect(line(over, "stories").text).toBe("Incidents and changes");
    expect(line(over, "risks").on).toBe(true);
    expect(over.custom).toBeNull();

    // Either way: the stale mark is gone, a fresh review is needed, and Undo has the old lines.
    for (const u of [kept, over]) {
      expect(u.stale).toBeUndefined();
      expect(u.active).toBe(false);
      expect(undoUpdate(u).lines).toEqual(p.lines);
      expect(undoUpdate(u).custom).toEqual(p.custom);
      expect(undoUpdate(u).previous).toBeUndefined();
    }
    expect(mergeLines(p.lines, next, "overwrite")).toEqual(next);
  });
});

describe("what a profile changes on a sheet", () => {
  const base = withLevel(newProfile(SECURITY, CYBER), "player", 70);

  it("changes nothing until the profile is saved in review", () => {
    expect(profileBrief(base, round("Hiring manager interview"))).toBeNull();
    expect(profileBrief(null, round("Hiring manager interview"))).toBeNull();
  });

  it("sets the band's kind, heading and steps from the round and the saved lines", () => {
    const p = active(base);
    expect(profileBrief(p, round("Hiring manager interview"))?.band).toEqual({ kind: "ninety", title: "First 90 days", steps: ["Your own work", "The team", "What you would change", "What you would report"] });
    expect(profileBrief(p, round("Case study"))?.band).toMatchObject({ kind: "case", title: "Incident walk-through", steps: ["Detect", "Contain", "Eradicate", "Recover"] });
    // A recruiter screen has no band with or without a profile.
    expect(profileBrief(p, round("Recruiter screen"))).not.toHaveProperty("band");
    // Executive rounds get a point of view only when that line is on; otherwise the hiring manager band.
    expect(profileBrief(p, round("Executive interview"))?.band?.kind).toBe("ninety");
    expect(profileBrief(edit(p, "pov", { on: true }), round("Executive interview"))?.band).toEqual({ kind: "pov", title: "Your point of view", steps: ["Where risk reduction and what to measure stands today", "What you would change", "How you would measure it"] });
    // A band the user unticked is off for its rounds.
    const off = profileBrief(edit(p, "workBand", { on: false }), round("Case study"));
    expect(off?.band).toBeNull();
    expect(off?.lines.join("\n")).toContain("Leave the plan section empty");
  });

  it("writes prompt lines for the role, the level's story split and the user's specification", () => {
    const p = active({ ...base, spec: { work: "Write and tune detections.", tests: "", good: "", avoid: "No sales language." } });
    const text = (profileBrief(p, round("Hiring manager interview"))?.lines ?? []).join("\n");
    expect(text).toContain("Role: Security Engineer, in Cybersecurity. Level: Player coach, about 70% hands-on work.");
    expect(text).toContain("of five cards, 4 about the candidate's own hands-on work and 1 about leading people");
    expect(text).toContain('Write the plan section as "First 90 days"');
    expect(text).toContain("What the work is, in the candidate's words: Write and tune detections.");
    expect(text).toContain("Leave out, or never say, in the candidate's words: No sales language.");
    expect(text).toContain("every rule of the sheet still applies");
    // Topics are for technical rounds; the team line for rounds with the team.
    expect(text).not.toContain("Topics this role is tested on");
    expect(profileBrief(p, round("Technical interview"))?.lines.join("\n")).toContain("Topics this role is tested on: Detection, cloud, identity, response.");
    expect(profileBrief(p, round("Meet your team"))?.lines.join("\n")).toMatch(/"the team" means: .*the people you would lead/);
    // For an individual contributor the catalog's "future direct reports" reading is overruled.
    expect(profileBrief(active(newProfile(NETWORK)), round("Meet your team"))?.lines.join("\n")).toContain("nobody here would report to the candidate");
  });

  it("turns sections off and picks a new sheet's ticked sections, in code", () => {
    const p = active({ ...edit(edit(base, "stories", { on: false }), "risks", { on: false }), custom: { title: "Partners", ask: "their resellers" } });
    const hm = profileBrief(p, round("Hiring manager interview"));
    expect(hm?.off).toEqual(["stories", "risks"]);
    expect(hm?.lines.join("\n")).not.toContain("Stories for this role");
    expect(hm?.extras).toEqual({ keys: ["terms", "compliance", "numbers"], custom: { title: "Partners", ask: "their resellers" } });
    expect(profileBrief(p, round("Technical interview"))?.extras.keys).toEqual(["terms", "compliance", "numbers", "topics", "fundamentals"]);
    expect(profileBrief(active(base), round("Hiring manager interview"))?.off).toEqual([]);
  });
});

const sheetCtx = (over: Partial<SheetContext> = {}): SheetContext => ({
  company: "Halden Grid",
  roleTitle: "Lead Detection Engineer",
  round: { name: "Technical interview", date: "2027-01-13", time: "14:00", notes: null },
  interviewers: [{ name: "Sam Okoro", title: null, role: "Hiring manager", profile: null }],
  jobBrief: null,
  verifiedFacts: [],
  bestAnswers: [],
  bankQuestions: [],
  earlierClaims: [],
  stage: null,
  ...over,
});

describe("a sheet built with a profile", () => {
  const profile = active(withLevel(newProfile(SECURITY, CYBER), "player", 70));
  const l = (label: string, text: string) => ({ label, text, facts: [], research: [], estimate: false, gap: null });
  const research = { items: [], sources: [], searchCount: 0 };
  const withProfile = (name: string, p: SheetProfile = profile): SheetContext => {
    const stage = stageOf({ name }, null, null, []);
    const brief = profileBrief(p, { kindKey: stage.kindKey, group: stage.group, plan: stage.plan === "pov" ? "ninety" : stage.plan });
    return sheetCtx({
      round: { name, date: "2027-01-13", time: null, notes: null },
      profile: brief,
      stage: brief?.band ? { ...stage, plan: brief.band.kind, band: { title: brief.band.title, steps: brief.band.steps } } : brief?.band === null ? { ...stage, plan: null } : stage,
    });
  };

  it("sends the profile's lines once, in place of the standard plan instruction, in both prompts", () => {
    const ctx = withProfile("Case study");
    const block = contextBlock(ctx);
    expect(block).toContain("Role profile, set by the candidate for this job.");
    expect(block).toContain('Write the plan section as "Incident walk-through"');
    expect(block).not.toMatch(/Write the plan section for a case-study round/);
    expect(composeInput(ctx, research)).toContain("Role: Security Engineer, in Cybersecurity.");
    expect(promptPackText(ctx)).toContain('Write the plan section as "Incident walk-through"');
    // With no profile nothing changes.
    expect(contextBlock(sheetCtx({ stage: stageOf({ name: "Case study" }, null, null, []) }))).toMatch(/Write the plan section for a case-study round/);
  });

  it("gives the band the profile's heading, drops sections the profile turns off, and ignores a plan for an unticked band", () => {
    const out = { headline: "h", pills: [], sections: { plan: [l("Detect", "Name the signal first.")], stories: [l("An outage", "Told for Sam.")], risks: [l("Depth", "Own it.")] } } as never;
    const kase = normalizeContent(resolveCompose(out, withProfile("Case study"), research), 0, "generated");
    expect(kase).toMatchObject({ planKind: "case", planTitle: "Incident walk-through" });
    expect(planTitle(kase)).toBe("Incident walk-through");
    expect(sheetToText(kase, [])).toContain("## Incident walk-through");
    expect(kase.sections.stories).toHaveLength(1);

    const noStories = edit(edit(profile, "stories", { on: false }), "workBand", { on: false });
    const cut = resolveCompose(out, withProfile("Case study", noStories), research);
    expect(cut.sections.stories).toBeUndefined();
    expect(cut.sections.plan).toBeUndefined();
    expect(cut.planTitle).toBeUndefined();
    expect(cut.sections.risks).toHaveLength(1);

    const pov = resolveCompose(out, withProfile("Executive interview", edit(profile, "pov", { on: true })), research);
    expect(pov.planKind).toBe("pov");
    expect(planTitle(normalizeContent(pov, 0, "generated"))).toBe("Your point of view");
    // A sheet with no profile keeps the round kind's heading.
    expect(planTitle({ planKind: "case" })).toBe("Likely prompt and structure");
  });
});

describe("Claude's structure proposal", () => {
  const profile = { ...newProfile({ key: null, name: "Detection Engineer" }, CYBER), spec: { work: "Write and tune detections.", tests: "A live investigation.", good: "", avoid: "No quota language." } };

  it("sends only the role, the specification, the job's title and competencies, and the current lines", () => {
    const input = structureInput({ profile, jobTitle: "Lead Detection Engineer", competencies: ["Detection engineering", "Mentoring"] });
    expect(input).toContain("Role: Detection Engineer");
    expect(input).toContain("Industry: Cybersecurity");
    expect(input).toContain("Level: Individual contributor (You do the work yourself), about 100% hands-on work");
    expect(input).toContain("What the work is: Write and tune detections.");
    expect(input).toContain("Leave out, or never say: No quota language.");
    expect(input).toContain("Competencies: Detection engineering; Mentoring");
    expect(input).toContain("stories (on): Work you delivered");
    expect(input).not.toMatch(/pay|salary/i);
  });

  it("is cut to the known lines and lengths, and never carries pay or contact details", () => {
    const out = {
      lines: [
        { key: "stories" as const, on: true, text: "Detections and investigations: a detection you shipped, an investigation you led" },
        { key: "numbers" as const, on: true, text: "Base salary $180k and bonus" },
        { key: "team" as const, on: true, text: "Write to sam@example.com for details" },
        { key: "workBand" as const, on: true, text: `Investigation walk-through: Triage, Scope, Contain, Report${" and more".repeat(40)}` },
        { key: "managerBand" as const, on: true, text: profile.lines.find((x) => x.key === "managerBand")?.text ?? "" },
      ],
      custom: { title: "On-call", ask: "how their rotation works" },
    };
    const { lines, custom } = resolveStructure(out, profile);
    expect(lines.map((x) => x.key)).toEqual([...LINE_KEYS]);
    const by = new Map(lines.map((x) => [x.key, x]));
    expect(by.get("stories")).toMatchObject({ source: "claude", on: true });
    // Pay and contact details fall back to the app's own line.
    expect(by.get("numbers")?.text).toBe(baseLines(profile).find((x) => x.key === "numbers")?.text);
    expect(by.get("team")?.text).not.toContain("@");
    expect(by.get("workBand")?.text.length).toBeLessThanOrEqual(LINE_MAX);
    // A line Claude left as it was keeps its tag; a key it skipped keeps the app's line.
    expect(by.get("managerBand")?.source).toBe("role");
    expect(by.get("topics")?.text).toBe(baseLines(profile).find((x) => x.key === "topics")?.text);
    expect(custom).toEqual({ title: "On-call", ask: "how their rotation works" });
    expect(resolveStructure({ lines: [], custom: { title: "Pay", ask: "their salary bands" } }, profile).custom).toBeNull();
  });
});

describe("role profiles in the database", () => {
  let runtime: AppRuntime;
  let cleanup: () => void;
  let ctx: UnlockedContext;
  let roleId: string;
  const usage = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0 };

  beforeEach(async () => {
    let dir: string;
    ({ dir, cleanup } = makeTempDir());
    runtime = new AppRuntime(loadConfig({ CALLBACKIQ_DATA_DIR: dir }));
    await runtime.setup(PASSPHRASE, FAST_KDF);
    ctx = runtime.require();
    roleId = await createJob(ctx, {
      company: "Halden Grid",
      role: "Lead Detection Engineer",
      pay: "$999,999 secret pay",
      round: { name: "Case study", date: "2027-01-13", time: "14:00", interviewers: [{ name: "Sam Okoro", role: "Hiring manager" }], notes: null },
    });
  });
  afterEach(() => {
    runtime.lock();
    cleanup();
  });

  it("keeps a job's profile, and sheets follow it only once it is saved in review", () => {
    const { db } = ctx.database;
    expect(getJobProfile(db, roleId)).toBeNull();
    saveJobProfile(db, roleId, withLevel(newProfile(SECURITY, CYBER), "player", 70));
    const roundId = getJob(db, roleId)?.rounds[0]?.id ?? "";
    const ref = roundRef(db, roleId, roundId);
    expect(sheetContext(db, ref).profile).toBeNull();
    expect(sheetContext(db, ref).stage?.band).toBeUndefined();

    saveJobProfile(db, roleId, { ...(getJobProfile(db, roleId) as SheetProfile), active: true });
    const withIt = sheetContext(db, ref);
    expect(withIt.stage).toMatchObject({ plan: "case", band: { title: "Incident walk-through" } });
    expect(withIt.profile?.extras.keys).toEqual(["terms", "compliance", "numbers", "topics", "fundamentals"]);
    expect(contextBlock(withIt)).toContain("Role: Security Engineer, in Cybersecurity.");
    expect(contextBlock(withIt)).not.toContain("999,999");

    saveJobProfile(db, roleId, null);
    expect(sheetContext(db, ref).profile).toBeNull();
    expect(() => saveJobProfile(db, "no-such-job", newProfile(SECURITY))).toThrow(/no longer exists/);
  });

  it("saves a profile under a name for later jobs, replaces one of the same name, and deletes it", () => {
    const { db } = ctx.database;
    const stale = { ...edit(newProfile(SECURITY), "stack", { on: true }), stale: { field: "role" as const, from: "Teacher" } };
    const saved = saveProfileAs(db, "  Detection   Engineer ", stale);
    expect(saved.name).toBe("Detection Engineer");
    expect(saved.profile).toMatchObject({ active: true });
    expect(saved.profile.stale).toBeUndefined();
    saveProfileAs(db, "detection engineer", newProfile(NETWORK));
    expect(listSavedProfiles(db).map((p) => [p.name, p.profile.role.name])).toEqual([["detection engineer", "Network Engineer"]]);
    expect(() => saveProfileAs(db, "   ", newProfile(SECURITY))).toThrow(/name/);
    deleteSavedProfile(db, saved.id);
    expect(listSavedProfiles(db)).toEqual([]);
  });

  it("updates with Claude's proposal or the app's list, keeps or overwrites, and undoes", async () => {
    const { db } = ctx.database;
    let p = newProfile({ key: null, name: "Detection Engineer" }, CYBER);
    p = edit(p, "risks", { text: "Depth in cloud detections", source: "you" });
    saveJobProfile(db, roleId, { ...p, active: true });
    const proposal = { lines: [{ key: "stories", on: true, text: "Detections and investigations" }, { key: "risks", on: true, text: "Scale of the alert pipeline" }], custom: null };
    const parse = vi.fn(async (_body: { system?: unknown; messages: { content: string }[] }) => ({ stop_reason: "end_turn", model: "claude-opus-5-5", usage, parsed_output: proposal }));
    const client = new ClaudeClient({ sdk: { beta: { messages: { parse, create: vi.fn() } } } as unknown as Anthropic });

    const kept = await updateStructure(db, client, { kind: "job", id: roleId }, "keep");
    expect(kept.byClaude).toBe(true);
    expect(line(kept.profile, "stories")).toMatchObject({ text: "Detections and investigations", source: "claude" });
    expect(line(kept.profile, "risks").text).toBe("Depth in cloud detections");
    expect(kept.profile.active).toBe(false);
    const sent = JSON.stringify(parse.mock.calls[0]?.[0]);
    expect(sent).toContain("Lead Detection Engineer");
    expect(sent).not.toContain("999,999");
    expect(sent).not.toContain("Sam Okoro");

    undoStructure(db, { kind: "job", id: roleId });
    expect(line(getJobProfile(db, roleId) as SheetProfile, "stories").text).toBe("Work you delivered");

    const over = await updateStructure(db, client, { kind: "job", id: roleId }, "overwrite");
    expect(line(over.profile, "risks").text).toBe("Scale of the alert pipeline");

    // With no Claude client the app's own list is used.
    const local = await updateStructure(db, null, { kind: "job", id: roleId }, "overwrite");
    expect(local.byClaude).toBe(false);
    expect(line(local.profile, "stories").text).toBe("Work you delivered");
    expect(parse).toHaveBeenCalledTimes(2);
  });
});

describe("docs and wiring for the role structure call", () => {
  const read = (p: string) => readFileSync(path.join(process.cwd(), p), "utf8");

  it("is listed where the app says what goes to Claude", () => {
    expect(read("SECURITY.md")).toContain("| Cheat sheet role structure |");
    expect(read("src/app/settings/page.tsx")).toContain('"Cheat sheet structure"');
    expect(read("docs/GUIDE.md")).toContain("Structure by role");
  });

  it("shows both update buttons, and runs Claude in the background", () => {
    const page = read("src/app/jobs/[roleId]/sheet-profile/builder.tsx");
    expect(page).toContain("Update, keep my edits and ticks");
    expect(page).toContain("Update, overwrite everything");
    const actions = read("src/app/jobs/[roleId]/sheet-profile/actions.ts");
    expect(actions).toContain('feature: "role-structure"');
    expect(actions).toContain("startBackgroundRun(");
  });
});
