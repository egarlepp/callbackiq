import { CalendarClock, Copy, LayoutGrid, ListChecks, RotateCcw, Save } from "lucide-react";
import { PlaybookFields } from "@/app/jobs/[roleId]/round-requirements";
import {
  resetKindRequirementsAction,
  saveDefaultBoxesAction,
  saveKindBoxesAction,
  saveKindRequirementsAction,
} from "@/app/jobs/requirements-actions";
import { resetKindStepsAction } from "@/app/jobs/prep-actions";
import { RolesTabs } from "@/components/roles-tabs";
import { SubmitButton } from "@/components/submit-button";
import { Banner, Card, PageHeader, selectClass } from "@/components/ui";
import { requireUnlocked } from "@/lib/app/server";
import { offsetLabel } from "@/lib/jobs/prep";
import { kindStepSettings } from "@/lib/services/prep-steps";
import {
  ROUND_TEMPLATE_BLURBS,
  ROUND_TEMPLATE_LABELS,
  kindPlaybook,
  kindsByTemplate,
} from "@/lib/jobs/round-playbooks";
import {
  DEFAULT_ROUND_PINS,
  MAX_ROUND_PINS,
  ROUND_SECTIONS,
  ROUND_SECTION_LABELS,
  kindEdits,
  roundBoxSettings,
  roundsWithOwnPins,
  type RoundSection,
} from "@/lib/services/round-requirements";

export const dynamic = "force-dynamic";

/** Up to three boxes, in the order they show: one select per place. */
function BoxPickers({ pins, what }: { pins: readonly RoundSection[]; what: string }) {
  return (
    <div className="flex flex-wrap gap-2">
      {Array.from({ length: MAX_ROUND_PINS }, (_, i) => (
        <label key={i} className="flex items-center gap-1.5 text-xs font-bold text-muted">
          Box {i + 1}
          <select
            name="pin"
            defaultValue={pins[i] ?? ""}
            aria-label={`Box ${i + 1} on ${what}`}
            title={`The section shown as box ${i + 1} on ${what}. "None" leaves the place empty; a section picked twice shows once.`}
            className={`${selectClass} !py-1.5 font-normal`}
          >
            <option value="">None</option>
            {ROUND_SECTIONS.map((sec) => (
              <option key={sec} value={sec}>
                {ROUND_SECTION_LABELS[sec]}
              </option>
            ))}
          </select>
        </label>
      ))}
    </div>
  );
}

/** The boxes as small tiles in their order, the way a round lays them out. */
function BoxPreview({ pins }: { pins: readonly RoundSection[] }) {
  if (pins.length === 0) return <span className="text-xs text-muted">No boxes: every section shows as a small card.</span>;
  return (
    <span className="flex flex-wrap gap-1.5" aria-label={`Boxes: ${pins.map((p) => ROUND_SECTION_LABELS[p]).join(", ")}`}>
      {pins.map((p) => (
        <span key={p} className="rounded-md border border-line-2 bg-surface px-2 py-1 text-[11px] font-bold text-ink">
          {ROUND_SECTION_LABELS[p]}
        </span>
      ))}
    </span>
  );
}

