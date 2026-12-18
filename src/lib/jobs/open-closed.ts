import type { JobStage } from "../db/schema";

/** Remembers whether Jobs shows every job in one list ("1") or open and closed apart ("0", the default). */
export const JOBS_TOGETHER_COOKIE = "callbackiq-jobs-together";

/** The ?jobs= value for each way of showing jobs. */
export const JOBS_TOGETHER_PARAM = { together: "all", apart: "apart" } as const;

/** A job is closed once its stage is Closed; every other stage is open. */
export function isClosedJob(job: { stage: JobStage }): boolean {
  return job.stage === "closed";
}

/** Open jobs and closed jobs, each in the order given. */
export function splitJobs<T extends { stage: JobStage }>(jobs: readonly T[]): { open: T[]; closed: T[] } {
  return { open: jobs.filter((j) => !isClosedJob(j)), closed: jobs.filter(isClosedJob) };
}

/** Whether to show every job together: the URL wins, then the remembered choice, else apart. */
export function parseJobsTogether(param: string | undefined, cookie: string | undefined): boolean {
  if (param === JOBS_TOGETHER_PARAM.together) return true;
  if (param === JOBS_TOGETHER_PARAM.apart) return false;
  return cookie === "1";
}
