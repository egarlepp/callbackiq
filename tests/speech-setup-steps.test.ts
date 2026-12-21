import { describe, expect, it } from "vitest";
import { speechSetupSteps, type SetupStepInput } from "@/lib/speech/setup-steps";

const ready: SetupStepInput = {
  modelCount: 3,
  downloading: false,
  defaultLabel: "Parakeet Unified English 0.6B",
  missingPick: false,
  ownModels: 0,
  lastTest: { at: new Date(2026, 11, 20), ok: true },
  monthRuns: 12,
  monthFailed: 0,
};

const states = (input: SetupStepInput) => speechSetupSteps(input).map((s) => s.state);

describe("speechSetupSteps", () => {
  it("is all done once a model is found, picked, tested and running without failures", () => {
    const steps = speechSetupSteps(ready);
    expect(steps.map((s) => s.id)).toEqual(["get", "choose", "check", "runs"]);
    expect(states(ready)).toEqual(["done", "done", "done", "done"]);
    expect(steps[0]!.status).toBe("3 on this computer");
    expect(steps[1]!.status).toBe("All use Parakeet Unified English 0.6B");
    expect(steps[2]!.status).toBe("Passed Dec 20");
    expect(steps[3]!.status).toBe("12 this month");
  });

  it("asks for a model first and leaves the later steps waiting", () => {
    const none = { ...ready, modelCount: 0, defaultLabel: null, lastTest: null, monthRuns: 0 };
    expect(states(none)).toEqual(["todo", "idle", "idle", "idle"]);
    expect(speechSetupSteps(none)[0]!.tip).toContain("Parakeet Unified English");
    expect(speechSetupSteps({ ...none, downloading: true })[0]!.status).toBe("Downloading…");
  });

  it("flags a pick that is gone, an untested or failed test and failed runs", () => {
    expect(states({ ...ready, missingPick: true })[1]).toBe("todo");
    expect(states({ ...ready, lastTest: null })[2]).toBe("todo");
    expect(states({ ...ready, lastTest: { at: new Date(), ok: false } })[2]).toBe("todo");
    const failed = speechSetupSteps({ ...ready, monthFailed: 2 })[3]!;
    expect(failed.state).toBe("todo");
    expect(failed.status).toBe("2 failed runs this month");
  });

  it("counts uses with their own model", () => {
    expect(speechSetupSteps({ ...ready, ownModels: 1 })[1]!.status).toBe("Parakeet Unified English 0.6B + 1 own pick");
  });

  it("gives every step a tip and an anchor on the page", () => {
    for (const step of speechSetupSteps(ready)) {
      expect(step.tip.length).toBeGreaterThan(10);
      expect(step.href).toMatch(/^#(download|uses|test|runs)$/);
    }
  });
});
