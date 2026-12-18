import { FoldCard } from "@/components/fold-card";
import { FileText } from "lucide-react";
import type { ReactNode } from "react";
import { PillTabs, type PillTab } from "@/components/pill-tabs";
import { PostingView } from "@/components/posting-view";
import { competenciesToMarkdown } from "@/lib/jobs/competency-markdown";
import { parsePosting } from "@/lib/jobs/posting";
import type { JobOption } from "@/lib/services/jobs";
import type { RoleTargeting } from "@/lib/services/targeting";
import { saveCompetenciesAction } from "./actions";
import { CompetencyEditor } from "./competency-editor";
import { JobDescriptionForm } from "./jd-form";

export const JD_TABS = ["posting", "competencies", "replace"] as const;
export type JdTab = (typeof JD_TABS)[number];

/**
 * One card for the job description: the posting itself, the competencies
 * Claude found in it (as Markdown you can edit), and a way to replace it.
 * Side by side already shows the posting, so there the Posting tab is left out.
 */
export function JobDescriptionCard({
  roleId,
  t,
  postingActions,
  jobOptions,
  initial,
  showPosting,
  editCompetencies,
}: {
  roleId: string;
  t: RoleTargeting;
  postingActions: ReactNode;
  jobOptions: readonly JobOption[];
  initial: JdTab | null;
  showPosting: boolean;
  /** Open the Competencies tab in edit mode, as after a save that failed. */
  editCompetencies: boolean;
}) {
  const text = t.jobDescription?.text ?? "";
  const tabs: PillTab[] = [];
  if (showPosting && text) {
    tabs.push({
      id: "posting",
      label: "Posting",
      title: "The job description, organized as Markdown",
      content: (
        <div>
          <div className="mb-3">{postingActions}</div>
          <PostingView blocks={parsePosting(text)} />
        </div>
      ),
    });
  }
  if (t.role.analyzedAt || t.role.competencies.length) {
    tabs.push({
      id: "competencies",
      label: "Competencies",
      title: "The competencies Claude found in the job description, with their weights and evidence",
      content: (
        <CompetencyEditor
          markdown={competenciesToMarkdown(t.coverage.map((c) => ({ name: c.name, weight: c.weight, evidence: c.evidence })))}
          action={saveCompetenciesAction.bind(null, roleId)}
          startEditing={editCompetencies}
        />
      ),
    });
  }
  tabs.push({
    id: "replace",
    label: "Replace",
    title: "Replace this job's description with a new file or pasted text",
    content: <JobDescriptionForm jobs={jobOptions} fixedJob={roleId} />,
  });
  const start = initial && tabs.some((x) => x.id === initial) ? initial : tabs[0]?.id;
  return (
    <FoldCard storageKey="job-fit:job-description" id="job-description" className="scroll-mt-32" title="Job description & competencies" icon={<FileText />}>
      <PillTabs key={start} tabs={tabs} initial={start} label="Job description and competencies" />
    </FoldCard>
  );
}
