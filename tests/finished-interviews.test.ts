import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppRuntime, type UnlockedContext } from "@/lib/app/runtime";
import { loadConfig } from "@/lib/config";
import { calendarLinks, interviewRounds, roles } from "@/lib/db/schema";
import { addStep, listProcess } from "@/lib/services/hiring-process";
import {
  addDismissed,
  DEFAULT_INTERVIEW_MINUTES,
  debriefsToAsk,
  hasEnded,
  interviewEnd,
  parseDismissed,
  roundEnds,
} from "@/lib/services/finished-interviews";
import { homeFocus } from "@/lib/services/home-focus";
import { addRound, createJob, listJobs } from "@/lib/services/jobs";
import { FAST_KDF, makeTempDir, PASSPHRASE } from "./helpers";

// Synthetic data only: no real companies, people or interviews.
const at = (date: string, time: string) => {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const [hh, mm] = time.split(":").map(Number) as [number, number];
  return new Date(y, m - 1, d, hh, mm);
};

describe("interview end time", () => {
  it("uses the start plus the planned minutes, 60 by default, and the end of the day with no time", () => {
    expect(DEFAULT_INTERVIEW_MINUTES).toBe(60);
    expect(interviewEnd({ date: "2026-12-15", time: "13:30" }, { minutes: 45 })).toEqual(at("2026-12-15", "14:15"));
    expect(interviewEnd({ date: "2026-12-15", time: "13:30" })).toEqual(at("2026-12-15", "14:30"));
    expect(interviewEnd({ date: "2026-12-15", time: null })).toEqual(at("2026-12-16", "00:00"));
    const invite = new Date("2026-12-15T15:05:00Z");
    expect(interviewEnd({ date: "2026-12-15", time: "13:30" }, { calendarEnd: invite, minutes: 45 })).toBe(invite);
  });

  it("is over from the end time on", () => {
    const end = at("2026-12-15", "14:15");
    expect(hasEnded(end, at("2026-12-15", "14:14"))).toBe(false);
    expect(hasEnded(end, at("2026-12-15", "14:15"))).toBe(true);
    expect(hasEnded(null, at("2026-12-15", "14:15"))).toBe(false);
  });

  it("keeps the Not now cookie to valid ids, without repeats", () => {
    const a = "11111111-1111-4111-8111-111111111111";
    const b = "22222222-2222-4222-8222-222222222222";
    expect([...parseDismissed(`${a},nonsense,${b}`)]).toEqual([a, b]);
    expect(addDismissed(`${a},${b}`, a)).toBe(`${b},${a}`);
    expect(parseDismissed(undefined).size).toBe(0);
  });
});

describe("How did it go?", () => {
  let runtime: AppRuntime;
  let ctx: UnlockedContext;
  let cleanup: () => void;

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

  const iv = (name: string, date: string, time: string | null) => ({ name, date, time, interviewers: [], notes: null });

  it("asks once the interview ends, newest first, and stops after the debrief, Not now, or three days", async () => {
    const { db } = ctx.database;
    const roleId = await createJob(ctx, { company: "Contoso Kites", role: "Solutions Engineer" });
    const step = addStep(db, roleId, { kind: "panel", minutes: 45 });
    const today = addRound(db, roleId, iv("Panel", "2026-12-15", "13:30"));
    listProcess(db, roleId, "2026-12-15"); // books the planned 45-minute step with today's interview
    const yesterday = addRound(db, roleId, iv("Recruiter screen", "2026-12-14", null));
    addRound(db, roleId, iv("Old screen", "2026-12-08", "09:00"));
    expect(step).toBeTruthy();

    const ids = (now: Date, dismissed?: Set<string>) => debriefsToAsk(db, now, dismissed).map((f) => f.roundId);
    expect(ids(at("2026-12-15", "14:10"))).toEqual([yesterday]);
    expect(ids(at("2026-12-15", "14:15"))).toEqual([today, yesterday]);
    expect(ids(at("2026-12-15", "14:20"), new Set([today]))).toEqual([yesterday]);

    db.update(interviewRounds).set({ debriefedAt: at("2026-12-15", "14:18") }).where(eq(interviewRounds.id, yesterday)).run();
    expect(ids(at("2026-12-15", "14:20"))).toEqual([today]);

    db.update(roles).set({ stage: "closed" }).where(eq(roles.id, roleId)).run();
    expect(ids(at("2026-12-15", "14:20"))).toEqual([]);
  });

  it("uses the calendar invite's end when there is one", async () => {
    const { db } = ctx.database;
    const roleId = await createJob(ctx, { company: "Fabrikam Orchard", role: "Account Executive" });
    const round = addRound(db, roleId, iv("Hiring manager", "2026-12-15", "10:00"));
    db.insert(calendarLinks)
      .values({ roundId: round, feedId: "feed-1", uid: "uid-1", start: at("2026-12-15", "10:00"), end: at("2026-12-15", "10:30"), summary: "Interview", lastSeenAt: at("2026-12-15", "09:00") })
      .run();
    expect(roundEnds(db, [{ id: round, date: "2026-12-15", time: "10:00" }]).get(round)).toEqual(at("2026-12-15", "10:30"));
    expect(debriefsToAsk(db, at("2026-12-15", "10:31")).map((f) => f.roundId)).toEqual([round]);
  });

  it("stops calling a round that is over the next one on Home", async () => {
    const { db } = ctx.database;
    const roleId = await createJob(ctx, { company: "Contoso Kites", role: "Solutions Engineer" });
    addRound(db, roleId, iv("Panel", "2026-12-15", "13:30"));
    addStep(db, roleId, { kind: "final" });
    const before = homeFocus(db, listJobs(db, "2026-12-15"), roleId, "2026-12-15", at("2026-12-15", "13:45"));
    expect(before.round).toMatchObject({ state: "booked", name: "Panel" });
    const after = homeFocus(db, listJobs(db, "2026-12-15"), roleId, "2026-12-15", at("2026-12-15", "14:45"));
    expect(after.round).toMatchObject({ state: "unbooked" });
  });
});