/** What each kind of round needs from you, for every job: the built-in requirements and your edits to them. */
export default async function RoundKindsPage({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string; error?: string; open?: string }>;
}) {
  const sp = await searchParams;
  const ctx = await requireUnlocked();
  const edits = kindEdits(ctx.database.db);
  const boxes = roundBoxSettings(ctx.database.db);
  const savedSteps = kindStepSettings(ctx.database.db);
  const ownChoice = roundsWithOwnPins(ctx.database.db);
  const defaultPins = boxes.fallback ?? [...DEFAULT_ROUND_PINS];
  const groups = kindsByTemplate();
  const total = groups.reduce((n, g) => n + g.kinds.length, 0);

  return (
    <>
      <PageHeader title="Rounds">
        What each kind of interview round needs from you: how it works, what
        they judge, what to bring and the prep. A round on a job starts from its
        kind here; on the job you can then change it for that one round, or have
        the AI adapt it from the round&apos;s documents. {total} kinds,{" "}
        {edits.size} edited by you.
      </PageHeader>
      <RolesTabs active="rounds" />

      {sp.error ? <Banner tone="error">{sp.error}</Banner> : null}
      {sp.ok ? <Banner tone="ok">{sp.ok}</Banner> : null}

      <div className="space-y-5">
        <Card id="boxes" title="Boxes on a round" icon={<LayoutGrid />}>
          <p className="mb-3 text-sm text-muted">
            On a job, a round shows up to {MAX_ROUND_PINS} of its sections as boxes; the rest are small cards that open the round&apos;s drawer. Pick the
            default here, and a kind&apos;s own boxes under that kind below. A round&apos;s own choice wins, then its kind&apos;s, then this default.
          </p>
          <form action={saveDefaultBoxesAction} className="space-y-3">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <BoxPickers pins={defaultPins} what="every round" />
              <BoxPreview pins={defaultPins} />
            </div>
            <fieldset className="flex flex-wrap gap-x-5 gap-y-1.5 text-sm">
              <legend className="sr-only">When a round shows boxes</legend>
              <label className="flex items-center gap-2" title="A round shows its boxes from the day it is added, filled with what its kind usually needs">
                <input type="radio" name="when" value="every" defaultChecked={boxes.everyRound} className="size-4 accent-[var(--accent)]" />
                Show boxes on every round
              </label>
              <label className="flex items-center gap-2" title="A round shows boxes only once it has something of its own: a document was read, or you edited it or chose its boxes">
                <input type="radio" name="when" value="adapted" defaultChecked={!boxes.everyRound} className="size-4 accent-[var(--accent)]" />
                Only once a document was read or the round was edited
              </label>
            </fieldset>
            <SubmitButton icon={<Save />} pending="Saving…" title="Save the default boxes and when rounds show them, for all jobs">
              Save the default
            </SubmitButton>
          </form>
        </Card>
        {groups.map((g) => (
          <Card
            key={g.template}
            title={`${ROUND_TEMPLATE_LABELS[g.template]} (${g.kinds.length})`}
            icon={<ListChecks />}
          >
            <p className="mb-3 text-sm text-muted">
              {ROUND_TEMPLATE_BLURBS[g.template]}
            </p>
            <div className="divide-y divide-line rounded-lg border border-line">
              {g.kinds.map((kind) => {
                const edited = edits.has(kind.key);
                const playbook = kindPlaybook(kind, edits);
                const own = boxes.kinds.get(kind.key);
                const pins = own ?? defaultPins;
                const rounds = ownChoice.get(kind.key) ?? 0;
                const steps = savedSteps.get(kind.key);
                return (
                  <details
                    key={kind.key}
                    id={`kind-${kind.key}`}
                    open={sp.open === kind.key}
                    className="group scroll-mt-32"
                  >
                    <summary
                      className="flex cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5"
                      title={`Show and edit what a ${kind.label} round needs`}
                    >
                      <span className="font-bold text-ink">{kind.label}</span>
                      <span className="min-w-0 flex-1 truncate text-sm text-muted">
                        {kind.description}
                      </span>
                      <span
                        className={`hidden whitespace-nowrap text-[11px] sm:inline ${own ? "font-bold text-accent-text" : "text-muted"}`}
                        title={own ? `Boxes chosen for ${kind.label} rounds` : "Boxes: the default"}
                      >
                        {pins.map((p) => ROUND_SECTION_LABELS[p]).join(" · ") || "No boxes"}
                      </span>
                      {edited ? (
                        <span
                          className="rounded-full border border-accent px-2 py-px text-[11px] font-bold text-accent-text"
                          title="You changed this kind; rounds of this kind use your version"
                        >
                          Edited
                        </span>
                      ) : null}
                    </summary>
                    <form action={saveKindBoxesAction.bind(null, kind.key)} className="space-y-3 border-t border-line bg-surface-2 p-4">
                      <div className="flex flex-wrap items-baseline gap-x-2">
                        <span className="inline-flex items-center gap-1.5 text-sm font-bold text-ink">
                          <LayoutGrid className="size-4 text-accent-text" aria-hidden />
                          Boxes on the round
                        </span>
                        <span className="text-xs text-muted">
                          {own ? `Chosen for ${kind.label} rounds.` : "Following the default."}
                          {rounds ? ` ${rounds} ${rounds === 1 ? "round has" : "rounds have"} their own choice and keep it.` : ""}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                        <BoxPickers pins={pins} what={`${kind.label} rounds`} />
                        <BoxPreview pins={pins} />
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <SubmitButton
                          variant="secondary"
                          icon={<Save />}
                          pending="Saving…"
                          name="scope"
                          value="kind"
                          title={`Show these boxes on every ${kind.label} round, on all jobs, unless a round has its own choice`}
                        >
                          Save boxes for every {kind.label} round
                        </SubmitButton>
                        <SubmitButton
                          variant="ghost"
                          icon={<Copy />}
                          pending="Copying…"
                          name="scope"
                          value="copy"
                          title={`Give all ${g.kinds.length} kinds under ${ROUND_TEMPLATE_LABELS[g.template]} these boxes`}
                        >
                          Copy to all {g.kinds.length} {ROUND_TEMPLATE_LABELS[g.template]} kinds
                        </SubmitButton>
                        {own ? (
                          <SubmitButton
                            variant="ghost"
                            icon={<RotateCcw />}
                            pending="Resetting…"
                            name="scope"
                            value="default"
                            title={`Drop the choice for ${kind.label} rounds and show the default boxes`}
                          >
                            Use the default
                          </SubmitButton>
                        ) : null}
                      </div>
                    </form>
                    <form
                      action={saveKindRequirementsAction.bind(null, kind.key)}
                      className="space-y-4 border-t border-line bg-surface-2 p-4"
                    >
                      <PlaybookFields playbook={playbook} withAsks={false} />
                      <div className="flex flex-wrap gap-2">
                        <SubmitButton
                          icon={<Save />}
                          pending="Saving…"
                          title={`Save for every ${kind.label} round, on all jobs. A round with its own version keeps it.`}
                        >
                          Save for every {kind.label} round
                        </SubmitButton>
                        {edited ? (
                          <SubmitButton
                            variant="ghost"
                            icon={<RotateCcw />}
                            pending="Resetting…"
                            formAction={resetKindRequirementsAction.bind(
                              null,
                              kind.key,
                            )}
                            title={`Throw away your changes to ${kind.label} and use the built-in requirements again`}
                          >
                            Back to built-in
                          </SubmitButton>
                        ) : null}
                      </div>
                    </form>
                    {steps ? (
                      <form
                        action={resetKindStepsAction.bind(null, kind.key)}
                        className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line bg-surface-2 px-4 py-3 text-sm"
                      >
                        <span className="inline-flex items-center gap-1.5 font-bold text-ink">
                          <CalendarClock className="size-4" aria-hidden />
                          Prep steps you saved for this kind
                        </span>
                        <span className="min-w-0 flex-1 basis-64 text-muted">
                          {[
                            Object.keys(steps.days).length ? `${Object.keys(steps.days).length} with their own day` : "",
                            steps.off.length ? `${steps.off.length} taken off` : "",
                            Object.keys(steps.titles).length ? `${Object.keys(steps.titles).length} reworded` : "",
                            Object.keys(steps.order).length ? "your own order" : "",
                            steps.extra.length ? `added: ${steps.extra.map((e) => `${e.title} (${offsetLabel(e.offsetDays).toLowerCase()})`).join("; ")}` : "",
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                          . Change them from a booked round of this kind: Edit steps, then Use these for every {kind.label} round.
                        </span>
                        <SubmitButton
                          variant="ghost"
                          icon={<RotateCcw />}
                          pending="Resetting…"
                          title={`Forget the prep steps saved for ${kind.label} rounds and use the typical ones again`}
                        >
                          Back to the typical steps
                        </SubmitButton>
                      </form>
                    ) : null}
                  </details>
                );
              })}
            </div>
          </Card>
        ))}
      </div>
    </>
  );
}
