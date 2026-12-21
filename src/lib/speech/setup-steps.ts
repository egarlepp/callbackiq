/*
 * The four setup steps across the top of Settings > Speech model: get a
 * model, choose one for each use, check it works, review the runs. Each step
 * is worked out from what the page already knows, so the row always matches
 * the cards below it.
 */

export type SetupStepState = "done" | "todo" | "idle";

export interface SetupStep {
  id: "get" | "choose" | "check" | "runs";
  label: string;
  /** Short line under the label, such as "3 on this computer". */
  status: string;
  state: SetupStepState;
  /** What to do, shown on hover and focus. */
  tip: string;
  /** Anchor of the card this step is about. */
  href: string;
}

export interface SetupStepInput {
  /** Models found on this computer, WHISPER_MODEL included. */
  modelCount: number;
  downloading: boolean;
  /** The model a recording uses when nothing else is picked, or null (browser captions). */
  defaultLabel: string | null;
  /** The default pick or a per-use pick points at a model that is gone. */
  missingPick: boolean;
  /** Uses that have a model of their own. */
  ownModels: number;
  lastTest: { at: Date; ok: boolean } | null;
  monthRuns: number;
  monthFailed: number;
}

const shortDate = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

export function speechSetupSteps(s: SetupStepInput): SetupStep[] {
  const hasModel = s.modelCount > 0;
  const get: SetupStep = hasModel
    ? {
        id: "get",
        label: "Get a model",
        status: `${s.modelCount.toLocaleString("en-US")} on this computer`,
        state: "done",
        tip: "Done. You can download another model below to compare, but you don't need one.",
        href: "#download",
      }
    : {
        id: "get",
        label: "Get a model",
        status: s.downloading ? "Downloading…" : "Nothing yet",
        state: "todo",
        tip: s.downloading
          ? "A model is downloading. It appears in the table when it finishes."
          : "Download Parakeet Unified English (recommended) in the table below. Until then practice uses Chrome's live captions, which go to Google.",
        href: "#download",
      };

  const choose: SetupStep = !hasModel
    ? {
        id: "choose",
        label: "Choose for each use",
        status: "After step 1",
        state: "idle",
        tip: "Once a model is on this computer, pick the default and, if you like, a different model for each use.",
        href: "#uses",
      }
    : s.missingPick
      ? {
          id: "choose",
          label: "Choose for each use",
          status: "Pick again",
          state: "todo",
          tip: "A model you picked is no longer found, so the automatic choice runs instead. Pick again and press Save choices.",
          href: "#uses",
        }
      : {
          id: "choose",
          label: "Choose for each use",
          status: s.ownModels > 0 ? `${s.defaultLabel ?? "Automatic"} + ${plural(s.ownModels, "own pick")}` : `All use ${s.defaultLabel ?? "Automatic"}`,
          state: "done",
          tip: "Every use follows the default unless you pick its own model in its column, then press Save choices.",
          href: "#uses",
        };

  const check: SetupStep = !hasModel
    ? {
        id: "check",
        label: "Check it works",
        status: "After step 1",
        state: "idle",
        tip: "Once a model is on this computer, press Test to load it and transcribe a second of silence.",
        href: "#test",
      }
    : !s.lastTest
      ? {
          id: "check",
          label: "Check it works",
          status: "Not tested",
          state: "todo",
          tip: "Press Test under Test speech setup. It checks ffmpeg, loads the model and transcribes one second of silence.",
          href: "#test",
        }
      : s.lastTest.ok
        ? {
            id: "check",
            label: "Check it works",
            status: `Passed ${shortDate(s.lastTest.at)}`,
            state: "done",
            tip: "The last test passed. Test again after you change models.",
            href: "#test",
          }
        : {
            id: "check",
            label: "Check it works",
            status: `Failed ${shortDate(s.lastTest.at)}`,
            state: "todo",
            tip: "The last test failed. Press Test again to see which step fails and why.",
            href: "#test",
          };

  const runs: SetupStep =
    s.monthRuns === 0
      ? {
          id: "runs",
          label: "Review runs",
          status: "None this month",
          state: "idle",
          tip: "Every transcription shows up in Speech runs, with the model that ran it and how long it took.",
          href: "#runs",
        }
      : s.monthFailed > 0
        ? {
            id: "runs",
            label: "Review runs",
            status: `${plural(s.monthFailed, "failed run")} this month`,
            state: "todo",
            tip: "Some runs failed this month. Open Speech runs and look at the Result column for the error.",
            href: "#runs",
          }
        : {
            id: "runs",
            label: "Review runs",
            status: `${s.monthRuns.toLocaleString("en-US")} this month`,
            state: "done",
            tip: "No failures this month. Speech runs shows each model's speed if you want to compare.",
            href: "#runs",
          };

  return [get, choose, check, runs];
}
