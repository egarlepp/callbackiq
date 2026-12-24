"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Hand, Keyboard, Mic, RefreshCw, RotateCcw, Sparkles, Square, Trash2, Upload, Volume2 } from "lucide-react";
import { SubmitButton } from "@/components/submit-button";
import { buttonClass, inputClass } from "@/components/ui";
import { ask, holdVoice, prepareLines, releaseVoice, say, stopTalking, type VoiceSource } from "./voice-player";

/*
 * The spoken half of the practice loop, in the browser: read the question
 * aloud (voice-player.ts), record the answer (MediaRecorder), optionally show
 * live captions (SpeechRecognition, which Chrome sends to Google), then upload
 * the audio for local transcription. The scored transcript always comes back
 * from the server and can be edited before scoring.
 *
 * In a mock interview the same recorder can hold a conversation: it starts
 * listening once the question has been asked, sends the answer without a review
 * step, and lets a tough interviewer cut in.
 */

/** What a mock interview adds to the recorder. */
export interface InterviewMode {
  /** Lines worth making in advance: what the interviewer may say next. */
  upcoming: string[];
  /** Said the moment an answer ends, so the wait for the next question isn't silence. */
  thanks: string;
  /** Hands-free unless the user has chosen otherwise. */
  keepMoving: boolean;
  /** When and how the interviewer may cut into this answer; null when they won't. */
  cutIn: { checkUrl: string; checkAtSeconds: number | null; time: { atSeconds: number; line: string } } | null;
}

/** Give up on a decision to cut in after this long: the moment has passed. */
const CHECK_TIMEOUT_MS = 25_000;

const AUTO_READ = "callbackiq.autoRead";
const KEEP_MOVING = "callbackiq.mockKeepMoving";

type Phase = "idle" | "recording" | "uploading" | "review" | "error";
type Source = "whisper" | "captions" | "typed" | "edited" | "imported" | null;

interface RecognitionResultList {
  length: number;
  [index: number]: { isFinal: boolean; 0: { transcript: string } };
}
interface RecognitionEvent {
  resultIndex: number;
  results: RecognitionResultList;
}
interface Recognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((e: RecognitionEvent) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}
type RecognitionCtor = new () => Recognition;

function recognitionCtor(): RecognitionCtor | null {
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function preferredMimeType(): string {
  for (const t of ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"]) {
    if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(t)) return t;
  }
  return "";
}

const SOURCE_LABELS: Record<string, string> = {
  whisper: "Transcribed on this computer by your chosen speech model. Fix anything it misheard before scoring.",
  captions: "From Chrome's live captions (no local transcriber set up). Filler words are not counted. Check it before scoring.",
  typed: "Type or paste your answer.",
  edited: "Your edited transcript.",
  imported: "From an imported transcript.",
};

/** What the page calls things: a question to answer, or a line in a practiced call. */
const WORDS = {
  question: { read: "Read the question aloud", auto: "Read each question automatically", asking: "The interviewer is asking. Recording starts when they finish.", answer: "Your answer", submit: "Send your answer for feedback" },
  call: { read: "Hear the line again", auto: "Read each line out loud", asking: "The recruiter is talking. Recording starts when they finish.", answer: "Your reply", submit: "Say this to the recruiter" },
} as const;

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

function storedPreference(key: string, fallback: boolean): boolean {
  const stored = window.localStorage.getItem(key);
  return stored === null ? fallback : stored === "on";
}

function usePreference(key: string, fallback: boolean): [boolean, (v: boolean) => void] {
  const [value, setValue] = useState(fallback);
  useEffect(() => {
    setValue(storedPreference(key, fallback));
  }, [key, fallback]);
  const set = useCallback(
    (v: boolean) => {
      setValue(v);
      window.localStorage.setItem(key, v ? "on" : "off");
    },
    [key],
  );
  return [value, set];
}

