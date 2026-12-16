/** Background runs that are not Claude calls: work done on this computer, such as reading a recording again. */
export const LOCAL_RUN_FEATURES = { "transcript-times": "Transcript times" } as const;
export type LocalRunFeature = keyof typeof LOCAL_RUN_FEATURES;
