import Link from "next/link";
import { Cable, KeyRound, ListChecks, Trash2 } from "lucide-react";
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
import { connectionModelLabel } from "@/lib/ai/client";
import { AI_PRESETS, claudeRef, connectionRef, FEATURE_GROUPS, featureName, parseTargetRef, WEB_SEARCH_FEATURES } from "@/lib/ai/providers";
import { getAiRouting } from "@/lib/services/settings";
import { CLAUDE_MODELS, publicConnection } from "@/lib/settings/claude-settings";
import {
  addConnectionAction,
  refreshConnectionAction,
  removeConnectionAction,
  saveConnectionModelsAction,
  saveTaskModelsAction,
} from "./ai-actions";
import { AddConnectionForm, ConnectionCard } from "./ai-connections";
import { TaskModelsForm, type ModelChoiceGroup } from "./task-models-form";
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
    "The transcript or notes text, and the names and descriptions of your question categories",
    "When you click Extract questions",
  ],
  [
    "Suggest categories",
    "The questions under review, the one you are adding or the bank questions you pick, the start of your answer to each, and your question categories' names and descriptions",
    "When you click Suggest categories on a transcript review or Add a question, or Categorize under AI categories in the Question bank",
  ],
  [
    "Speaker labels",
    "The transcript text in numbered sentences, the company, job and round, and the panel's names, interview roles and job titles",
    "When you click Label speakers with Claude or Label again with Claude",
  ],
  [
    "Run of show from a transcript",
    "The labeled transcript in numbered parts with each part's start time and speaker name, the round's name, and the run of show you planned for it",
    "When you click Split into sections with Claude or Compare the call with your plan",
  ],
  [
    "What interviewers shared",
    "The transcript or notes in numbered parts with each part's start time and speaker name, the round's and company's names, and the names of the panel and the company's people",
    "When you click Find personal details with Claude on a transcript",
  ],
  [
    "Lessons followed in a call",
    "Your own answers from the labeled transcript with their start times and lengths, the interviewer's words just before each, the round's name, and the lessons you turned scoring on for with their checks",
    "When you click Check this call against your lessons",
  ],
  [
    "Lesson check drafts",
    "The headline and detail of each lesson that has no check yet",
    "When you click Draft checks on the Lessons learned page",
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
    "The company name, the role title, and any Dig deeper topics and phrase you picked, for web searches. Fill details sends the company name only",
    "When you ask for a brief, press Add to this brief, or press Fill details on the About card",
  ],
  [
    "Cheat sheet",
    "With Generate, the company name, role title, round name, each interviewer's name and public role, and any sections you added (with your own section's title and request) for web searches; then the job's brief, the interview, interviewer summaries, verified facts, best answers and what you said in this job's earlier interviews (pay talk removed); then the finished lines for a short check. Importing a PDF sheet sends its text",
    "When you build or import one. The prompt pack sends nothing: you paste it into claude.ai yourself",
  ],
  [
    "Cheat sheet structure",
    "The role, industry, level and hands-on share you chose for a job or a role, the specification you typed, the current structure lines, and the job's title and competencies (on a role, the role's name). Once saved, the profile also goes with the cheat sheet builds of that job, or of every job that follows the role",
    "When you press an Update button on a job's or a role's Cheat sheet structure page",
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
    "The interview's transcript or notes, the questions you prepared to ask and the call's booked length (fill-in and Read my questions from the transcript); the questions asked (prep questions); your debrief notes and the interviewer lines you marked In thank-you notes (thank-you drafts)",
    "When you click Fill in from the transcript, Read my questions from the transcript, Suggest prep questions or Draft with Claude",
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
  const ctx = await requireUnlocked();
  const status = await claudeStatus();
  const saved = await ctx.settings.read();
  const connections = saved.connections.map(publicConnection);
  const routing = getAiRouting(ctx.database.db);
  const known = CLAUDE_MODELS.some((m) => m.id === status.model);
  const models = known
    ? CLAUDE_MODELS
    : [
        ...CLAUDE_MODELS,
        { id: status.model, label: status.model, hint: "from CLAUDE_MODEL" },
      ];
  const modelLabel =
    models.find((m) => m.id === status.model)?.label ?? status.model;

  const claudeGroups: ModelChoiceGroup[] = [
    { label: "Claude", choices: models.map((m) => ({ value: claudeRef(m.id), label: `${m.label} · ${m.hint}` })) },
  ];
  const allGroups: ModelChoiceGroup[] = [
    ...claudeGroups,
    ...connections
      .filter((c) => c.models.length)
      .map((c) => ({
        label: c.local ? `${c.name} (this computer)` : c.name,
        choices: c.models.map((m) => ({ value: connectionRef(c.id, m), label: connectionModelLabel(c.name, m) })),
      })),
  ];
  const refLabel = (ref: string | null): string | null => {
    const t = ref ? parseTargetRef(ref) : null;
    if (!t) return null;
    if (t.kind === "claude") return models.find((m) => m.id === t.model)?.label ?? t.model;
    const c = connections.find((x) => x.id === t.connectionId);
    return c ? connectionModelLabel(c.name, t.model) : null;
  };
  const defaultLabel = refLabel(routing.default) ?? modelLabel;
  const ownChoices = Object.keys(routing.features).length;
  const taskSections = FEATURE_GROUPS.map((g) => ({
    title: g.title,
    rows: g.features.map((f) => ({
      feature: f,
      label: featureName(f),
      webSearch: WEB_SEARCH_FEATURES.has(f),
      current: routing.features[f] ?? "",
    })),
  }));

  return (
    <>
      <PageHeader title="AI models" eyebrow="Settings">
        Question extraction, scoring, suggested answers and the other AI tasks
        run on Claude with your own Anthropic API key, or on other services you
        add, including models on this computer. See what they use and cost under{" "}
        <Link href="/settings/usage" className="font-semibold text-accent-text hover:underline">
          AI usage
        </Link>
        .
      </PageHeader>
      {sp.removed ? (
        <Banner tone="ok">The saved key was removed from your vault.</Banner>
      ) : null}
      <SettingsShell current="/settings">
        <section className="overflow-hidden rounded-xl border border-line bg-surface">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-navy-2 px-5 py-4 text-white">
            <h2 className="flex items-center gap-2 text-lg font-bold text-white">
              <KeyRound className="size-5" aria-hidden /> Claude connection
            </h2>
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

        <section className="overflow-hidden rounded-xl border border-line bg-surface">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-navy-2 px-5 py-4 text-white">
            <h2 className="flex items-center gap-2 text-lg font-bold text-white">
              <Cable className="size-5" aria-hidden /> Other AI services
            </h2>
            <span className="rounded-full bg-[#1F3A55] px-3 py-1 text-[13px] font-bold text-[#C9D6E3]">
              {connections.length} {connections.length === 1 ? "connection" : "connections"}
            </span>
          </div>
          <div className="flex flex-col gap-5 p-5">
            <p className="text-sm">
              Add any service with an OpenAI-style API: OpenAI, OpenRouter,
              Groq, Gemini, or a model running on this computer in Ollama or LM
              Studio. Then pick it for the tasks below. Adding checks that the
              service answers by asking for its model list, which costs
              nothing.
            </p>
            {connections.map((c) => (
              <ConnectionCard
                key={c.id}
                connection={c}
                saveModelsAction={saveConnectionModelsAction}
                refreshAction={refreshConnectionAction}
                removeAction={removeConnectionAction}
              />
            ))}
            <AddConnectionForm presets={AI_PRESETS} action={addConnectionAction} startOpen={connections.length === 0} />
            <p className="text-[13px] text-muted">
              Local models: long transcripts need a large context window. In
              Ollama, raise the context length (for example
              OLLAMA_CONTEXT_LENGTH=32768) or long texts are cut off without
              warning. Answers from other models are checked against the same
              shapes as Claude&apos;s; a model that gets the shape wrong twice
              shows an error.
            </p>
          </div>
        </section>

        <section className="overflow-hidden rounded-xl border border-line bg-surface">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-navy-2 px-5 py-4 text-white">
            <h2 className="flex items-center gap-2 text-lg font-bold text-white">
              <ListChecks className="size-5" aria-hidden /> Model for each task
            </h2>
            <span className="rounded-full bg-[#1F3A55] px-3 py-1 text-[13px] font-bold text-[#C9D6E3]">
              {ownChoices ? `${ownChoices} with their own model` : "All on the default"}
            </span>
          </div>
          <div className="flex flex-col gap-4 p-5">
            <p className="text-sm">
              Try a stronger model where quality matters most (scoring, cheat
              sheets) and a cheaper or local one for routine work (speaker
              labels, sorting). Compare the results and costs under AI usage.
            </p>
            <TaskModelsForm
              action={saveTaskModelsAction}
              defaultLabel={defaultLabel}
              currentDefault={routing.default ?? ""}
              allGroups={allGroups}
              claudeGroups={claudeGroups}
              sections={taskSections}
            />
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
            <div className="text-[13px] text-[#E6EEF7]">Default model</div>
            <div className="mt-1 text-xl font-bold">{defaultLabel}</div>
            <div className="mt-1 text-[13px] text-[#E6EEF7]">
              {ownChoices
                ? `${ownChoices} ${ownChoices === 1 ? "task uses" : "tasks use"} another model`
                : "Used for every task"}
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
          <p className="mb-2.5 text-sm">
            A task you send to another service sends that service the same
            content instead of Claude. A connection on this computer keeps it on
            this computer.
          </p>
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
