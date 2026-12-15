import { BriefcaseBusiness, CircleCheck, Mail, Undo2 } from "lucide-react";
import { markThankYouSentAction } from "./actions";
import { CompanyBadge } from "@/components/company-badge";
import { CopyButton } from "@/components/copy-button";
import { SortableTable } from "@/components/sortable-table";
import { SubmitButton } from "@/components/submit-button";
import {
  Banner,
  ButtonLink,
  Card,
  CellLink,
  Chip,
  MetricCard,
  PageHeader,
} from "@/components/ui";
import { companyHref, interviewHref, jobHref, personHref } from "@/lib/links";
import { requireUnlocked } from "@/lib/app/server";
import { formatDate, formatTime } from "@/lib/jobs/calendar";
import { thankYouIndex } from "@/lib/services/thank-you-notes";

export const dynamic = "force-dynamic";

export default async function ThankYouNotesPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; ok?: string }>;
}) {
  const sp = await searchParams;
  const ctx = await requireUnlocked();
  const rows = thankYouIndex(ctx.database.db);
  const sent = rows.filter((r) => r.sentAt).length;
  const interviews = new Set(rows.map((r) => r.roundId)).size;
  return (
    <>
      <PageHeader title="Thank-you notes" eyebrow="Interviews">
        Every thank-you note, kept with its interview. Sort by any column, open
        a note to edit it, copy it into your own mail, then mark it sent. The
        app never sends anything.
      </PageHeader>

      {sp.error ? <Banner tone="error">{sp.error}</Banner> : null}
      {sp.ok ? <Banner tone="ok">{sp.ok}</Banner> : null}

      {rows.length === 0 ? (
        <Card title="No thank-you notes yet" icon={<Mail />}>
          <p className="text-sm text-muted">
            After an interview, open it on its job page, write or fill in the
            debrief, then draft the notes with Claude or write your own. They
            show here once they exist.
          </p>
          <div className="mt-4">
            <ButtonLink title="Open your jobs" href="/jobs" icon={<BriefcaseBusiness />}>
              Go to jobs
            </ButtonLink>
          </div>
        </Card>
      ) : (
        <>
          <div className="mb-6 grid gap-4 sm:grid-cols-3">
            <MetricCard
              label="Notes"
              value={rows.length}
              detail={`For ${interviews} ${interviews === 1 ? "interview" : "interviews"}`}
              icon={<Mail />}
            />
            <MetricCard
              label="Still to send"
              value={rows.length - sent}
              detail="Drafts not marked sent"
              icon={<Undo2 />}
            />
            <MetricCard
              label="Sent"
              value={sent}
              detail="Marked sent from your mail"
              icon={<CircleCheck />}
            />
          </div>
          <SortableTable
            id="ty"
            caption="Thank-you notes"
            columns={[
              { key: "company", label: "Company" },
              { key: "job", label: "Job" },
              { key: "interview", label: "Interview" },
              { key: "date", label: "Date", tdClassName: "whitespace-nowrap" },
              { key: "to", label: "To" },
              { key: "subject", label: "Subject" },
              { key: "status", label: "Status" },
              {
                key: "actions",
                label: "",
                srLabel: "Actions",
                sortable: false,
              },
            ]}
            rows={rows.map((r) => {
              const open = `/thank-you-notes/${r.roundId}#note-${r.roundId}-${r.index}`;
              const back = "/thank-you-notes";
              return {
                key: `${r.roundId}-${r.index}`,
                sort: {
                  company: r.company ?? "",
                  job: r.jobTitle,
                  interview: `${r.company ?? ""} ${String(r.roundNumber).padStart(3, "0")}`,
                  date: `${r.date} ${r.time ?? ""}`,
                  to: r.to,
                  subject: r.subject,
                  status: r.sentAt ? `1 ${r.sentAt}` : "0",
                },
                cells: {
                  company: (
                    <span className="flex items-center gap-2">
                      <CompanyBadge look={r.look} />
                      {r.companyId && r.company ? (
                        <CellLink href={companyHref(r.companyId)} className="font-bold">
                          {r.company}
                        </CellLink>
                      ) : (
                        <span className="font-bold text-ink">No company</span>
                      )}
                    </span>
                  ),
                  job: (
                    <CellLink href={jobHref(r.roleId)} className="font-normal">
                      {r.jobTitle}
                    </CellLink>
                  ),
                  interview: (
                    <CellLink href={`${interviewHref(r.roleId, r.roundId)}?tab=after#thanks-${r.roundId}`} className="font-normal">
                      <span className="font-bold">#{r.roundNumber}</span> {r.roundName}
                    </CellLink>
                  ),
                  date: (
                    <>
                      {formatDate(r.date, true)}
                      {r.time ? (
                        <span className="block text-xs text-muted">
                          {formatTime(r.time)}
                        </span>
                      ) : null}
                    </>
                  ),
                  to: (
                    <>
                      {r.toPersonId && r.companyId ? (
                        <CellLink href={personHref(r.companyId, r.toPersonId)} className="font-bold">
                          {r.to}
                        </CellLink>
                      ) : (
                        <span className="font-bold text-ink">{r.to}</span>
                      )}
                      {r.toDetail ? (
                        <span className="block text-xs text-muted">
                          {r.toDetail}
                        </span>
                      ) : null}
                    </>
                  ),
                  subject: (
                    <CellLink href={open} className="font-normal">
                      {r.subject || "(no subject)"}
                    </CellLink>
                  ),
                  status: r.sentAt ? (
                    <Chip tone="people">Sent {formatDate(r.sentAt, true)}</Chip>
                  ) : r.body.trim() ? (
                    <Chip>Draft</Chip>
                  ) : (
                    <Chip tone="product">Empty</Chip>
                  ),
                  actions: (
                    <div className="flex items-center gap-2">
                      <ButtonLink title="Open this note"
                        href={open}
                        variant="secondary"
                        icon={<Mail />}
                      >
                        Open
                      </ButtonLink>
                      <CopyButton text={r.body} label="Copy" variant="ghost" />
                      <form
                        action={markThankYouSentAction.bind(
                          null,
                          r.roundId,
                          r.index,
                          !r.sentAt,
                          back,
                        )}
                      >
                        <SubmitButton title={r.sentAt ? "Mark this note as not sent yet" : "Mark this note as sent"}
                          icon={r.sentAt ? <Undo2 /> : <CircleCheck />}
                          variant="ghost"
                          pending="Saving…"
                        >
                          {r.sentAt ? "Not sent" : "Mark sent"}
                        </SubmitButton>
                      </form>
                    </div>
                  ),
                },
              };
            })}
          />
        </>
      )}
    </>
  );
}
