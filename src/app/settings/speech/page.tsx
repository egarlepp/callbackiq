import { AudioLines, Check, Download, GitCompareArrows, ListChecks, Mic, Trash2, X } from "lucide-react";
import {
  cancelSpeechDownloadAction,
  downloadSpeechModelAction,
  downloadVoiceModelsAction,
  pickSpeechModelAction,
  pickSpeechUsesAction,
  removeSpeechModelAction,
  removeVoiceModelsAction,
} from "./actions";
import { DownloadProgress } from "./download-progress";
import { downloadStates, findSpeechDownload, isSpeechDownloadRunning, SPEECH_DOWNLOADS } from "@/lib/speech/downloads";
import { parsePageSize } from "@/lib/questions/bank-view";
import { VOICE_MODELS, VOICE_MODELS_MB, voiceModelStatus } from "@/lib/speech/voices";
import { SpeechCompare, type CompareChoice } from "./speech-compare";
import { SpeechTest } from "./speech-test";
import { formatDuration, SpeechRunsCard } from "./speech-runs";
import { monthKey } from "@/lib/services/claude-usage";
import { parseSpeechRunFilter, speechRunTotals } from "@/lib/services/speech-runs";
import { SubmitButton } from "@/components/submit-button";
import {
  Banner,
  ButtonLink,
  Card,
  Chip,
  PageHeader,
  SectionLabel,
  selectClass,
} from "@/components/ui";
import { SettingsShell } from "../settings-nav";
import { appConfig, requireUnlocked } from "@/lib/app/server";
import {
  getPickedSpeechModel,
  getSpeechUseModels,
  listSpeechModels,
} from "@/lib/services/settings";
import {
  COMPARE_CLIP_SECONDS,
  DEFAULT_COMPARE_CLIP,
  MAX_COMPARE_MODELS,
} from "@/lib/speech/compare";
import {
  SPEECH_USE_LABELS,
  SPEECH_USE_NOTES,
  SPEECH_USES,
} from "@/lib/speech/uses";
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
  searchParams: Promise<{
    error?: string;
    saved?: string;
    usesSaved?: string;
    voicesRemoved?: string;
    modelRemoved?: string;
    runsMonth?: string;
    runsKind?: string;
    runsPage?: string;
    runsSize?: string;
  }>;
}) {
  const params = await searchParams;
  const { error, saved, usesSaved, voicesRemoved, modelRemoved, runsPage, runsSize } = params;
  const thisMonth = monthKey(new Date());
  const runFilter = parseSpeechRunFilter(params);
  const ctx = await requireUnlocked();
  const monthRuns = speechRunTotals(ctx.database.db, { month: thisMonth, kind: null });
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
  const useModels = getSpeechUseModels(ctx.database.db);
  const choices: CompareChoice[] = [
    ...(config.speech.whisperModel
      ? [{ path: config.speech.whisperModel, label: "WHISPER_MODEL (whisper.cpp)", familyLabel: FAMILY_LABELS.whisper }]
      : []),
    ...models.map((m) => ({ path: m.path, label: m.label, familyLabel: FAMILY_LABELS[m.family] })),
  ];
  const mainLabel = status.ready
    ? status.engine.kind === "whisper-cli"
      ? status.name
      : status.engine.model.label
    : "browser captions";
  const handyDir = defaultHandyModelDirs()[0] ?? "";
  const modelsDir = `${config.dataDir}/models`;
  const voices = await voiceModelStatus(config.dataDir);
  const downloads = downloadStates(config.dataDir, models);
  const removedModel = modelRemoved ? findSpeechDownload(modelRemoved) : undefined;
  const sourceText =
    status.ready && status.source === "default"
      ? "chosen automatically"
      : status.ready && status.source === "env"
        ? "WHISPER_MODEL in .env.local"
        : "your pick";

  return (
    <>
      <PageHeader title="Speech model">
        Pick which model on this computer turns your spoken answers into text.
        Everything runs locally and is free; audio never leaves this machine.
      </PageHeader>
      {error ? <Banner tone="error">{error}</Banner> : null}
      {saved ? (
        <Banner tone="ok">
          Saved. Every use set to &quot;Same as above&quot; uses this model from the next recording on.
        </Banner>
      ) : null}
      {status.pickedMissing ? (
        <Banner tone="error">
          The model you picked is no longer found, so the automatic choice is
          used.
        </Banner>
      ) : null}

      <SettingsShell current="/settings/speech">
        {/* Choosing on the left, checking on the right; the wide tables run the full width below. */}
        <div className="grid items-start gap-5 xl:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-5">
            <section className="card overflow-hidden rounded-xl border border-line bg-surface">
              <div className="card-bar flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
                <h2 className="text-lg font-bold text-ink">In use now</h2>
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
                      To get one, use Download a model below (Parakeet
                      Unified English is the recommended pick), or download a
                      Parakeet model in Handy and reload this page. CallbackIQ
                      picks it up automatically.
                    </p>
                  </div>
                )}
              <p className="mt-3 border-t border-line pt-3 text-xs text-muted">
                {monthRuns.runs === 0
                  ? "No speech runs logged this month."
                  : `${monthRuns.runs.toLocaleString("en-US")} speech ${monthRuns.runs === 1 ? "run" : "runs"} this month, ${formatDuration(monthRuns.durationMs / 1000)} of work.`}{" "}
                <a href="#runs" className="font-semibold text-accent-text underline">
                  See every run
                </a>
              </p>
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
          </div>
          <div className="flex min-w-0 flex-col gap-5">
            <Card id="uses" title="Model for each use" icon={<ListChecks />}>
              {usesSaved ? (
                <Banner tone="ok">Saved. Each use runs its own model from the next recording on.</Banner>
              ) : null}
              <p className="mb-4 text-sm text-text">
                Use a different model where it does better, for example a fast
                Parakeet for practice answers and a larger, slower model for whole
                recorded interviews. &quot;Same as above&quot; follows the model
                picked at the top of this page ({mainLabel}). Only one model stays
                loaded, so switching between uses reloads it, which can take a few
                seconds.
              </p>
              <form action={pickSpeechUsesAction} className="space-y-3">
                {SPEECH_USES.map((use) => {
                  const own = useModels[use];
                  const ownMissing = own !== undefined && !choices.some((c) => c.path === own);
                  return (
                    <div key={use} className="grid gap-2 border-t border-line pt-3 first:border-t-0 first:pt-0 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] md:items-center">
                      <label htmlFor={`use-${use}`} className="text-sm">
                        <span className="font-bold text-ink">{SPEECH_USE_LABELS[use]}</span>
                        <span className="block text-xs text-muted">{SPEECH_USE_NOTES[use]}</span>
                        {ownMissing ? (
                          <span className="block text-xs font-bold text-danger">
                            The model picked here is no longer found, so it follows the model above.
                          </span>
                        ) : null}
                      </label>
                      <select
                        id={`use-${use}`}
                        name={`use:${use}`}
                        defaultValue={own && !ownMissing ? own : "same"}
                        className={`${selectClass} w-full`}
                      >
                        <option value="same">Same as above ({mainLabel})</option>
                        {choices.map((c) => (
                          <option key={c.path} value={c.path}>
                            {c.label} · {c.familyLabel}
                          </option>
                        ))}
                      </select>
                    </div>
                  );
                })}
                <div className="pt-2">
                  <SubmitButton title="Check each picked model and use it for that kind of recording" icon={<Check />} pending="Checking the models…">
                    Save models for each use
                  </SubmitButton>
                </div>
              </form>
            </Card>
            <SpeechTest />
          </div>
        </div>
        <SpeechRunsCard db={ctx.database.db} filter={runFilter} page={Number(runsPage) || 1} size={parsePageSize(runsSize)} thisMonth={thisMonth} />
        <Card id="compare" title="Compare models" icon={<GitCompareArrows />}>
          <p className="mb-4 text-sm text-text">
            Not sure which model hears you best? Run the same clip of one of
            your recordings through up to {MAX_COMPARE_MODELS} models and see
            their transcripts side by side, with how long each took. Paste what
            was actually said to get each model&apos;s word error rate. The
            clip is decoded in the vault&apos;s private temp folder and deleted
            when the run ends; only each model&apos;s line in Speech runs is
            kept.
          </p>
          <SpeechCompare
            choices={choices}
            maxModels={MAX_COMPARE_MODELS}
            clipOptions={COMPARE_CLIP_SECONDS}
            defaultClip={DEFAULT_COMPARE_CLIP}
          />
        </Card>
        <div className="grid items-start gap-5 xl:grid-cols-2">
          <Card id="voices" title="Voice separation" icon={<AudioLines />}>
            {voicesRemoved ? <Banner tone="ok">Voice models deleted. Voices already separated stay on their transcripts.</Banner> : null}
            <p className="text-sm text-text">
              Tells the two voices in a recorded interview apart by how they sound, as a second signal beside
              loudness. It catches a quiet reply in the middle of the other person&apos;s turn, and works on a
              recording where both sides are at the same level. It runs on this computer, about ten minutes for an
              hour of audio, and nothing is sent anywhere.
            </p>
            <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-muted">
              {VOICE_MODELS.map((m) => (
                <li key={m.file}>
                  {m.label}, about {m.megabytes} MB, {m.license} license
                </li>
              ))}
            </ul>
            {!voices.engine ? (
              <Banner tone="error">
                The voice engine (sherpa-onnx) doesn&apos;t load on this computer: {voices.engineError}. Run npm ci, then restart the app.
              </Banner>
            ) : null}
            <div className="mt-4 flex flex-wrap items-center gap-3">
              {voices.installed ? (
                <>
                  <Chip tone="people">Downloaded</Chip>
                  <form action={removeVoiceModelsAction}>
                    <SubmitButton variant="danger" title="Delete the voice separation models from this computer" icon={<Trash2 />} pending="Deleting…">
                      Delete voice models
                    </SubmitButton>
                  </form>
                </>
              ) : (
                <form action={downloadVoiceModelsAction}>
                  <SubmitButton title={`Download the two voice models (about ${VOICE_MODELS_MB} MB) from sherpa-onnx's GitHub releases into the CallbackIQ models folder, checking each file's checksum`} icon={<Download />} pending="Starting…">
                    Download voice models ({VOICE_MODELS_MB} MB)
                  </SubmitButton>
                </form>
              )}
            </div>
          </Card>
          <Card id="download" title="Download a model" icon={<Download />}>
            {removedModel ? <Banner tone="ok">{removedModel.label} deleted from the CallbackIQ models folder.</Banner> : null}
            <p className="text-sm text-text">
              Download a speech model straight into{" "}
              <code className="break-all">{modelsDir}</code>. Files come from the
              handy-computer models on Hugging Face (or Handy&apos;s own mirror),
              at a pinned version, and each one&apos;s checksum is checked before
              it is used. Only the model file is requested: nothing about you or
              your recordings is sent. A model Handy already has is used where it
              is, so nothing is downloaded twice.
            </p>
            <ul className="mt-4 divide-y divide-line">
              {SPEECH_DOWNLOADS.map((d) => {
                const state = downloads.get(d.id) ?? { kind: "missing" as const };
                const running = isSpeechDownloadRunning(d.id);
                return (
                  <li key={d.id} className="space-y-2 py-3 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-ink">{d.label}</span>
                      {d.recommended ? <Chip tone="people">Recommended</Chip> : null}
                      <span className="text-xs text-muted">
                        {mb(d.bytes)}, {d.license} license
                      </span>
                    </div>
                    <p className="text-sm text-muted">{d.note}</p>
                    <div className="flex flex-wrap items-center gap-3">
                      {running ? (
                        <>
                          <DownloadProgress id={d.id} total={d.bytes} />
                          <form action={cancelSpeechDownloadAction}>
                            <input type="hidden" name="download" value={d.id} />
                            <SubmitButton variant="secondary" title={`Stop downloading ${d.label}; the partial file is deleted`} icon={<X />} pending="Cancelling…">
                              Cancel
                            </SubmitButton>
                          </form>
                        </>
                      ) : state.kind === "downloaded" ? (
                        <>
                          <Chip tone="people">Downloaded</Chip>
                          <form action={removeSpeechModelAction}>
                            <input type="hidden" name="download" value={d.id} />
                            <SubmitButton variant="danger" title={`Delete ${d.label} from the CallbackIQ models folder`} icon={<Trash2 />} pending="Deleting…">
                              Delete
                            </SubmitButton>
                          </form>
                        </>
                      ) : state.kind === "elsewhere" ? (
                        <Chip>Already on this computer ({SOURCE_LABELS[state.source]})</Chip>
                      ) : (
                        <form action={downloadSpeechModelAction}>
                          <input type="hidden" name="download" value={d.id} />
                          <SubmitButton title={`Download ${d.label} (${mb(d.bytes)}) into the CallbackIQ models folder, checking its checksum`} icon={<Download />} pending="Starting…">
                            Download ({mb(d.bytes)})
                          </SubmitButton>
                        </form>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
            <p className="mt-4 border-t border-line pt-3 text-xs text-muted">
              CallbackIQ also finds models in Handy&apos;s folder (
              <code className="break-all">{handyDir}</code>) and in the shared
              Hugging Face cache where newer Handy versions save them. Add more
              folders with SPEECH_MODEL_DIRS in .env.local.
            </p>
            <p className="pt-3">
              <ButtonLink title="Return to Practice out loud" href="/practice" variant="secondary" icon={<Mic />}>
                Back to practice
              </ButtonLink>
            </p>
          </Card>
        </div>
      </SettingsShell>
    </>
  );
}
