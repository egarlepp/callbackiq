import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { eq, sql } from "drizzle-orm";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { newProfile } from "@/lib/cheatsheet/role-profile";
import { loadConfig } from "@/lib/config";
import { answerLibrary, roleProfiles, roles } from "@/lib/db/schema";
import { addQuestion } from "@/lib/services/bank";
import { createJob } from "@/lib/services/jobs";
import {
  addRole,
  applySuggestedCategories,
  categoryRoleGrid,
  getRole,
  listRoles,
  moveRoleCategory,
  removeRoleCategory,
  renameRole,
  roleCategoriesForJob,
  setRoleCategory,
  suggestedCategoryNames,
  unaddedListedRoles,
} from "@/lib/services/role-library";
import {
  deleteSavedProfile,
  getJobProfile,
  getJobProfileState,
  getTargetProfile,
  linkJobToRole,
  parseTarget,
  saveJobProfile,
  saveTargetProfile,
  targetKey,
} from "@/lib/services/role-profiles";
import { listCategories, matchCategory } from "@/lib/services/work-categories";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

describe("roles page", () => {
  let cleanup: () => void;
  let runtime: AppRuntime;
  let ctx: UnlockedContext;
  let jobId: string;
  beforeEach(async () => {
    let dir: string;
    ({ dir, cleanup } = makeTempDir());
    runtime = new AppRuntime(loadConfig({ CALLBACKIQ_DATA_DIR: dir }));
    await runtime.setup(PASSPHRASE, FAST_KDF);
    ctx = runtime.require();
    jobId = await createJob(ctx, { company: "Brightwater Analytics", role: "Director of Sales Engineering", pay: null, round: null });
  });
  afterEach(() => {
    runtime.lock();
    cleanup();
  });

  const idOf = (name: string) => {
    const c = matchCategory(listCategories(ctx.database.db, { includeArchived: true }), name);
    if (!c) throw new Error(`no category ${name}`);
    return c.id;
  };

  it("suggests the work's categories, and leading ones by level, core first", () => {
    const ic = suggestedCategoryNames({ role: { key: "sales-engineer", name: "Sales Engineer" }, level: "ic" });
    expect(ic.filter((c) => c.weight === "core").map((c) => c.name)).toEqual(["Demo capability", "Technical depth", "Deal execution", "Customer trust"]);
    const mgr = suggestedCategoryNames({ role: { key: "sales-engineer", name: "Sales Engineer" }, level: "manager" });
    const core = mgr.filter((c) => c.weight === "core").map((c) => c.name);
    expect(core).toEqual(["Demo capability", "Hiring", "Coaching", "Performance issues"]);
    expect(mgr.find((c) => c.name === "Technical depth")?.weight).toBe("sometimes");
    expect(new Set(mgr.map((c) => c.name)).size).toBe(mgr.length);
    const own = suggestedCategoryNames({ role: { key: null, name: "Detection Engineer" }, level: "ic" });
    expect(own.map((c) => c.name)).toEqual(["Collaboration", "Technical depth"]);
  });

  it("adds a role with its usual categories, refuses a second of the same name, renames", () => {
    const db = ctx.database.db;
    const id = addRole(db, { base: "sales-engineer", name: "Sales engineering leader", level: "manager", industry: "software" });
    const role = getRole(db, id);
    expect(role?.profile).toMatchObject({ role: { key: "sales-engineer" }, level: "manager", handsOn: 20, industry: { key: "software" }, active: true });
    expect(role?.categories.map((c) => [c.category.name, c.weight])).toContainEqual(["Hiring", "core"]);
    expect(role?.categories[0]?.category.name).toBe("Demo capability");
    expect(() => addRole(db, { name: "sales ENGINEERING leader", level: "ic" })).toThrow(/already have a role/);
    expect(() => addRole(db, { name: "", level: "ic" })).toThrow(/Type a name/);
    expect(unaddedListedRoles(db).some((r) => r.key === "sales-engineer")).toBe(false);
    // Adding the usual ones again changes nothing.
    expect(applySuggestedCategories(db, id)).toBe(0);
    renameRole(db, id, "SE leader");
    expect(listRoles(db).map((r) => r.name)).toEqual(["SE leader"]);
  });

  it("orders, reweights and removes categories, and counts coverage, asks and gaps", () => {
    const db = ctx.database.db;
    const id = addRole(db, { name: "Enablement lead", level: "ic" });
    for (const c of getRole(db, id)?.categories ?? []) removeRoleCategory(db, id, c.category.id);
    setRoleCategory(db, id, idOf("Enablement"), "core");
    setRoleCategory(db, id, idOf("Coaching"), "core");
    setRoleCategory(db, id, idOf("Strategy"), "sometimes");
    moveRoleCategory(db, id, idOf("Coaching"), "up");
    setRoleCategory(db, id, idOf("Enablement"), "sometimes");
    let role = getRole(db, id);
    expect(role?.categories.map((c) => [c.category.name, c.weight])).toEqual([
      ["Coaching", "core"],
      ["Enablement", "sometimes"],
      ["Strategy", "sometimes"],
    ]);

    linkJobToRole(db, jobId, id, { follow: true });
    const a = addQuestion(db, { text: "How do you coach a new engineer through their first demo?", category: "behavioral", categories: [idOf("Coaching")], roleId: jobId }).questionId;
    addQuestion(db, { text: "How do you give feedback that sticks?", category: "behavioral", categories: [idOf("Coaching")] });
    db.insert(answerLibrary).values({ questionId: a, answer: [], status: "verified", verifiedAt: new Date() }).run();

    role = getRole(db, id);
    const coaching = role?.categories[0];
    expect(coaching).toMatchObject({ questions: 2, verified: 1, coverage: 50, askedTimes: 1, askedCompanies: 1 });
    expect(role?.jobs.map((j) => j.id)).toEqual([jobId]);
    // Coaching is at 50%, so not a gap; Strategy is only "sometimes".
    expect(role?.gaps).toEqual([]);
    setRoleCategory(db, id, idOf("Strategy"), "core");
    expect(getRole(db, id)?.gaps.map((g) => g.category.name)).toEqual(["Strategy"]);

    expect(categoryRoleGrid(db).get(idOf("Coaching"))?.get(id)).toBe("core");
    expect(roleCategoriesForJob(db, jobId)).toEqual({ roleName: "Enablement lead", ids: [idOf("Coaching"), idOf("Strategy"), idOf("Enablement")] });
    expect(roleCategoriesForJob(db, null)).toBeNull();
  });

  it("lets a job follow a role, keep its own version, and go back", () => {
    const db = ctx.database.db;
    const id = addRole(db, { base: "network-engineer", level: "ic" });
    expect(getJobProfile(db, jobId)).toBeNull();
    linkJobToRole(db, jobId, id, { follow: true });
    expect(getJobProfileState(db, jobId)).toMatchObject({ own: false, role: { id, name: "Network Engineer" } });
    expect(getJobProfile(db, jobId)?.role.key).toBe("network-engineer");

    // Editing the role reaches the job that follows it.
    const role = getTargetProfile(db, parseTarget(targetKey({ kind: "role", id })));
    saveTargetProfile(db, { kind: "role", id }, { ...role!, handsOn: 60 });
    expect(getJobProfile(db, jobId)?.handsOn).toBe(60);

    // Editing on the job makes its own version, which the role no longer changes.
    saveTargetProfile(db, { kind: "job", id: jobId }, { ...getJobProfile(db, jobId)!, handsOn: 90 });
    saveTargetProfile(db, { kind: "role", id }, { ...role!, handsOn: 40 });
    expect(getJobProfileState(db, jobId)).toMatchObject({ own: true, profile: { handsOn: 90 } });
    expect(getRole(db, id)?.jobs).toMatchObject([{ id: jobId, own: true }]);

    linkJobToRole(db, jobId, id, { follow: true });
    expect(getJobProfileState(db, jobId)).toMatchObject({ own: false, profile: { handsOn: 40 } });
    expect(() => parseTarget("company:x")).toThrow();
  });

  it("deleting a role leaves its jobs a copy of the structure", () => {
    const db = ctx.database.db;
    const id = addRole(db, { base: "teacher", level: "player", industry: "education" });
    linkJobToRole(db, jobId, id, { follow: true });
    const other = db.insert(roles).values({ title: "Head of Department" }).returning({ id: roles.id }).get().id;
    linkJobToRole(db, other, id);
    saveJobProfile(db, other, { ...newProfile({ key: null, name: "Department head" }), active: true });
    deleteSavedProfile(db, id);
    expect(getRole(db, id)).toBeNull();
    expect(getJobProfileState(db, jobId)).toMatchObject({ own: true, role: null, profile: { role: { key: "teacher" }, level: "player" } });
    expect(getJobProfile(db, other)?.role.name).toBe("Department head");
    expect(db.select({ link: roles.roleProfileId }).from(roles).where(eq(roles.id, other)).get()?.link).toBeNull();
  });

  it("links jobs to the saved profile of the same name when the migration runs", () => {
    const db = ctx.database.db;
    const saved = db.insert(roleProfiles).values({ name: "Detection Engineer", profile: { ...newProfile({ key: null, name: "Detection Engineer" }), active: true } }).returning({ id: roleProfiles.id }).get().id;
    saveJobProfile(db, jobId, { ...newProfile({ key: null, name: "detection engineer" }), active: true });
    const other = db.insert(roles).values({ title: "Unrelated" }).returning({ id: roles.id }).get().id;
    saveJobProfile(db, other, { ...newProfile({ key: null, name: "Something else" }), active: true });
    const backfill = readFileSync("drizzle/0049_roles_page.sql", "utf8").split("--> statement-breakpoint").pop() ?? "";
    expect(backfill).toContain("UPDATE `roles`");
    db.run(sql.raw(backfill));
    expect(getJobProfileState(db, jobId)).toMatchObject({ own: true, role: { id: saved } });
    expect(getJobProfileState(db, other).role).toBeNull();
  });
});
