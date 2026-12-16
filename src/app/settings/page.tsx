import Link from "next/link";
import { Trash2 } from "lucide-react";
import {
  Banner,
  Chip,
  PageHeader,
  tableClass,
  tableWrapClass,
  tdClass,
  thClass,
} from "@/components/ui";
import { SubmitButton } from "@/components/submit-button";
import { claudeStatus, requireUnlocked } from "@/lib/app/server";
import { CLAUDE_MODELS } from "@/lib/settings/claude-settings";
import {
  removeClaudeKeyAction,
  saveClaudeSettingsAction,
  testClaudeConnectionAction,
} from "./actions";
import { ClaudeSettingsForm } from "./claude-form";
import { SettingsShell } from "./settings-nav";

export const dynamic = "force-dynamic";

const SENT = [
  [
    "Extract questions",
    "The transcript or notes text",
    "When you click Extract questions",
  ],
  [
    "Speaker labels",
    "The transcript text in numbered sentences, the company, job and round, and the panel's names, interview roles and job titles",
    "When you click Label speakers with Claude or Label again with Claude",
  ],
  [
    "Run of show from a transcript",
    "The labelled transcript in numbered parts with each part's start time and speaker name, the round's name, and the run of show you planned for it",
    "When you click Split into sections with Claude or Compare the call with your plan",
  ],
  [
    "Extract facts",
    "Your CV text, or your LinkedIn profile PDF text with email, phone and links removed",
    "When you click Extract facts or import a PDF",
  ],
  [
    "LinkedIn ZIP",
    "Only your job descriptions and About section; the rest is read on this computer",
    "Only if you tick the Claude box",
  ],
  [
    "Score an answer",
    "The question, your answer's transcript, delivery numbers",
    "After each practice answer",
  ],
  [
    "AI answers (Question bank)",
    "Each picked question, your newest answer to it, verified facts only, and the brief of the job it was asked for",
    "When you press Write on AI answers in the Question bank",
  ],
  [
    "Suggest an answer",
    "The question, your answer, verified facts only, and the job's brief when practicing for a job",
    "After each score, or Draft best answers on an interview",
  ],
  [
    "Analyze a job description",
    "The job description and your bank's question wording, not your answers",
    "When you click Analyze",
  ],
  [
    "Company research",
    "The company name and role title, for web searches",
    "When you ask for a brief",
  ],
  [
    "Cheat sheet",
    "With Generate, the company name, role title, round name, each interviewer's name and public role, and any sections you added (with your own section's title and request) for web searches; then the job's brief, the interview, interviewer summaries, verified facts, best answers and what you said in this job's earlier interviews (pay talk removed); then the finished lines for a short check. Importing a PDF sheet sends its text",
    "When you build or import one. The prompt pack sends nothing: you paste it into claude.ai yourself",
  ],
  [
    "Cheat sheet structure",
    "The role, industry, level and hands-on share you chose for a job, the specification you typed, the current structure lines, and the job's title and competencies. Once saved, the profile also goes with that job's cheat sheet builds",
    "When you press an Update button on a job's Cheat sheet structure page",
  ],
  [
    "GitHub and portfolio",
    "The text of your public GitHub profile (profile, repositories you own, top READMEs) or your portfolio page, read on this computer first",
    "When you click Read GitHub or Read portfolio on Profile",
  ],
  [
    "Interviewer profile",
    "Their LinkedIn PDF text with email, phone and links removed",
    "When you upload one",
  ],
  [
    "Mock interview",
    "Each answer and question; at the end the whole interview and its scores. No profile facts",
    "During and after a mock interview",
  ],
  [
    "Debrief and follow-ups",
    "The interview's transcript or notes (fill-in); the questions asked (prep questions); your debrief notes (thank-you drafts)",
    "When you click Fill in from the transcript, Suggest prep questions or Draft with Claude",
  ],
  [
    "Seed or link the library",
    "Your answers document or imported answers, verified facts, question wording. A playbook .html page sends nothing",
    "When you seed the library or click Link my facts",
  ],
  [
    "Ask Claude too",
    "The type and text of your profile facts",
    "When you click it under Similar facts",
  ],
  [
    "Agreement check",
    "Answers you graded, to score them again",
    "When you run the check",
  ],
] as const;

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ removed?: string }>;
}) {
  const sp = await searchParams;
  await requireUnlocked();
  const status = await claudeStatus();
  const known = CLAUDE_MODELS.some((m) => m.id === status.model);
  const models = known
    ? CLAUDE_MODELS
    : [
        ...CLAUDE_MODELS,
        { id: status.model, label: status.model, hint: "from CLAUDE_MODEL" },
      ];
  const modelLabel =
    models.find((m) => m.id === status.model)?.label ?? status.model;

  return (
    <>
      <PageHeader title="Claude API" eyebrow="Settings">
        Question extraction, fact extraction, scoring and suggested answers use
        your own Anthropic API key. See what they use and cost under{" "}
        <Link href="/settings/usage" className="font-semibold text-accent-text hover:underline">
          Claude usage
        </Link>
        .
      </PageHeader>
      {sp.removed ? (
        <Banner tone="ok">The saved key was removed from your vault.</Banner>
      ) : null}
      <SettingsShell current="/settings">
        <section className="overflow-hidden rounded-xl border border-line bg-surface">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-navy-2 px-5 py-4 text-white">
            <h2 className="text-lg font-bold text-white">Connection</h2>
            {status.keySource ? (
              <span className="rounded-full bg-[#12302A] px-3 py-1 text-[13px] font-bold text-[#7FD6A8]">
                ● Key set
              </span>
            ) : (
              <span className="rounded-full bg-[#F8EEDD] px-3 py-1 text-[13px] font-bold text-[#7A4508]">
                ● Not connected
              </span>
            )}
          </div>
          <div className="flex flex-col gap-5 p-5">
            <p className="text-sm">
              Get a key at{" "}
              <a
                href="https://console.anthropic.com/settings/keys"
                target="_blank"
                rel="noreferrer"
                className="font-bold text-accent-text underline"
              >
                console.anthropic.com
              </a>
              , under API keys. Saving checks the key with Claude before it is
              stored; checking costs nothing.
            </p>
            <ClaudeSettingsForm
              models={models}
              currentModel={status.model}
              hasSavedKey={status.keySource === "vault"}
              saveAction={saveClaudeSettingsAction}
              testAction={testClaudeConnectionAction}
            />
            {status.keySource === "vault" ? (
              <form
                action={removeClaudeKeyAction}
                className="border-t border-line pt-5"
              >
                <SubmitButton title="Delete the saved Claude API key from your vault"
                  variant="danger"
                  icon={<Trash2 />}
                  pending="Removing…"
                >
                  Remove saved key
                </SubmitButton>
              </form>
            ) : null}
          </div>
        </section>

        <div className="grid gap-4 sm:grid-cols-3">
          <div className="rounded-xl border border-navy-line bg-navy-2 p-5 text-white">
            <div className="text-[13px] text-[#C9D6E3]">Key in use</div>
            <div className="mt-1 font-mono text-xl font-bold">
              {status.maskedKey ?? "None"}
            </div>
            <div className="mt-1 text-[13px] text-[#C9D6E3]">
              {status.keySource === "vault"
                ? "Saved in your vault"
                : status.keySource === "env"
                  ? "From ANTHROPIC_API_KEY in .env.local"
                  : "Add one above"}
            </div>
          </div>
          <div className="rounded-xl bg-steel p-5 text-white">
            <div className="text-[13px] text-[#E6EEF7]">Model</div>
            <div className="mt-1 text-xl font-bold">{modelLabel}</div>
            <div className="mt-1 text-[13px] text-[#E6EEF7]">
              Used for every Claude call
            </div>
          </div>
          <div className="rounded-xl bg-teal p-5 text-navy">
            <div className="text-[13px] font-bold">What is sent</div>
            <div className="mt-1.5 text-sm font-medium">
              Text only: transcripts, answers and verified facts. Never audio or
              original files.
            </div>
          </div>
        </div>

        <section>
          <h2 className="mb-2.5 text-lg font-bold">
            What goes to Claude, and when
          </h2>
          <div className={tableWrapClass}>
            <table className={tableClass}>
              <thead>
                <tr>
                  <th scope="col" className={thClass}>
                    Step
                  </th>
                  <th scope="col" className={thClass}>
                    What is sent
                  </th>
                  <th scope="col" className={thClass}>
                    When
                  </th>
                </tr>
              </thead>
              <tbody>
                {SENT.map(([step, what, when]) => (
                  <tr key={step}>
                    <td className={`${tdClass} font-bold text-ink`}>{step}</td>
                    <td className={tdClass}>{what}</td>
                    <td className={tdClass}>{when}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-[13px] text-muted">
            Audio is transcribed on this computer, and nothing from a connected calendar is ever sent. <Chip>Local only</Chip>
          </p>
        </section>
      </SettingsShell>
    </>
  );
}
