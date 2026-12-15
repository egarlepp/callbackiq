import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { companyKey, similarCompanies, similarPeople } from "@/lib/companies/match";
import { companies, interviewers, questions, questionSources, roles, roundInterviewers } from "@/lib/db/schema";
import {
  addPerson,
  CompanyError,
  companyOptions,
  companyPeople,
  deleteCompany,
  deletePerson,
  findOrCreateCompany,
  getCompanyPage,
  groupPeopleByRole,
  listCompanies,
  mergePerson,
  updateCompany,
  updatePerson,
} from "@/lib/services/companies";
import { addRound, createJob, JobError } from "@/lib/services/jobs";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: fictional companies and people.

describe("company and person look-alikes", () => {
  const list = [
    { id: "1", name: "Northwind Ledger, Inc." },
    { id: "2", name: "Contoso Health" },
    { id: "3", name: "Fabrikam" },
  ];

  it("ignores case, punctuation and company suffixes", () => {
    expect(companyKey("The Northwind Ledger Co.")).toBe("northwind ledger");
    expect(similarCompanies("northwind ledger", list)[0]).toEqual({ item: list[0], level: "same" });
  });

  it("points out a near name and ignores unrelated ones", () => {
    expect(similarCompanies("Contoso", list).map((m) => [m.item.id, m.level])).toEqual([["2", "similar"]]);
    expect(similarCompanies("Tailspin Toys", list)).toEqual([]);
    expect(similarCompanies("", list)).toEqual([]);
  });

  it("matches a person with a middle name or an initial added", () => {
    const people = [
      { id: "a", name: "Dana J. Okafor" },
      { id: "b", name: "Sam Rivera" },
    ];
    expect(similarPeople("Dana Okafor", people)).toEqual([{ item: people[0], level: "similar" }]);
    expect(similarPeople("D. Okafor", people)).toEqual([{ item: people[0], level: "similar" }]);
    expect(similarPeople("sam  rivera", people)).toEqual([{ item: people[1], level: "same" }]);
    expect(similarPeople("Sam Ortiz", people)).toEqual([]);
  });
});

