"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Keyboard, Mic, RefreshCw, RotateCcw, Sparkles, Square, Trash2, Upload, Volume2 } from "lucide-react";
import { SubmitButton } from "@/components/submit-button";
import { buttonClass, inputClass } from "@/components/ui";

/*
 * The spoken half of the practice loop, in the browser: read the question
 * aloud (speechSynthesis), record the answer (MediaRecorder), optionally show
 * live captions (SpeechRecognition, which Chrome sends to Google), then upload
 * the audio for local transcription. The scored transcript always comes back
 * from the server and can be edited before scoring.
 */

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

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

function usePreference(key: string, fallback: boolean): [boolean, (v: boolean) => void] {
  const [value, setValue] = useState(fallback);
  useEffect(() => {
    const stored = window.localStorage.getItem(key);
    if (stored !== null) setValue(stored === "on");
  }, [key]);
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
}: {
  attemptId: string;
  questionText: string;
  initialTranscript: string | null;
  initialSource: Source;
  hasAudio: boolean;
  transcriberReady: boolean;
  canScore: boolean;
  scoreAction: (form: FormData) => Promise<void>;
  rerecordAction: () => Promise<void>;
  /** The review form's button. A mock interview saves the answer and moves on instead of scoring. */
  submitLabel?: string;
  submitPending?: string;
  submitIcon?: ReactNode;
  /** The submit button needs a Claude API key (scoring does; saving a mock answer does not). */
  needsClaude?: boolean;
  /** Seconds after which the recording clock turns amber, then red (Settings, Practice timer). */
  warnSeconds?: number;
  limitSeconds?: number;
}) {
  const saved = initialTranscript !== null || hasAudio;
  const [phase, setPhase] = useState<Phase>(saved ? "review" : "idle");
  const [transcript, setTranscript] = useState(initialTranscript ?? "");
  const [source, setSource] = useState<Source>(initialSource ?? (saved ? "typed" : null));
  const [error, setError] = useState<string | null>(null);
  /** The server holds a take (audio or transcript) for this attempt, so discarding it needs the server. */
  const [serverHasTake, setServerHasTake] = useState(saved);
  const [elapsed, setElapsed] = useState(0);
  const [captions, setCaptions] = useState("");
  const [autoRead, setAutoRead] = usePreference("callbackiq.autoRead", true);
  const [useCaptions, setUseCaptions] = usePreference("callbackiq.captions", !transcriberReady);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedRef = useRef(0);
  const discardRef = useRef(false);
  const recognitionRef = useRef<Recognition | null>(null);
  const finalCaptionsRef = useRef("");
  const lastUploadRef = useRef<{ blob: Blob; name: string; seconds: number | null } | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const speak = useCallback(() => {
    if (!("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(questionText);
    u.rate = 1;
    window.speechSynthesis.speak(u);
  }, [questionText]);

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

  useEffect(() => {
    if (phase === "idle" && autoRead) speak();
    // Only on first show of a question, so it is not re-read after every state change.
  }, [attemptId]);

  useEffect(
    () => () => {
      discardRef.current = true;
      if (recorderRef.current?.state === "recording") recorderRef.current.stop();
      releaseMic();
      if ("speechSynthesis" in window) window.speechSynthesis.cancel();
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
        const res = await fetch(`/api/practice/attempts/${attemptId}/audio`, { method: "POST", body: form });
        const body = (await res.json()) as { error?: string; transcript?: string; source?: Source };
        if (!res.ok) throw new Error(body.error ?? "Upload failed.");
        setServerHasTake(true);
        setTranscript(body.transcript ?? "");
        setSource(body.source ?? "typed");
        setPhase("review");
      } catch (err) {
        setError(err instanceof Error ? err.message : "Upload failed.");
        setPhase("error");
      }
    },
    [attemptId],
  );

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
    setError(null);
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch {
      setError("Microphone access was refused. Allow it in the browser's site settings, or import a recording.");
      setPhase("error");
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
  }, [releaseMic, startCaptions, upload]);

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
        <button title="Your computer reads the question out loud" type="button" onClick={speak} className={ghost}>
          <Volume2 />
          Read the question aloud
        </button>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={autoRead} onChange={(e) => setAutoRead(e.target.checked)} />
          Read each question automatically
        </label>
        <label className="flex items-center gap-2" title="Chrome sends captions audio to Google. The scored transcript comes from the server.">
          <input type="checkbox" checked={useCaptions} onChange={(e) => setUseCaptions(e.target.checked)} disabled={phase === "recording"} />
          Live captions (sent to Google by Chrome)
        </label>
      </div>

      {phase === "idle" ? (
        <div className="flex flex-wrap items-center gap-3">
          <button title="Start recording your spoken answer" type="button" onClick={() => void record()} className={primary}>
            <Mic />
            Record answer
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
            <button title="Stop recording and turn it into text" type="button" onClick={stop} className={primary}>
              <Square />
              Stop and transcribe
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
          Encrypting and transcribing your answer…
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
          <form action={scoreAction} className="space-y-3">
            <label className="block text-sm">
              <span className="font-bold text-ink">Your answer</span>
              <span className="ml-2 text-muted">{SOURCE_LABELS[source ?? "typed"]}</span>
              <textarea
                name="transcript"
                value={transcript}
                onChange={(e) => setTranscript(e.target.value)}
                rows={10}
                className={`mt-1.5 leading-relaxed ${inputClass}`}
              />
            </label>
            <div className="flex flex-wrap items-center gap-3">
              <SubmitButton title="Send your answer for feedback"
                icon={submitIcon}
                disabled={(needsClaude && !canScore) || transcript.trim().split(/\s+/).length < 3}
                pending={submitPending}
              >
                {submitLabel}
              </SubmitButton>
              {needsClaude && !canScore ? (
                <span className="text-xs text-muted">
                  Scoring needs a Claude API key:{" "}
                  <Link href="/settings" className="font-semibold text-accent-text underline">
                    add it in Settings
                  </Link>
                  .
                </span>
              ) : null}
            </div>
          </form>
          {serverHasTake ? (
            <form action={rerecordAction}>
              <SubmitButton title="Throw this answer away and record again" variant="danger" icon={<Trash2 />} pending="Discarding…">
                Discard and record again
              </SubmitButton>
            </form>
          ) : (
            <button title="Speak your answer instead of typing it"
              type="button"
              className={secondary}
              onClick={() => {
                setTranscript("");
                setPhase("idle");
              }}
            >
              <Mic />
              Record instead
            </button>
          )}
        </div>
      ) : null}
    </section>
  );
}
