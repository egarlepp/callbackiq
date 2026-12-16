import { Check, Mic } from "lucide-react";
import { pickSpeechModelAction } from "./actions";
import { SpeechTest } from "./speech-test";
import { SubmitButton } from "@/components/submit-button";
import {
  Banner,
  ButtonLink,
  Chip,
  PageHeader,
  SectionLabel,
} from "@/components/ui";
import { SettingsShell } from "../settings-nav";
import { appConfig, requireUnlocked } from "@/lib/app/server";
import {
  getPickedSpeechModel,
  listSpeechModels,
} from "@/lib/services/settings";
import { FAMILY_TIMING, transcriberStatus } from "@/lib/speech/adapter";
import {
  AUTOMATIC_ORDER_TEXT,
  defaultHandyModelDirs,
  FAMILY_LABELS,
  pickDefaultModel,
  SOURCE_LABELS,
  SPEECH_FAMILIES,
  type SpeechFamily,
} from "@/lib/speech/catalog";
import type { TimingDetail } from "@/lib/speech/transcribe-cpp";

export const dynamic = "force-dynamic";

const TIMING_TEXT: Record<TimingDetail | "unknown", string> = {
  word: "Pace, fillers and pauses",
  segment: "Pace and fillers; pauses only between sentences",
  none: "Pace and fillers; pauses not measured",
  unknown: "Depends on the model",
};

const FAMILY_NOTES: Record<SpeechFamily, string> = {
  whisper:
    "Widely used. Bigger sizes are more accurate and slower on a CPU.",
  parakeet:
    "Fast and accurate English, with per-word timings, so the best fit for delivery analytics.",
  "qwen3-asr":
    "Accurate, 30 languages. Gives no timings, so long pauses are not counted.",
  other:
    "Other models Handy can download. They run on the same engine but are not tested with CallbackIQ.",
};

const mb = (bytes: number) =>
  `${Math.round(bytes / (1024 * 1024)).toLocaleString()} MB`;

