import { AudioLines, Check, Volume2, Download, GitCompareArrows, ListChecks, Mic, Trash2, X } from "lucide-react";
import {
  cancelSpeechDownloadAction,
  downloadInterviewerVoiceAction,
  downloadSpeechModelAction,
  downloadVoiceModelsAction,
  removeInterviewerVoiceAction,
  removeSpeechModelAction,
  removeVoiceModelsAction,
  saveSpeechChoicesAction,
} from "./actions";
import { SpeechSetupSteps } from "./setup-steps";
import { speechSetupSteps } from "@/lib/speech/setup-steps";
import { DownloadProgress } from "./download-progress";
import { downloadStates, findSpeechDownload, isSpeechDownloadRunning, SPEECH_DOWNLOADS } from "@/lib/speech/downloads";
import { parsePageSize } from "@/lib/questions/bank-view";
import { VOICE_MODELS, VOICE_MODELS_MB, voiceModelStatus } from "@/lib/speech/voices";
import { INTERVIEWER_VOICE_MODEL, INTERVIEWER_VOICES, interviewerVoiceInstalled } from "@/lib/speech/interviewer-voice";
import { InterviewerVoiceForm } from "./interviewer-voice-form";
import { SpeechCompare, type CompareChoice } from "./speech-compare";
import { SpeechTest } from "./speech-test";
import { SpeechRunsCard } from "./speech-runs";
import { monthKey } from "@/lib/services/claude-usage";
import { latestSpeechRun, parseSpeechRunFilter, speechRunTotals } from "@/lib/services/speech-runs";
import { SubmitButton } from "@/components/submit-button";
import {
  Banner,
  ButtonLink,
  Card,
  Chip,
  PageHeader,
  tableClass,
  tableWrapClass,
  tdClass,
  thClass,
} from "@/components/ui";
import { SettingsShell } from "../settings-nav";
import { appConfig, requireUnlocked } from "@/lib/app/server";
import {
  getInterviewerVoice,
  getPickedSpeechModel,
  getSpeechUseModels,
  listSpeechModels,
} from "@/lib/services/settings";
import {
  COMPARE_CLIP_SECONDS,
  DEFAULT_COMPARE_CLIP,
  MAX_COMPARE_MODELS,
} from "@/lib/speech/compare";
import { Fragment, type ReactNode } from "react";
import {
  SPEECH_USE_LABELS,
  SPEECH_USE_NOTES,
  SPEECH_USES,
  type SpeechUse,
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
    "Accurate. Gives no timings, so long pauses are not counted.",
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
    voicesRemoved?: string;
    voiceSaved?: string;
    modelRemoved?: string;
    runsMonth?: string;
    runsKind?: string;
    runsPage?: string;
    runsSize?: string;
  }>;
}) {
  const params = await searchParams;
  const { error, saved, voicesRemoved, voiceSaved, modelRemoved, runsPage, runsSize } = params;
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
  const speaker = { ...getInterviewerVoice(ctx.database.db), installed: await interviewerVoiceInstalled(config.dataDir) };
  const downloads = downloadStates(config.dataDir, models);
  const removedModel = modelRemoved ? findSpeechDownload(modelRemoved) : undefined;
  const sourceText =
    status.ready && status.source === "default"
      ? "chosen automatically"
      : status.ready && status.source === "env"
        ? "WHISPER_MODEL in .env.local"
        : "your pick";
  const ownPick = (use: (typeof SPEECH_USES)[number]) => {
    const own = useModels[use];
    const missing = own !== undefined && !choices.some((c) => c.path === own);
    return { own: own && !missing ? own : undefined, missing };
  };
  const labelFor = (path: string) => choices.find((c) => c.path === path)?.label ?? path;
  const anyOwnMissing = SPEECH_USES.some((u) => ownPick(u).missing);
  const lastTest = latestSpeechRun(ctx.database.db, "self-test");
  const downloadByPath = new Map<string, string>();
  for (const [id, st] of downloads) if (st.kind === "downloaded") downloadByPath.set(st.path, id);
  const anyDownloading = SPEECH_DOWNLOADS.some((d) => isSpeechDownloadRunning(d.id));
  const steps = speechSetupSteps({
    modelCount: choices.length,
    downloading: anyDownloading,
    defaultLabel: status.ready ? mainLabel : null,
    missingPick: status.pickedMissing || anyOwnMissing,
    ownModels: SPEECH_USES.filter((u) => ownPick(u).own).length,
    lastTest: lastTest ? { at: lastTest.createdAt, ok: lastTest.status === "ok" } : null,
    monthRuns: monthRuns.runs,
    monthFailed: monthRuns.failed,
  });
  const useCols = SPEECH_USES.length;
  const radio = "size-4 accent-[var(--accent)]";
  const cellCenter = `${tdClass} px-3 text-center`;

  return (
    <>
      <PageHeader title="Speech model">
        Get a model, choose which one each kind of recording uses, check it works and see every run. Everything runs
        on this computer and is free; audio never leaves this machine.
      </PageHeader>
      {error ? <Banner tone="error">{error}</Banner> : null}
      {status.pickedMissing ? (
        <Banner tone="error">
          The default model you picked is no longer found, so the automatic choice is used.
        </Banner>
      ) : null}

      <SettingsShell current="/settings/speech">
        <SpeechSetupSteps steps={steps} />

        <Card id="uses" title="Models and where each is used" icon={<ListChecks />}>
          <span id="download" className="block scroll-mt-4" aria-hidden />
          {saved ? (
            <Banner tone="ok">Saved. Each use runs its model from the next recording on.</Banner>
          ) : null}
          <div className="mb-4 grid grid-cols-[repeat(auto-fit,minmax(170px,1fr))] gap-3" aria-label="What runs now">
            <div className="rounded-lg bg-navy px-3.5 py-2.5 text-on-brand">
              <div className="text-xs font-semibold text-on-brand-muted">Default</div>
              <div className="truncate font-bold" title={mainLabel}>{status.ready ? mainLabel : "Browser captions"}</div>
              <div className="text-xs text-on-brand-muted">
                {status.ready ? `${sourceText}, measures ${TIMING_TEXT[status.engine.timing].toLowerCase()}` : "Chrome's captions, sent to Google"}
              </div>
            </div>
            {SPEECH_USES.map((use) => {
              const { own } = ownPick(use);
              return (
                <div key={use} className="rounded-lg border border-line bg-surface-2 px-3.5 py-2.5">
                  <div className="text-xs font-semibold text-muted">{SPEECH_USE_LABELS[use]}</div>
                  <div className="truncate font-bold text-ink" title={own ? labelFor(own) : mainLabel}>
                    {own ? labelFor(own) : status.ready ? mainLabel : "Browser captions"}
                  </div>
                  <div className="text-xs text-muted">{own ? "Its own pick" : "Follows the default"}</div>
                </div>
              );
            })}
          </div>
          <p className="mb-3 text-sm text-text">
            Pick the default in the first column. Each use follows it unless you pick its own model in that use&apos;s
            column, for example a fast Parakeet for practice and a larger, slower model for whole recorded interviews.
            Only one model stays loaded, so moving between uses with different models reloads it, which takes a few
            seconds. Nothing changes until you press Save choices.
          </p>
          {!status.ready ? (
            <Banner tone="info">
              No speech model on this computer yet, so practice uses Chrome&apos;s live captions, which Chrome sends
              to Google. Download Parakeet Unified English (recommended) below, or a Parakeet model in Handy, and
              reload this page.
            </Banner>
          ) : null}

          {/* Row actions (download, cancel, delete) submit these forms, since they sit inside the save form. */}
          {SPEECH_DOWNLOADS.map((d) => (
            <form key={d.id} id={`dl-${d.id}`} className="hidden">
              <input type="hidden" name="download" value={d.id} />
            </form>
          ))}

          <form action={saveSpeechChoicesAction}>
            <div className={`${tableWrapClass} relative`}>
              <table className={tableClass}>
                <caption className="sr-only">Speech models, the default and the model each use runs</caption>
                <thead>
                  <tr>
                    <th scope="col" className={`${thClass} w-2/5 min-w-72 px-3`}>Model</th>
                    <th scope="col" className={`${thClass} px-3 text-center`}>Default</th>
                    {SPEECH_USES.map((use) => (
                      <th key={use} scope="col" className={`${thClass} px-3 text-center`} title={SPEECH_USE_NOTES[use]}>
                        {SPEECH_USE_LABELS[use]}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <tr className="bg-surface-2">
                    <td className={`${tdClass} px-3`}>
                      <span className="font-bold text-ink">Same as default</span>
                      <span className="block text-xs text-muted">The use runs whatever the Default column picks ({status.ready ? mainLabel : "browser captions"}).</span>
                    </td>
                    <td className={cellCenter}><span className="text-muted">—</span></td>
                    {SPEECH_USES.map((use) => (
                      <td key={use} className={cellCenter}>
                        <input
                          type="radio"
                          name={`use:${use}`}
                          value="same"
                          defaultChecked={!ownPick(use).own}
                          aria-label={`${SPEECH_USE_LABELS[use]}: same as default`}
                          className={radio}
                        />
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className={`${tdClass} px-3`}>
                      <span className="font-bold text-ink">Automatic</span>
                      <span className="block text-xs text-muted">
                        {config.speech.whisperModel
                          ? "WHISPER_MODEL from .env.local, run by whisper.cpp."
                          : fallback
                            ? `Uses ${fallback.label}. Picks from the models found: ${AUTOMATIC_ORDER_TEXT}.`
                            : `Nothing found yet. Once a model is downloaded it picks ${AUTOMATIC_ORDER_TEXT}.`}
                      </span>
                    </td>
                    <td className={cellCenter}>
                      <input type="radio" name="model" value="auto" defaultChecked={selected === "auto"} aria-label="Default: automatic" className={radio} />
                    </td>
                    {SPEECH_USES.map((use) => (
                      <td key={use} className={cellCenter}><span className="text-muted">—</span></td>
                    ))}
                  </tr>
                  {config.speech.whisperModel ? (
                    <ModelRow
                      path={config.speech.whisperModel}
                      label="WHISPER_MODEL (whisper.cpp)"
                      detail={`${config.speech.whisperModel} · ${TIMING_TEXT.word}`}
                      inUse={current === config.speech.whisperModel}
                      selected={selected}
                      ownPick={ownPick}
                      radio={radio}
                      cellCenter={cellCenter}
                    />
                  ) : null}
                  {SPEECH_FAMILIES.map((family) => {
                    const inFamily = models.filter((m) => m.family === family);
                    const toGet = SPEECH_DOWNLOADS.filter((d) => d.family === family && (downloads.get(d.id)?.kind ?? "missing") === "missing");
                    if (inFamily.length === 0 && toGet.length === 0 && family === "other") return null;
                    return (
                      <Fragment key={family}>
                        <tr>
                          <th scope="rowgroup" colSpan={useCols + 2} className="border-t border-line bg-surface-2 px-3 py-2 text-left text-xs font-normal text-muted">
                            <span className="mr-2 font-bold uppercase tracking-wide text-ink">{FAMILY_LABELS[family]}</span>
                            {FAMILY_NOTES[family]} Measures: {TIMING_TEXT[FAMILY_TIMING[family]]}.
                          </th>
                        </tr>
                        {inFamily.map((m) => {
                          const downloadId = downloadByPath.get(m.path);
                          const d = downloadId ? findSpeechDownload(downloadId) : undefined;
                          return (
                            <ModelRow
                              key={m.path}
                              path={m.path}
                              label={m.label}
                              detail={`${mb(m.sizeBytes)} · ${SOURCE_LABELS[m.source]}`}
                              title={m.path}
                              inUse={m.path === current}
                              selected={selected}
                              ownPick={ownPick}
                              radio={radio}
                              cellCenter={cellCenter}
                              action={
                                d ? (
                                  <SubmitButton form={`dl-${d.id}`} formAction={removeSpeechModelAction} variant="danger" iconOnly icon={<Trash2 />} title={`Delete ${d.label} from the CallbackIQ models folder`}>
                                    Delete
                                  </SubmitButton>
                                ) : null
                              }
                            />
                          );
                        })}
                        {toGet.map((d) => {
                          const running = isSpeechDownloadRunning(d.id);
                          return (
                            <tr key={d.id}>
                              <td className={`${tdClass} px-3`}>
                                <div className="flex items-start justify-between gap-3">
                                  <div className="min-w-0">
                                    <span className="font-bold text-muted">{d.label}</span>{" "}
                                    {d.recommended ? <Chip tone="people">Recommended</Chip> : null}
                                    <span className="block text-xs text-muted">Not on this computer · {mb(d.bytes)}, {d.license} license</span>
                                  </div>
                                  <div className="shrink-0">
                                    {running ? (
                                      <SubmitButton form={`dl-${d.id}`} formAction={cancelSpeechDownloadAction} variant="secondary" icon={<X />} title={`Stop downloading ${d.label}; the partial file is deleted`}>
                                        Cancel
                                      </SubmitButton>
                                    ) : (
                                      <SubmitButton form={`dl-${d.id}`} formAction={downloadSpeechModelAction} variant="secondary" icon={<Download />} title={`Download ${d.label} (${mb(d.bytes)}) into the CallbackIQ models folder, checking its checksum`}>
                                        Download
                                      </SubmitButton>
                                    )}
                                  </div>
                                </div>
                                {running ? <div className="mt-2"><DownloadProgress id={d.id} total={d.bytes} /></div> : null}
                              </td>
                              <td colSpan={useCols + 1} className={`${tdClass} px-3 text-xs text-muted`}>
                                {d.note} Download it to pick it.
                              </td>
                            </tr>
                          );
                        })}
                        {inFamily.length === 0 && toGet.length === 0 ? (
                          <tr>
                            <td colSpan={useCols + 2} className={`${tdClass} px-3 text-xs text-muted`}>
                              None on this computer.
                              {family === "whisper" ? (
                                <>
                                  {" "}Newer Handy versions may not offer Whisper. To add one anyway, download{" "}
                                  <a className="font-semibold text-accent-text underline" href="https://huggingface.co/ggerganov/whisper.cpp/tree/main" target="_blank" rel="noreferrer">
                                    ggml-small.en.bin
                                  </a>{" "}
                                  into <code className="break-all">{modelsDir}</code> and reload this page.
                                </>
                              ) : null}
                            </td>
                          </tr>
                        ) : null}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {SPEECH_USES.some((u) => ownPick(u).missing) ? (
              <p className="mt-2 text-xs font-bold text-danger">
                A model picked for{" "}
                {SPEECH_USES.filter((u) => ownPick(u).missing).map((u) => SPEECH_USE_LABELS[u]).join(", ")} is no longer
                found, so it follows the default. Pick again and save.
              </p>
            ) : null}
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <SubmitButton title="Check the picked models and use them: the default, and each use's own model" icon={<Check />} pending="Checking the models…">
                Save choices
              </SubmitButton>
              <span className="text-xs text-muted">Choosing an option changes nothing until you press this button.</span>
            </div>
          </form>
          {removedModel ? <div className="mt-4"><Banner tone="ok">{removedModel.label} deleted from the CallbackIQ models folder.</Banner></div> : null}
          <p className="mt-4 border-t border-line pt-3 text-xs text-muted">
            Downloads go into <code className="break-all">{modelsDir}</code>, from the handy-computer models on Hugging
            Face (or Handy&apos;s own mirror) at a pinned version, and each file&apos;s checksum is checked before it is
            used. Only the model file is requested: nothing about you or your recordings is sent. CallbackIQ also finds
            models in Handy&apos;s folder (<code className="break-all">{handyDir}</code>) and in the shared Hugging Face
            cache, and never downloads a model twice. Add more folders with SPEECH_MODEL_DIRS in .env.local.
          </p>
        </Card>

        <div className="grid items-start gap-5 xl:grid-cols-2">
          <SpeechTest />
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
        </div>
        <Card id="interviewer-voice" title="Interviewer voice" icon={<Volume2 />}>
          {voiceSaved ? <Banner tone="ok">Voice saved. Your next question uses it.</Banner> : null}
          <p className="text-sm text-text">
            A natural voice that reads the questions in mock interviews and practice, instead of the browser&apos;s
            robotic one. It is made on this computer, so it is free and no question is sent anywhere. If it ever
            fails, the browser&apos;s voice takes over.
          </p>
          <p className="mt-2 text-sm text-muted">
            {INTERVIEWER_VOICE_MODEL.label}, about {INTERVIEWER_VOICE_MODEL.megabytes} MB, {INTERVIEWER_VOICE_MODEL.license} license.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            {speaker.installed ? (
              <>
                <Chip tone="people">Downloaded</Chip>
                <InterviewerVoiceForm voices={INTERVIEWER_VOICES} current={speaker.source === "browser" ? "browser" : String(speaker.voice)} />
                <form action={removeInterviewerVoiceAction}>
                  <SubmitButton variant="danger" title="Delete the interviewer voice from this computer; the browser's voice reads questions again" icon={<Trash2 />} pending="Deleting…">
                    Delete voice
                  </SubmitButton>
                </form>
              </>
            ) : (
              <form action={downloadInterviewerVoiceAction}>
                <SubmitButton title={`Download the interviewer voice (about ${INTERVIEWER_VOICE_MODEL.megabytes} MB) from sherpa-onnx's GitHub releases into the CallbackIQ models folder, checking every file's checksum`} icon={<Download />} pending="Starting…">
                  Download interviewer voice ({INTERVIEWER_VOICE_MODEL.megabytes} MB)
                </SubmitButton>
              </form>
            )}
          </div>
        </Card>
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
        <SpeechRunsCard db={ctx.database.db} filter={runFilter} page={Number(runsPage) || 1} size={parsePageSize(runsSize)} thisMonth={thisMonth} />
        <p>
          <ButtonLink title="Return to Practice out loud" href="/practice" variant="secondary" icon={<Mic />}>
            Back to practice
          </ButtonLink>
        </p>
      </SettingsShell>
    </>
  );
}

/** One model on this computer: its name, a radio in the Default column and in each use's column, and a row action. */
function ModelRow({
  path,
  label,
  detail,
  title,
  inUse,
  selected,
  ownPick,
  radio,
  cellCenter,
  action,
}: {
  path: string;
  label: string;
  detail: string;
  title?: string;
  inUse: boolean;
  selected: string;
  ownPick: (use: SpeechUse) => { own: string | undefined; missing: boolean };
  radio: string;
  cellCenter: string;
  action?: ReactNode;
}) {
  return (
    <tr>
      <td className={`${tdClass} px-3`} title={title}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <span className="font-bold text-ink">{label}</span> {inUse ? <Chip tone="people">Default now</Chip> : null}
            <span className="block break-all text-xs text-muted">{detail}</span>
          </div>
          {action ? <div className="shrink-0">{action}</div> : null}
        </div>
      </td>
      <td className={cellCenter}>
        <input type="radio" name="model" value={path} defaultChecked={selected === path} aria-label={`Default: ${label}`} className={radio} />
      </td>
      {SPEECH_USES.map((use) => (
        <td key={use} className={cellCenter}>
          <input
            type="radio"
            name={`use:${use}`}
            value={path}
            defaultChecked={ownPick(use).own === path}
            aria-label={`${SPEECH_USE_LABELS[use]}: ${label}`}
            className={radio}
          />
        </td>
      ))}
    </tr>
  );
}
