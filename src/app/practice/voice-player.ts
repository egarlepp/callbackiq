"use client";

/*
 * The voice that reads questions, shared by every page that speaks. It lives
 * outside React so a line can carry on while the next question's page loads:
 * a mock interviewer cutting in is still talking when the page changes.
 *
 * Lines are made on this computer (/api/speech/say) when the interviewer voice
 * is downloaded, else read by the browser. Audio is kept in memory only.
 */

export type VoiceSource = "natural" | "browser";

const MAX_CACHED = 24;
const cache = new Map<string, Promise<string | null>>();
/** After a failed line the browser's voice takes over, and the natural one is tried again a minute later. */
let naturalRestsUntil = 0;

let queue: Promise<unknown> = Promise.resolve();
let generation = 0;
let stopCurrent: (() => void) | null = null;
/** The line being said or last said. `carried` lines are meant to go on into the next page. */
let latest: { text: string; done: Promise<boolean>; finished: boolean; carried: boolean } | null = null;
let releaseTimer: ReturnType<typeof setTimeout> | null = null;

function audioFor(text: string): Promise<string | null> {
  const hit = cache.get(text);
  if (hit) return hit;
  if (performance.now() < naturalRestsUntil) return Promise.resolve(null);
  const made = (async () => {
    try {
      const res = await fetch("/api/speech/say", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
        signal: AbortSignal.timeout(30_000),
      });
      if (!res.ok) throw new Error("no audio");
      return URL.createObjectURL(await res.blob());
    } catch {
      naturalRestsUntil = performance.now() + 60_000;
      cache.delete(text);
      return null;
    }
  })();
  cache.set(text, made);
  if (cache.size > MAX_CACHED) {
    const oldest = cache.entries().next().value;
    if (oldest) {
      cache.delete(oldest[0]);
      void oldest[1].then((url) => url && URL.revokeObjectURL(url));
    }
  }
  return made;
}

/** Makes lines ahead of time, one after another, so they start the moment they are needed. */
export async function prepareLines(lines: readonly string[], source: VoiceSource): Promise<void> {
  if (source !== "natural") return;
  for (const line of lines) await audioFor(line);
}

/** Plays a finished audio file. False when the browser refused or it could not be played. */
function playUrl(url: string): Promise<boolean> {
  return new Promise((resolve) => {
    const audio = new Audio(url);
    const end = (ok: boolean) => {
      stopCurrent = null;
      resolve(ok);
    };
    stopCurrent = () => {
      audio.pause();
      end(false);
    };
    audio.onended = () => end(true);
    audio.onerror = () => end(false);
    audio.play().catch(() => end(false));
  });
}

function playBrowser(text: string): Promise<boolean> {
  if (!("speechSynthesis" in window)) return Promise.resolve(false);
  return new Promise((resolve) => {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.rate = 1;
    // Chrome also lists voices that send the text to Google: take one that runs on this computer when there is one.
    const local = window.speechSynthesis.getVoices().filter((v) => v.localService);
    const lang = navigator.language || "en-US";
    u.voice = local.find((v) => v.default) ?? local.find((v) => v.lang === lang) ?? local.find((v) => v.lang.startsWith("en")) ?? null;
    // Some browsers never report the end of a line; don't hold the interview up for it.
    const guard = setTimeout(() => end(false), 5_000 + text.length * 120);
    const end = (ok: boolean) => {
      clearTimeout(guard);
      stopCurrent = null;
      resolve(ok);
    };
    u.onend = () => end(true);
    u.onerror = () => end(false);
    stopCurrent = () => {
      window.speechSynthesis.cancel();
      end(false);
    };
    window.speechSynthesis.speak(u);
  });
}

/** Stops talking and forgets anything waiting to be said. */
export function stopTalking(): void {
  generation += 1;
  stopCurrent?.();
  queue = Promise.resolve();
}

/**
 * Says a line after whatever is being said now. Resolves true once it has been
 * said to the end, false when it was stopped or could not be heard. With
 * `carried` it goes on into the next page, which won't repeat it if it is that page's question.
 */
export function say(text: string, source: VoiceSource, opts: { carried?: boolean } = {}): Promise<boolean> {
  const mine = generation;
  const done = queue.then(async () => {
    if (mine !== generation) return false;
    const url = source === "natural" ? await audioFor(text) : null;
    if (mine !== generation) return false;
    if (url && (await playUrl(url))) return true;
    if (mine !== generation) return false;
    return playBrowser(text);
  });
  queue = done;
  const entry = { text, done, finished: false, carried: opts.carried ?? false };
  latest = entry;
  void done.then(() => (entry.finished = true));
  return done;
}

/**
 * Asks the question a page shows. It waits for a line carried over from the page
 * before ("Okay, thank you."), but not for a question that was skipped halfway.
 */
export function ask(text: string, source: VoiceSource): Promise<boolean> {
  const underway = alreadySaying(text);
  if (underway) return underway;
  if (latest && !latest.finished && !latest.carried) stopTalking();
  return say(text, source);
}

/** The line's end, when it is being said now or was already asked on the page before. */
function alreadySaying(text: string): Promise<boolean> | null {
  return latest && latest.text === text && (latest.carried || !latest.finished) ? latest.done : null;
}

/** A page that speaks is showing. */
export function holdVoice(): void {
  if (releaseTimer) clearTimeout(releaseTimer);
  releaseTimer = null;
}

/** That page went away. Unless another takes over at once, stop talking. */
export function releaseVoice(): void {
  if (releaseTimer) clearTimeout(releaseTimer);
  releaseTimer = setTimeout(stopTalking, 400);
}
