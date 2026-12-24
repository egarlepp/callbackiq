import type { JobStage } from "../db/schema";

/** Remembers whether Jobs shows every job in one list ("1") or open and closed apart ("0", the default). */
export const JOBS_TOGETHER_COOKIE = "callbackiq-jobs-together";

/** The ?jobs= value for each way of showing jobs. */
export const JOBS_TOGETHER_PARAM = { together: "all", apart: "apart" } as const;

/** A job you saved but have not applied to yet. */
export function isSavedJob(job: { stage: JobStage }): boolean {
  return job.stage === "saved";
}

/** A job in play: you applied, and it is not closed. */
export function isActiveJob(job: { stage: JobStage }): boolean {
  return !isSavedJob(job) && !isClosedJob(job);
}

/** A job is closed once its stage is Closed. */
export function isClosedJob(job: { stage: JobStage }): boolean {
  return job.stage === "closed";
}

/** Saved, open and closed jobs, each in the order given. */
export function splitJobs<T extends { stage: JobStage }>(jobs: readonly T[]): { saved: T[]; open: T[]; closed: T[] } {
  return { saved: jobs.filter(isSavedJob), open: jobs.filter(isActiveJob), closed: jobs.filter(isClosedJob) };
}

/** Whether to show every job together: the URL wins, then the remembered choice, else apart. */
export function parseJobsTogether(param: string | undefined, cookie: string | undefined): boolean {
  if (param === JOBS_TOGETHER_PARAM.together) return true;
  if (param === JOBS_TOGETHER_PARAM.apart) return false;
  return cookie === "1";
}
