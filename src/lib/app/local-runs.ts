/** Background runs that are not Claude calls: work done on this computer, such as reading a recording again. */
export const LOCAL_RUN_FEATURES = {
  "transcript-times": "Transcript times",
  "speaker-audio": "Speakers from the recording",
  "speaker-voices": "Voices from the recording",
  "voice-models": "Voice model download",
  "interviewer-voice": "Interviewer voice download",
  "speech-model": "Speech model download",
} as const;
export type LocalRunFeature = keyof typeof LOCAL_RUN_FEATURES;