export default async function SpeechSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; saved?: string }>;
}) {
  const { error, saved } = await searchParams;
  const ctx = await requireUnlocked();
  const config = appConfig();
  const picked = getPickedSpeechModel(ctx.database.db);
  const models = await listSpeechModels(config.speech);
  const status = await transcriberStatus(config.speech, picked, models);
  const fallback = pickDefaultModel(models);
  const current = status.ready
    ? status.engine.kind === "whisper-cli"
      ? status.engine.modelPath
      : status.engine.model.path
    : null;
  const selected = picked && current === picked ? picked : "auto";
  const handyDir = defaultHandyModelDirs()[0] ?? "";
  const modelsDir = `${config.dataDir}/models`;
  const sourceText =
    status.ready && status.source === "default"
      ? "chosen automatically"
      : status.ready && status.source === "env"
        ? "WHISPER_MODEL in .env.local"
        : "your pick";

  return (
    <>
      <PageHeader title="Speech model" eyebrow="Settings">
        Pick which model on this computer turns your spoken answers into text.
        Everything runs locally and is free; audio never leaves this machine.
      </PageHeader>
      {error ? <Banner tone="error">{error}</Banner> : null}
      {saved ? (
        <Banner tone="ok">
          Saved. The next answer you record uses this model.
        </Banner>
      ) : null}
      {status.pickedMissing ? (
        <Banner tone="error">
          The model you picked is no longer found, so the automatic choice is
          used.
        </Banner>
      ) : null}

      <SettingsShell current="/settings/speech">
        <section className="overflow-hidden rounded-xl border border-line bg-surface">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-navy-2 px-5 py-4 text-white">
            <h2 className="text-lg font-bold text-white">In use now</h2>
            {status.ready ? (
              <Chip tone="people">Local</Chip>
            ) : (
              <Chip tone="product">Browser captions</Chip>
            )}
          </div>
          <div className="p-5 text-sm text-text">
            {status.ready ? (
              <p>
                <span className="font-bold text-ink">
                  {status.engine.kind === "whisper-cli"
                    ? status.name
                    : status.engine.model.label}
                </span>{" "}
                ({sourceText}). Your spoken answers are transcribed on this
                computer. Measures: {TIMING_TEXT[status.engine.timing]}.
              </p>
            ) : (
              <div className="space-y-2">
                <p>
                  <span className="font-bold text-ink">
                    No speech model on this computer yet.
                  </span>{" "}
                  Until there is one, practice uses Chrome&apos;s live
                  captions, which Chrome sends to Google.
                </p>
                <p>
                  To get one: open Handy, go to Models, download a Parakeet
                  model, then reload this page. CallbackIQ picks it up
                  automatically. No Handy? See &quot;Getting more models&quot;
                  below.
                </p>
              </div>
            )}
          </div>
        </section>

        <form
          action={pickSpeechModelAction}
          className="space-y-6 rounded-xl border border-line bg-surface p-5"
        >
          <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-line-2 p-4 text-sm has-[:checked]:border-accent has-[:checked]:bg-surface-2">
            <input
              type="radio"
              name="model"
              value="auto"
              defaultChecked={selected === "auto"}
              className="mt-1"
            />
            <span>
              <span className="font-bold text-ink">Automatic</span>
              <span className="block text-muted">
                {config.speech.whisperModel
                  ? "WHISPER_MODEL from .env.local, run by whisper.cpp."
                  : fallback
                    ? `Uses ${fallback.label}. Picks from the models found: ${AUTOMATIC_ORDER_TEXT}.`
                    : `Nothing found yet. Once a model is downloaded it picks ${AUTOMATIC_ORDER_TEXT}.`}
              </span>
            </span>
          </label>

          {config.speech.whisperModel ? (
            <fieldset>
              <legend className="mb-2">
                <SectionLabel className="mb-0">
                  whisper.cpp (WHISPER_MODEL)
                </SectionLabel>
              </legend>
              <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-line-2 p-4 text-sm has-[:checked]:border-accent has-[:checked]:bg-surface-2">
                <input
                  type="radio"
                  name="model"
                  value={config.speech.whisperModel}
                  defaultChecked={selected === config.speech.whisperModel}
                  className="mt-1"
                />
                <span>
                  {config.speech.whisperModel}
                  <span className="block text-muted">
                    Word timings: {TIMING_TEXT.word}.
                  </span>
                </span>
              </label>
            </fieldset>
          ) : null}

          {SPEECH_FAMILIES.map((family) => {
            const inFamily = models.filter((m) => m.family === family);
            if (inFamily.length === 0 && family === "other") return null;
            return (
              <fieldset key={family}>
                <legend className="mb-1">
                  <SectionLabel className="mb-0">
                    {FAMILY_LABELS[family]}
                  </SectionLabel>
                </legend>
                <p className="mb-2 text-xs text-muted">
                  {FAMILY_NOTES[family]} Measures:{" "}
                  {TIMING_TEXT[FAMILY_TIMING[family]]}.
                </p>
                {inFamily.length === 0 ? (
                  <p className="text-sm text-muted">
                    {models.length > 0
                      ? "None on this computer. You don't need one: any model listed on this page works."
                      : "None on this computer."}
                    {family === "whisper" ? (
                      <>
                        {" "}
                        Newer Handy versions may not offer Whisper. To add one
                        anyway, download{" "}
                        <a
                          className="font-semibold text-accent-text underline"
                          href="https://huggingface.co/ggerganov/whisper.cpp/tree/main"
                          target="_blank"
                          rel="noreferrer"
                        >
                          ggml-small.en.bin
                        </a>{" "}
                        into <code className="break-all">{modelsDir}</code> and
                        reload this page.
                      </>
                    ) : null}
                  </p>
                ) : (
                  <div className="space-y-2">
                    {inFamily.map((m) => (
                      <label
                        key={m.path}
                        className="flex cursor-pointer items-start gap-3 rounded-lg border border-line-2 p-4 text-sm has-[:checked]:border-accent has-[:checked]:bg-surface-2"
                      >
                        <input
                          type="radio"
                          name="model"
                          value={m.path}
                          defaultChecked={selected === m.path}
                          className="mt-1"
                        />
                        <span>
                          <span className="font-bold text-ink">{m.label}</span>{" "}
                          {m.path === current ? (
                            <Chip tone="people">In use</Chip>
                          ) : null}{" "}
                          <span className="text-muted">
                            · {mb(m.sizeBytes)} · {SOURCE_LABELS[m.source]}
                          </span>
                          <span className="block break-all text-xs text-muted">
                            {m.path}
                          </span>
                        </span>
                      </label>
                    ))}
                  </div>
                )}
              </fieldset>
            );
          })}
          <div className="flex flex-wrap items-center gap-3">
            <SubmitButton title="Check the model on this computer and use it for transcripts" icon={<Check />} pending="Checking the model…">
              Use this model
            </SubmitButton>
            <span className="text-xs text-muted">
              Choosing an option changes nothing until you press this button.
            </span>
          </div>
        </form>

        <SpeechTest />

        <section className="space-y-2 rounded-xl border border-line bg-surface p-5 text-sm text-text">
          <h2 className="text-lg font-bold text-ink">Getting more models</h2>
          <p>
            CallbackIQ has no download button of its own: it reuses what Handy
            has downloaded, so nothing is downloaded twice. In Handy, open
            Models and download one. For English interview practice, Parakeet
            TDT 0.6B v2 or Parakeet Unified English are good picks; any
            Parakeet measures pace, fillers and pauses. Then reload this page.
          </p>
          <p>
            CallbackIQ looks in Handy&apos;s folder (
            <code className="break-all">{handyDir}</code>), in the shared
            Hugging Face cache where newer Handy versions save models, and in{" "}
            <code className="break-all">{modelsDir}</code>. Add more folders
            with SPEECH_MODEL_DIRS in .env.local.
          </p>
          <p>
            Without Handy, download a file from the links in Handy&apos;s README
            (&quot;Manual Model Installation&quot;) or the{" "}
            <a
              className="font-semibold text-accent-text underline"
              href="https://huggingface.co/handy-computer"
              target="_blank"
              rel="noreferrer"
            >
              handy-computer models on Hugging Face
            </a>{" "}
            into the CallbackIQ models folder.
          </p>
          <p className="pt-2">
            <ButtonLink title="Return to Practice out loud" href="/practice" variant="secondary" icon={<Mic />}>
              Back to practice
            </ButtonLink>
          </p>
        </section>
      </SettingsShell>
    </>
  );
}