describe("companies and their people", () => {
  let cleanup: () => void;
  let runtime: AppRuntime;
  let ctx: UnlockedContext;
  const db = () => ctx.database.db;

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

  it("never adds the same company twice, whatever the spelling", () => {
    const a = findOrCreateCompany(db(), "Northwind Ledger", { website: "northwind.example" });
    const b = findOrCreateCompany(db(), "northwind ledger inc.");
    expect(a.created).toBe(true);
    expect(b).toEqual({ id: a.id, created: false });
    expect(companyOptions(db())).toEqual([expect.objectContaining({ id: a.id, name: "Northwind Ledger", website: "https://northwind.example/" })]);
  });

  it("adds a job under a picked company, and reuses a typed one that already exists", async () => {
    const { id } = findOrCreateCompany(db(), "Contoso Health");
    const picked = await createJob(ctx, { companyId: id, role: "Director of Solutions Engineering", companyUrl: "contoso.example" });
    const typed = await createJob(ctx, { company: "contoso health, inc.", role: "VP, Solutions" });
    const rows = db().select({ id: roles.id, companyId: roles.companyId }).from(roles).all();
    expect(rows.map((r) => r.companyId)).toEqual([id, id]);
    expect(rows.map((r) => r.id).sort()).toEqual([picked, typed].sort());
    expect(db().select().from(companies).all()).toHaveLength(1);
    // The job's company link becomes the company's website when it has none.
    expect(db().select().from(companies).get()?.website).toBe("https://contoso.example/");
    await expect(createJob(ctx, { companyId: "missing", role: "X" })).rejects.toBeInstanceOf(JobError);
    await expect(createJob(ctx, { role: "No company" })).rejects.toThrow(/company/i);
  });

  it("lists companies with their jobs, people and an open-jobs count", async () => {
    const roleId = await createJob(ctx, { company: "Fabrikam", role: "Head of SE", stage: "screen" });
    await createJob(ctx, { company: "Fabrikam", role: "Old role", stage: "applied" });
    db().update(roles).set({ stage: "closed" }).where(eq(roles.title, "Old role")).run();
    addRound(db(), roleId, { name: "Recruiter screen", date: "2030-01-10", time: null, interviewers: [{ name: "Ana Ruiz", role: "Recruiter" }], notes: null });
    const [c] = listCompanies(db());
    expect(c).toMatchObject({ name: "Fabrikam", activeJobs: 1, people: 1 });
    expect(c?.jobs.map((j) => j.title)).toEqual(["Head of SE", "Old role"]);

    const page = getCompanyPage(db(), c?.id ?? "", "2030-01-01");
    expect(page?.jobs[0]).toMatchObject({ title: "Head of SE", interviews: 1, nextInterview: { name: "Recruiter screen", date: "2030-01-10" } });
    expect(page?.jobs[1]?.title).toBe("Old role");
    expect(page?.people[0]).toMatchObject({ name: "Ana Ruiz", interviewRole: "Recruiter", rounds: [expect.objectContaining({ name: "Recruiter screen" })] });
  });

  it("edits a company and refuses a rename onto another company's name", () => {
    const a = findOrCreateCompany(db(), "Tailspin").id;
    findOrCreateCompany(db(), "Wingtip Toys");
    updateCompany(db(), a, { name: "Tailspin Air", website: "tailspin.example", notes: "Met at a meetup", look: { icon: "plane", color: null } });
    const row = db().select().from(companies).where(eq(companies.id, a)).get();
    expect(row).toMatchObject({ name: "Tailspin Air", website: "https://tailspin.example/", notes: "Met at a meetup", icon: "plane" });
    // A null look leaves the icon alone.
    updateCompany(db(), a, { name: "Tailspin Air", website: null, notes: null, look: null });
    expect(db().select().from(companies).where(eq(companies.id, a)).get()?.icon).toBe("plane");
    expect(() => updateCompany(db(), a, { name: "wingtip toys inc" })).toThrow(CompanyError);
  });

  it("deletes only a company with no jobs, and its people with it", async () => {
    const empty = findOrCreateCompany(db(), "Adventure Works").id;
    addPerson(db(), empty, { name: "Lee Park" });
    deleteCompany(db(), empty);
    expect(db().select().from(companies).all()).toHaveLength(0);
    expect(db().select().from(interviewers).all()).toHaveLength(0);

    await createJob(ctx, { company: "Litware", role: "SE Manager" });
    const busy = db().select().from(companies).get()?.id ?? "";
    expect(() => deleteCompany(db(), busy)).toThrow(/still has jobs/);
  });

  it("adds, edits, groups and removes people", () => {
    const co = findOrCreateCompany(db(), "Proseware").id;
    const hm = addPerson(db(), co, { name: "Kai Moreno", title: "VP Sales Engineering", interviewRole: "Hiring manager", team: "Sales Engineering" });
    addPerson(db(), co, { name: "Ana Ruiz", interviewRole: "Recruiter", linkedinUrl: "linkedin.com/in/fictional-ana" });
    addPerson(db(), co, { name: "Rae Chen", interviewRole: "Board advisor" });
    addPerson(db(), co, { name: "Jo Lin" });
    expect(() => addPerson(db(), co, { name: "kai moreno" })).toThrow(/already at this company/);

    const groups = groupPeopleByRole(companyPeople(db(), co));
    expect(groups.map((g) => g.role)).toEqual(["Recruiter", "Hiring manager", "Board advisor", null]);
    expect(companyPeople(db(), co).find((p) => p.name === "Ana Ruiz")?.linkedinUrl).toBe("https://linkedin.com/in/fictional-ana");

    updatePerson(db(), co, hm, { name: "Kai R. Moreno", title: "SVP", interviewRole: "Hiring manager", notes: "Likes numbers" });
    expect(companyPeople(db(), co).find((p) => p.id === hm)).toMatchObject({ name: "Kai R. Moreno", title: "SVP", notes: "Likes numbers", team: null });
    expect(() => updatePerson(db(), co, hm, { name: "Ana Ruiz" })).toThrow(/Merge into Ana Ruiz/);

    const other = findOrCreateCompany(db(), "Elsewhere").id;
    expect(() => deletePerson(db(), other, hm)).toThrow(CompanyError);
    deletePerson(db(), co, hm);
    expect(companyPeople(db(), co)).toHaveLength(3);
  });

  it("merges a duplicate person: interviews and questions move, blanks are filled", async () => {
    const roleId = await createJob(ctx, { company: "Northwind", role: "Director of SE" });
    const roundId = addRound(db(), roleId, { name: "Panel", date: "2030-02-01", time: null, interviewers: [{ name: "Dana Okafor", role: null }], notes: null });
    const co = db().select().from(companies).get()?.id ?? "";
    const dup = companyPeople(db(), co)[0]?.id ?? "";
    const keep = addPerson(db(), co, { name: "Dana J. Okafor", interviewRole: "Peer" });
    db().update(interviewers).set({ title: "Principal SE" }).where(eq(interviewers.id, dup)).run();
    const q = db().insert(questions).values({ text: "Walk me through a demo you rescued.", category: "behavioral" }).returning({ id: questions.id }).get().id;
    db().insert(questionSources).values({ questionId: q, interviewerId: dup, roleId }).run();

    mergePerson(db(), co, dup, keep);
    const people = companyPeople(db(), co);
    expect(people).toHaveLength(1);
    expect(people[0]).toMatchObject({ id: keep, title: "Principal SE", interviewRole: "Peer", questionsAsked: 1 });
    expect(db().select().from(roundInterviewers).where(eq(roundInterviewers.roundId, roundId)).all().map((r) => r.interviewerId)).toEqual([keep]);
    expect(() => mergePerson(db(), co, keep, keep)).toThrow(CompanyError);
  });
});