export function Recorder({
  attemptId,
  questionText,
  initialTranscript,
  initialSource,
  hasAudio,
  transcriberReady,
  canScore,
  scoreAction,
  rerecordAction,
  submitLabel = "Score this answer",
  submitPending = "Scoring and writing a suggested answer…",
  submitIcon = <Sparkles />,
  needsClaude = true,
  warnSeconds = 60,
  limitSeconds = 90,
  voice = "browser",
  interview,
  textOnly,
}: {
  attemptId: string;
  questionText: string;
  initialTranscript: string | null;
  initialSource: Source;
  hasAudio: boolean;
  transcriberReady: boolean;
  canScore: boolean;
  scoreAction: (form: FormData) => Promise<void>;
  /** Throws the saved take away. Not needed with `textOnly`, which saves none. */
  rerecordAction?: () => Promise<void>;
  /** The review form's button. A mock interview saves the answer and moves on instead of scoring. */
  submitLabel?: string;
  submitPending?: string;
  submitIcon?: ReactNode;
  /** The submit button needs a Claude API key (scoring does; saving a mock answer does not). */
  needsClaude?: boolean;
  /** Seconds after which the recording clock turns amber, then red (Settings, Practice timer). */
  warnSeconds?: number;
  limitSeconds?: number;
  /** Which voice reads the question: the one made on this computer, or the browser's. */
  voice?: VoiceSource;
  /** Set in a mock interview. */
  interview?: InterviewMode;
  /**
   * For words that must stay here: the recording is turned into text at this
   * address and not kept, and live captions (which Chrome sends to Google) are
   * never used. Without a speech model the answer is typed.
   */
  textOnly?: { uploadUrl: string };
}) {
  const words = textOnly ? WORDS.call : WORDS.question;
  const typedOnly = textOnly !== undefined && !transcriberReady;
  const saved = initialTranscript !== null || hasAudio;
  const [phase, setPhase] = useState<Phase>(saved || typedOnly ? "review" : "idle");
  const [transcript, setTranscript] = useState(initialTranscript ?? "");
  const [source, setSource] = useState<Source>(initialSource ?? (saved ? "typed" : null));
  const [error, setError] = useState<string | null>(null);
  /** The server holds a take (audio or transcript) for this attempt, so discarding it needs the server. */
  const [serverHasTake, setServerHasTake] = useState(saved);
  const [elapsed, setElapsed] = useState(0);
  const [captions, setCaptions] = useState("");
  const [autoRead, setAutoRead] = usePreference(AUTO_READ, true);
  const [keepMoving, setKeepMoving] = usePreference(KEEP_MOVING, interview?.keepMoving ?? false);
  /** The question is being asked; recording starts by itself when it ends. */
  const [asking, setAsking] = useState(false);
  /** The interviewer cut this answer off. */
  const [cutIn, setCutIn] = useState<{ reason: "ai" | "time"; line: string; atSeconds: number } | null>(null);
  const [sendNow, setSendNow] = useState(false);
  const [captionsWanted, setUseCaptions] = usePreference("callbackiq.captions", !transcriberReady);
  const useCaptions = captionsWanted && !textOnly;

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedRef = useRef(0);
  const discardRef = useRef(false);
  const recognitionRef = useRef<Recognition | null>(null);
  const finalCaptionsRef = useRef("");
  const lastUploadRef = useRef<{ blob: Blob; name: string; seconds: number | null } | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const cutInRef = useRef<string | null>(null);
  const checkedRef = useRef(false);
  /** Goes up with every take, so a late decision to cut in can't touch a newer one. */
  const takeRef = useRef(0);
  const startingRef = useRef(false);
  const phaseRef = useRef<Phase>(phase);
  const recordRef = useRef<() => Promise<void>>(async () => undefined);
  const formRef = useRef<HTMLFormElement | null>(null);
  phaseRef.current = phase;

  const speak = useCallback(() => {
    stopTalking();
    void say(questionText, voice);
  }, [questionText, voice]);

  const stopCaptions = useCallback(() => {
    const r = recognitionRef.current;
    recognitionRef.current = null;
    if (r) {
      r.onend = null;
      r.abort();
    }
  }, []);

  const releaseMic = useCallback(() => {
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    stopCaptions();
  }, [stopCaptions]);

  // Ask the question when it first shows, and in a moving interview start listening when it ends.
  useEffect(() => {
    holdVoice();
    let live = true;
    const readIt = storedPreference(AUTO_READ, true);
    const moving = interview ? storedPreference(KEEP_MOVING, interview.keepMoving) : false;
    // After a reload nothing has been clicked yet, and a microphone should not open by itself.
    const mayListen = moving && (navigator.userActivation?.hasBeenActive ?? false);
    void prepareLines([...(readIt ? [questionText] : []), ...(readIt ? (interview?.upcoming ?? []) : [])], voice);
    if (phaseRef.current === "idle" || typedOnly) {
      setAsking(mayListen);
      const asked = readIt ? ask(questionText, voice) : Promise.resolve(true);
      void asked.then(() => {
        if (!live) return;
        setAsking(false);
        if (mayListen && phaseRef.current === "idle") void recordRef.current();
      });
    }
    return () => {
      live = false;
      releaseVoice();
    };
    // Only on first show of a question, so it is not re-read after every state change.
  }, [attemptId]);

  useEffect(
    () => () => {
      discardRef.current = true;
      takeRef.current += 1;
      if (recorderRef.current?.state === "recording") recorderRef.current.stop();
      releaseMic();
    },
    [releaseMic],
  );

  const upload = useCallback(
    async (blob: Blob, name: string, seconds: number | null) => {
      lastUploadRef.current = { blob, name, seconds };
      setPhase("uploading");
      setError(null);
      const form = new FormData();
      form.append("audio", blob, name);
      if (seconds !== null) form.append("durationSeconds", String(seconds));
      if (finalCaptionsRef.current.trim()) form.append("captions", finalCaptionsRef.current.trim());
      try {
        const res = await fetch(textOnly?.uploadUrl ?? `/api/practice/attempts/${attemptId}/audio`, { method: "POST", body: form });
        const body = (await res.json()) as { error?: string; transcript?: string; source?: Source };
        if (!res.ok) throw new Error(body.error ?? "Upload failed.");
        setServerHasTake(!textOnly);
        setTranscript(body.transcript ?? "");
        setSource(body.source ?? "typed");
        setPhase("review");
        // Too little heard to be an answer: leave it on screen to fix.
        const heard = (body.transcript ?? "").trim().split(/\s+/).length >= 3;
        if (interview && heard && (cutInRef.current || storedPreference(KEEP_MOVING, interview.keepMoving))) setSendNow(true);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Upload failed.");
        setPhase("error");
      }
    },
    [attemptId, interview, textOnly],
  );

  // Sent from the review form, so a save that fails leaves the answer there to try again.
  useEffect(() => {
    if (!sendNow || phase !== "review") return;
    setSendNow(false);
    formRef.current?.requestSubmit();
  }, [sendNow, phase]);

  const startCaptions = useCallback(() => {
    const Ctor = recognitionCtor();
    if (!Ctor || !useCaptions) return;
    finalCaptionsRef.current = "";
    setCaptions("");
    const r = new Ctor();
    r.continuous = true;
    r.interimResults = true;
    r.lang = navigator.language || "en-US";
    r.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i += 1) {
        const res = e.results[i];
        if (!res) continue;
        if (res.isFinal) finalCaptionsRef.current += `${res[0].transcript.trim()} `;
        else interim += res[0].transcript;
      }
      setCaptions(`${finalCaptionsRef.current}${interim}`);
    };
    // Chrome ends recognition after a silence; keep it going while recording.
    r.onend = () => {
      if (recognitionRef.current === r) {
        try {
          r.start();
        } catch {
          recognitionRef.current = null;
        }
      }
    };
    r.onerror = () => undefined;
    recognitionRef.current = r;
    try {
      r.start();
    } catch {
      recognitionRef.current = null;
    }
  }, [useCaptions]);

  const record = useCallback(async () => {
    if (startingRef.current || recorderRef.current?.state === "recording") return;
    startingRef.current = true;
    setError(null);
    setAsking(false);
    setCutIn(null);
    cutInRef.current = null;
    checkedRef.current = false;
    takeRef.current += 1;
    const take = takeRef.current;
    stopTalking();
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch {
      setError("Microphone access was refused. Allow it in the browser's site settings, or import a recording.");
      setPhase("error");
      return;
    } finally {
      startingRef.current = false;
    }
    // The page moved on while the browser was asking about the microphone.
    if (take !== takeRef.current) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    streamRef.current = stream;
    const mimeType = preferredMimeType();
    const rec = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    chunksRef.current = [];
    discardRef.current = false;
    rec.ondataavailable = (e) => {
      if (e.data.size > 0) chunksRef.current.push(e.data);
    };
    rec.onstop = () => {
      const seconds = (performance.now() - startedRef.current) / 1000;
      releaseMic();
      if (discardRef.current) return;
      // The microphone is off by now, so the interviewer's words are never in the recording.
      if (cutInRef.current) void say(cutInRef.current, voice, { carried: true });
      else if (interview && storedPreference(AUTO_READ, true) && storedPreference(KEEP_MOVING, interview.keepMoving) && interview.thanks) void say(interview.thanks, voice, { carried: true });
      const type = rec.mimeType || mimeType || "audio/webm";
      const ext = type.includes("mp4") ? "m4a" : type.includes("ogg") ? "ogg" : "webm";
      void upload(new Blob(chunksRef.current, { type }), `answer.${ext}`, seconds);
    };
    recorderRef.current = rec;
    startedRef.current = performance.now();
    setElapsed(0);
    timerRef.current = setInterval(() => setElapsed((performance.now() - startedRef.current) / 1000), 250);
    rec.start(1000);
    startCaptions();
    setPhase("recording");
  }, [interview, releaseMic, startCaptions, upload, voice]);
  recordRef.current = record;

  const stop = useCallback(() => {
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
  }, []);

  const restart = useCallback(() => {
    discardRef.current = true;
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
    releaseMic();
    setCaptions("");
    finalCaptionsRef.current = "";
    void record();
  }, [record, releaseMic]);

  const interrupt = useCallback((reason: "ai" | "time", line: string) => {
    if (recorderRef.current?.state !== "recording" || cutInRef.current) return;
    cutInRef.current = line;
    setCutIn({ reason, line, atSeconds: (performance.now() - startedRef.current) / 1000 });
    recorderRef.current.stop();
  }, []);

  /** Sends what has been said so far, once, and cuts in if the interviewer would. */
  const considerCuttingIn = useCallback(
    async (checkUrl: string) => {
      const take = takeRef.current;
      const type = recorderRef.current?.mimeType || "audio/webm";
      const form = new FormData();
      form.append("audio", new Blob(chunksRef.current, { type }), `so-far.${type.includes("mp4") ? "m4a" : type.includes("ogg") ? "ogg" : "webm"}`);
      form.append("captions", finalCaptionsRef.current.trim());
      form.append("seconds", String((performance.now() - startedRef.current) / 1000));
      form.append("limitSeconds", String(limitSeconds));
      try {
        const res = await fetch(checkUrl, { method: "POST", body: form, signal: AbortSignal.timeout(CHECK_TIMEOUT_MS) });
        const { line } = (await res.json()) as { line?: string | null };
        if (!line || take !== takeRef.current) return;
        await Promise.race([prepareLines([line], voice), new Promise((r) => setTimeout(r, 4_000))]);
        if (take === takeRef.current) interrupt("ai", line);
      } catch {
        // No interruption: the answer carries on.
      }
    },
    [interrupt, limitSeconds, voice],
  );

  useEffect(() => {
    const rules = interview?.cutIn;
    if (phase !== "recording" || !rules) return;
    if (elapsed >= rules.time.atSeconds) interrupt("time", rules.time.line);
    else if (rules.checkAtSeconds !== null && elapsed >= rules.checkAtSeconds && !checkedRef.current) {
      checkedRef.current = true;
      void considerCuttingIn(rules.checkUrl);
    }
  }, [elapsed, phase, interview, interrupt, considerCuttingIn]);

  // Space starts and stops recording, so a whole answer needs no mouse or typing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "Space" || e.repeat) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "TEXTAREA" || t.tagName === "INPUT" || t.tagName === "BUTTON" || t.isContentEditable)) return;
      if (phase === "idle") {
        e.preventDefault();
        void record();
      } else if (phase === "recording") {
        e.preventDefault();
        stop();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase, record, stop]);

  const primary = buttonClass("primary");
  const secondary = buttonClass("secondary");
  const ghost = buttonClass("ghost");

  return (
    <section aria-live="polite" className="rounded-xl border border-line bg-surface p-6">
      <div className="mb-5 flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-line pb-4 text-sm text-text">
        <button title={`${words.read} with this computer's voice`} type="button" onClick={speak} className={ghost}>
          <Volume2 />
          {words.read}
        </button>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={autoRead} onChange={(e) => setAutoRead(e.target.checked)} />
          {words.auto}
        </label>
        {textOnly ? null : (
          <label className="flex items-center gap-2" title="Chrome sends captions audio to Google. The scored transcript comes from the server.">
            <input type="checkbox" checked={useCaptions} onChange={(e) => setUseCaptions(e.target.checked)} disabled={phase === "recording"} />
            Live captions (sent to Google by Chrome)
          </label>
        )}
        {interview && !typedOnly ? (
          <label
            className="flex items-center gap-2"
            title="Recording starts by itself once the question has been asked, and your answer is sent as soon as it is transcribed, without a chance to edit it"
          >
            <input type="checkbox" checked={keepMoving} onChange={(e) => setKeepMoving(e.target.checked)} />
            Keep the conversation moving
          </label>
        ) : null}
      </div>

      {cutIn ? (
        <p role="status" className="mb-4 flex items-start gap-2 rounded-lg bg-product-soft p-3 text-sm font-semibold text-product">
          <Hand aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span>
            {cutIn.reason === "time" ? "You ran over, so the interviewer cut in" : "The interviewer cut in"} at {fmt(cutIn.atSeconds)}: “{cutIn.line}”
          </span>
        </p>
      ) : null}
      {asking && phase === "idle" ? <p className="mb-4 text-sm font-semibold text-ink">{words.asking}</p> : null}

      {phase === "idle" ? (
        <div className="flex flex-wrap items-center gap-3">
          <button title="Start recording your spoken answer" type="button" onClick={() => void record()} className={primary}>
            <Mic />
            {asking ? "Answer now" : "Record answer"}
          </button>
          <span className="text-xs text-muted">or press Space</span>
          <label className={`${secondary} cursor-pointer has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent`}>
            <Upload />
            Import a recording
            <input
              type="file"
              accept="audio/*,.m4a,.mp3,.wav,.webm,.ogg,.flac"
              className="sr-only"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void upload(f, f.name, null);
              }}
            />
          </label>
          <button title="Type your answer instead of speaking it"
            type="button"
            className={ghost}
            onClick={() => {
              setSource("typed");
              setPhase("review");
            }}
          >
            <Keyboard />
            Type it instead
          </button>
        </div>
      ) : null}

      {phase === "recording" ? (
        <div>
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <span
              className={`flex items-center gap-2 rounded-md px-2 py-1 text-sm font-bold ${
                elapsed >= limitSeconds ? "bg-danger-soft text-danger" : elapsed >= warnSeconds ? "bg-product-soft text-product" : "text-ink"
              }`}
            >
              <span aria-hidden className="inline-block h-2.5 w-2.5 animate-pulse rounded-full bg-danger" />
              Recording {fmt(elapsed)}
            </span>
            {elapsed >= limitSeconds ? (
              <span className="text-xs font-semibold text-danger">Past {fmt(limitSeconds)}: stop here.</span>
            ) : elapsed >= warnSeconds ? (
              <span className="text-xs font-semibold text-product">Past {fmt(warnSeconds)}: land it now.</span>
            ) : null}
            <button title="Stop recording and turn it into text (or press Space)" type="button" onClick={stop} className={primary}>
              <Square />
              {interview && keepMoving ? "Done answering" : "Stop and transcribe"}
            </button>
            <button title="Throw this recording away and start again" type="button" onClick={restart} className={secondary}>
              <RotateCcw />
              Restart
            </button>
          </div>
          {useCaptions ? (
            <p className="min-h-12 rounded-lg bg-surface-2 p-3 text-sm text-text">
              {captions || (recognitionCtor() ? "Listening…" : "This browser has no live captions.")}
            </p>
          ) : null}
        </div>
      ) : null}

      {phase === "uploading" ? <p className="flex items-center gap-2 text-sm text-text">
          <span aria-hidden className="size-4 animate-spin rounded-full border-2 border-accent border-t-transparent" />
          {textOnly ? "Turning your answer into text on this computer…" : "Encrypting and transcribing your answer…"}
        </p> : null}

      {phase === "error" ? (
        <div className="space-y-3">
          <p role="alert" className="text-sm font-semibold text-danger">{error}</p>
          <div className="flex flex-wrap gap-3">
            {lastUploadRef.current ? (
              <button title="Send the same recording again"
                type="button"
                className={primary}
                onClick={() => {
                  const last = lastUploadRef.current;
                  if (last) void upload(last.blob, last.name, last.seconds);
                }}
              >
                <RefreshCw />
                Try the upload again
              </button>
            ) : null}
            <button title="Record your answer again" type="button" className={secondary} onClick={() => setPhase("idle")}>
              <Mic />
              Record again
            </button>
            <button title="Type your answer instead of speaking it"
              type="button"
              className={ghost}
              onClick={() => {
                setTranscript(finalCaptionsRef.current.trim());
                setSource(finalCaptionsRef.current.trim() ? "captions" : "typed");
                setPhase("review");
              }}
            >
              <Keyboard />
              Type it instead
            </button>
          </div>
        </div>
      ) : null}

      {phase === "review" ? (
        <div className="space-y-3">
          <form ref={formRef} action={scoreAction} className="space-y-3">
            {cutIn ? (
              <>
                <input type="hidden" name="cutIn" value={cutIn.reason} />
                <input type="hidden" name="cutInAt" value={Math.round(cutIn.atSeconds)} />
              </>
            ) : null}
            {textOnly && lastUploadRef.current?.seconds ? <input type="hidden" name="seconds" value={Math.round(lastUploadRef.current.seconds)} /> : null}
            <label className="block text-sm">
              <span className="font-bold text-ink">{words.answer}</span>
              <span className="ml-2 text-muted">{textOnly ? (source === "whisper" ? "Written down on this computer. Fix anything it misheard." : "Type what you would say.") : SOURCE_LABELS[source ?? "typed"]}</span>
              <textarea
                name="transcript"
                value={transcript}
                onChange={(e) => setTranscript(e.target.value)}
                rows={textOnly ? 4 : 10}
                className={`mt-1.5 leading-relaxed ${inputClass}`}
              />
            </label>
            <div className="flex flex-wrap items-center gap-3">
              <SubmitButton title={words.submit}
                icon={submitIcon}
                disabled={(needsClaude && !canScore) || (textOnly ? !transcript.trim() : transcript.trim().split(/\s+/).length < 3)}
                pending={submitPending}
              >
                {submitLabel}
              </SubmitButton>
              {needsClaude && !canScore ? (
                <span className="text-xs text-muted">
                  Scoring needs an AI service:{" "}
                  <Link href="/settings" className="font-semibold text-accent-text underline">
                    add it in Settings
                  </Link>
                  .
                </span>
              ) : null}
            </div>
          </form>
          {serverHasTake && rerecordAction ? (
            <form action={rerecordAction}>
              <SubmitButton title="Throw this answer away and record again" variant="danger" icon={<Trash2 />} pending="Discarding…">
                Discard and record again
              </SubmitButton>
            </form>
          ) : typedOnly ? null : (
            <button title={lastUploadRef.current ? "Throw this answer away and record again" : "Speak your answer instead of typing it"}
              type="button"
              className={secondary}
              onClick={() => {
                setTranscript("");
                lastUploadRef.current = null;
                setPhase("idle");
              }}
            >
              <Mic />
              {lastUploadRef.current ? "Record again" : "Record instead"}
            </button>
          )}
        </div>
      ) : null}
    </section>
  );
}
