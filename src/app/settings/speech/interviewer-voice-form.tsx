"use client";

import { Play, Save } from "lucide-react";
import { useState } from "react";
import { stopTalking } from "@/app/practice/voice-player";
import { SubmitButton } from "@/components/submit-button";
import { buttonClass, selectClass } from "@/components/ui";
import { saveInterviewerVoiceAction } from "./actions";

const SAMPLE = "Thanks for making the time today. Tell me about a deal you nearly lost, and what you did about it.";

/** Picks who reads the questions, with a Listen button to hear a voice before saving it. */
export function InterviewerVoiceForm({ voices, current }: { voices: readonly string[]; current: string }) {
  const [picked, setPicked] = useState(current);
  const [state, setState] = useState<"idle" | "busy" | "failed">("idle");

  const listen = async () => {
    setState("busy");
    stopTalking();
    if (picked === "browser") {
      window.speechSynthesis?.speak(new SpeechSynthesisUtterance(SAMPLE));
      setState("idle");
      return;
    }
    let url: string | null = null;
    try {
      const res = await fetch("/api/speech/say", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: SAMPLE, voice: Number(picked) }),
      });
      if (!res.ok) throw new Error("no audio");
      url = URL.createObjectURL(await res.blob());
      const audio = new Audio(url);
      const played = new Promise<void>((resolve, reject) => {
        audio.onended = () => resolve();
        audio.onerror = () => reject(new Error("not playable"));
      });
      await audio.play();
      await played;
      setState("idle");
    } catch {
      setState("failed");
    } finally {
      if (url) URL.revokeObjectURL(url);
    }
  };

  return (
    <form action={saveInterviewerVoiceAction} className="flex flex-wrap items-center gap-3">
      <select name="voice" aria-label="Interviewer voice" value={picked} onChange={(e) => setPicked(e.target.value)} className={selectClass}>
        {voices.map((label, i) => (
          <option key={label} value={String(i)}>
            {label}
          </option>
        ))}
        <option value="browser">The browser&apos;s own voice</option>
      </select>
      <button type="button" title="Hear a sample question in this voice" onClick={() => void listen()} disabled={state === "busy"} className={buttonClass("secondary")}>
        <Play />
        {state === "busy" ? "Speaking…" : "Listen"}
      </button>
      <SubmitButton title="Use this voice for mock interviews and practice" icon={<Save />} pending="Saving…">
        Save voice
      </SubmitButton>
      {state === "failed" ? <span role="alert" className="text-sm font-semibold text-danger">That voice could not be played. Delete it and download it again.</span> : null}
    </form>
  );
}
