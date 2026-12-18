import { ListChecks, RotateCcw, Save } from "lucide-react";
import { PlaybookFields } from "@/app/jobs/[roleId]/round-requirements";
import {
  resetKindRequirementsAction,
  saveKindRequirementsAction,
} from "@/app/jobs/requirements-actions";
import { RolesTabs } from "@/components/roles-tabs";
import { SubmitButton } from "@/components/submit-button";
import { Banner, Card, PageHeader } from "@/components/ui";
import { requireUnlocked } from "@/lib/app/server";
import {
  ROUND_TEMPLATE_BLURBS,
  ROUND_TEMPLATE_LABELS,
  kindPlaybook,
  kindsByTemplate,
} from "@/lib/jobs/round-playbooks";
import { kindEdits } from "@/lib/services/round-requirements";

export const dynamic = "force-dynamic";

/** What each kind of round needs from you, for every job: the built-in requirements and your edits to them. */
export default async function RoundKindsPage({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string; error?: string; open?: string }>;
}) {
  const sp = await searchParams;
  const ctx = await requireUnlocked();
  const edits = kindEdits(ctx.database.db);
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
                      {edited ? (
                        <span
                          className="rounded-full border border-accent px-2 py-px text-[11px] font-bold text-accent-text"
                          title="You changed this kind; rounds of this kind use your version"
                        >
                          Edited
                        </span>
                      ) : null}
                    </summary>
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
