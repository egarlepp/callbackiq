import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { interviewers, roles } from "@/lib/db/schema";
import { joinWho, renameInWho, splitWho, whoEntries } from "@/lib/jobs/step-who";
import { addPerson, companyPeople, mergePerson, updatePerson } from "@/lib/services/companies";
import { addStep, bookStep, jobPeople, listProcess, resolveStepWho, updateStep } from "@/lib/services/hiring-process";
import { createJob, getJob } from "@/lib/services/jobs";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: no real companies, people or interviews.
const TODAY = "2026-12-14";

describe("round who text", () => {
  it("splits on semicolons, drops blanks and repeats, and joins back", () => {
    expect(splitWho("Ana Ruiz;  ; ana ruiz; Product lead ")).toEqual(["Ana Ruiz", "Product lead"]);
    expect(splitWho(null)).toEqual([]);
    expect(joinWho(["Ana Ruiz", "Rob, VP Sales", "ANA RUIZ"])).toBe("Ana Ruiz; Rob, VP Sales");
    expect(joinWho(["a;b"])).toBe("a,b");
    expect(joinWho([" ", ""])).toBeNull();
  });

  it("links entries to people at the company by name, ignoring case", () => {
    const people = [{ id: "p1", name: "Ana Ruiz", role: "Hiring manager", title: null }];
    expect(whoEntries("ana ruiz; Product lead", people)).toEqual([
      { name: "Ana Ruiz", person: people[0] },
      { name: "Product lead", person: null },
    ]);
  });

  it("renames a person in place and drops a repeat after a merge", () => {
    expect(renameInWho("Dana Ko; Rob Tan", "Dana Ko", "Dana J. Ko")).toBe("Dana J. Ko; Rob Tan");
    expect(renameInWho("Dana Ko; Dana J. Ko", "Dana Ko", "Dana J. Ko")).toBe("Dana J. Ko");
    expect(renameInWho("Rob Tan", "Dana Ko", "X")).toBe("Rob Tan");
  });
});

describe("a round's who picker", () => {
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

  const job = () => createJob(ctx, { company: "Northwind Ledger", role: "Director of Solutions Engineering" });

  it("picks people at the company, adds new ones, and keeps plain names as names", async () => {
    const { db } = ctx.database;
    const roleId = await job();
    const companyId = getJob(db, roleId)?.companyId;
    if (!companyId) throw new Error("job has no company");
    addPerson(db, companyId, { name: "Ana Ruiz", interviewRole: "Hiring manager", title: "VP Sales" });

    const who = resolveStepWho(db, roleId, ["ana ruiz", "Lee Park", "Two senior SEs"], ["Lee Park"]);
    expect(who).toBe("Ana Ruiz; Lee Park; Two senior SEs");
    expect(companyPeople(db, companyId).map((p) => p.name)).toEqual(["Ana Ruiz", "Lee Park"]);

    const stepId = addStep(db, roleId, { kind: "panel", who });
    const [step] = listProcess(db, roleId, TODAY);
    expect(step?.whoList.map((w) => [w.name, w.person?.role ?? null, Boolean(w.person)])).toEqual([
      ["Ana Ruiz", "Hiring manager", true],
      ["Lee Park", null, true],
      ["Two senior SEs", null, false],
    ]);

    // Asking to add someone already there reuses them, even typed a little differently.
    expect(resolveStepWho(db, roleId, ["Lee  Park"], ["Lee  Park"])).toBe("Lee Park");
    expect(db.select().from(interviewers).all()).toHaveLength(2);

    // Booking with the round's people links them as the interview's interviewers.
    bookStep(db, stepId, { date: "2026-12-20", time: null, interviewers: [{ name: "Ana Ruiz", role: null }], notes: null });
    expect(listProcess(db, roleId, TODAY)[0]?.interview?.people.map((p) => p.name)).toEqual(["Ana Ruiz"]);
  });

  it("keeps new people as names when the job has no company", async () => {
    const { db } = ctx.database;
    // New jobs always have a company; older ones may not.
    const roleId = await job();
    db.update(roles).set({ companyId: null }).where(eq(roles.id, roleId)).run();
    expect(jobPeople(db, roleId).companyId).toBeNull();
    expect(resolveStepWho(db, roleId, ["Lee Park"], ["Lee Park"])).toBe("Lee Park");
    expect(db.select().from(interviewers).all()).toHaveLength(0);
  });

  it("follows a person's rename and merge on planned rounds", async () => {
    const { db } = ctx.database;
    const roleId = await job();
    const companyId = getJob(db, roleId)?.companyId;
    if (!companyId) throw new Error("job has no company");
    const dana = addPerson(db, companyId, { name: "Dana Ko" });
    const danaJ = addPerson(db, companyId, { name: "Dana Jae Kowalski" });
    const stepId = addStep(db, roleId, { kind: "panel", who: "Dana Ko; Rob Tan" });
    updateStep(db, stepId, { kind: "panel", who: "Dana Ko; Rob Tan; Dana Jae Kowalski" });

    updatePerson(db, companyId, dana, { name: "Dana K. Ko" });
    expect(listProcess(db, roleId, TODAY)[0]?.who).toBe("Dana K. Ko; Rob Tan; Dana Jae Kowalski");

    mergePerson(db, companyId, danaJ, dana);
    expect(listProcess(db, roleId, TODAY)[0]?.who).toBe("Dana K. Ko; Rob Tan");
  });
});
