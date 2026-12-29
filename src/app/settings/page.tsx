import Link from "next/link";
import { Cable, Cpu, Gauge, KeyRound, ListChecks, Send, Trash2 } from "lucide-react";
import { FoldCard } from "@/components/fold-card";
import {
  Banner,
  Chip,
  PageHeader,
  tableClass,
  tableBleedClass,
  tdClass,
  thClass,
} from "@/components/ui";
import { SubmitButton } from "@/components/submit-button";
import { claudeStatus, requireUnlocked } from "@/lib/app/server";
import { connectionModelLabel } from "@/lib/ai/client";
import { canSearchWeb } from "@/lib/ai/web-search";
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
import { monthUsageBadge, UsageTab, type UsageSearch } from "./usage-tab";

export const dynamic = "force-dynamic";

const pill = "rounded-full bg-chip px-3 py-1 text-[13px] font-bold text-text";

type SettingsTab = "models" | "usage";

const TABS: { id: SettingsTab; href: string; label: string; title: string; icon: typeof Cpu }[] = [
  { id: "models", href: "/settings", label: "Models", title: "Which AI runs each task, and the services it can use", icon: Cpu },
  { id: "usage", href: "/settings?tab=usage", label: "Usage", title: "What the AI runs used and cost, run by run", icon: Gauge },
];

/** Models and Usage. Each is its own address, so links, refresh and the back button keep the tab. */
function AiTabs({ active, badges }: { active: SettingsTab; badges: Record<SettingsTab, string> }) {
  return (
    <nav aria-label="AI models and usage" className="flex gap-1 border-b border-line">
      {TABS.map(({ id, href, label, title, icon: Icon }) => {
        const on = id === active;
        return (
          <Link
            key={id}
            href={href}
            title={title}
            aria-current={on ? "page" : undefined}
            className={`-mb-px inline-flex min-h-11 items-center gap-2 border-b-2 px-4 text-sm font-bold ${on ? "border-accent text-ink" : "border-transparent text-muted hover:text-ink"}`}
          >
            <Icon className="size-4" aria-hidden />
            {label}
            <span className={`rounded-full px-2 text-xs ${on ? "bg-accent text-on-accent" : "bg-surface-2 text-muted"}`}>{badges[id]}</span>
          </Link>
        );
      })}
    </nav>
  );
}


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
    "When you click Label speakers with AI or Label again with AI",
  ],
  [
    "Run of show from a transcript",
    "The labeled transcript in numbered parts with each part's start time and speaker name, the round's name, and the run of show you planned for it",
    "When you click Split into sections with AI or Compare the call with your plan",
  ],
  [
    "Stories drafted from your answers",
    "Your best answers that tell no story yet and are at least 60 words long (the newest 60), the question each answers, the titles and headlines of your stories, your achievement and metric facts, and the competency names on your jobs",
    "When you press Draft stories on Stories, Draft from my answers",
  ],
  [
    "CV check against a posting",
    "The text of the CV you pick with email, phone and links removed (your name and employers stay in), the job's title, company and description, and your verified facts",
    "When you click Send to the AI and check, or Check again, on a job's Check your CV page",
  ],
  [
    "Round requirements from documents",
    "The job's title and company, the round's name, kind, people, format and length, the requirements it shows now, your notes on the round and the text of the documents attached to that round",
    "When you click Adapt from documents on a round under Prep by round",
  ],
  [
    "What interviewers care about and common ground",
    "The interviewer's name, role, title, company, LinkedIn summary and what they shared about work in earlier calls, and your verified facts",
    "After a LinkedIn PDF you upload is read, and when you click Read with AI on an interview",
  ],
  [
    "Likely questions matched to interviewers",
    "The job's title and company, the job description, the round's name, kind, plan and requirements, each interviewer's name, role, title, LinkedIn summary and what they shared in earlier calls, the likely questions on the interview, and questions asked or saved before for these people and roles, without other companies' names",
    "When you click Match with AI on an interview's likely questions",
  ],
  [
    "What interviewers shared",
    "The transcript or notes in numbered parts with each part's start time and speaker name, the round's and company's names, and the names of the panel and the company's people",
    "When you click Find personal details with AI on a transcript",
  ],
  [
    "Lessons followed in a call",
    "Your own answers from the labeled transcript with their start times and lengths, the interviewer's words just before each, the round's name, and the lessons you turned scoring on for with their checks",
    "When you click Check this call against your lessons on an interview, or Check rounds on a job's Lessons tab",
  ],
  [
    "Lesson check drafts",
    "The headline and detail of each lesson that has no check yet",
    "When you click Draft checks on the Lessons learned page",
  ],
  [
    "Possible lessons from your calls",
    "Your own answers from up to six recent labeled calls with their lengths, the interviewer's words just before each, the round names, and the headlines of your lessons and of possible lessons already found or dismissed",
    "When you click Look deeper with AI on the Lessons learned page",
  ],
  [
    "Extract facts",
    "Your CV text, or your LinkedIn profile PDF text with email, phone and links removed",
    "When you click Extract facts or import a PDF",
  ],
  [
    "LinkedIn ZIP",
    "Only your job descriptions and About section; the rest is read on this computer",
    "Only if you tick the AI box",
  ],
  [
    "Score an answer",
    "The question, your answer's transcript, delivery numbers (practice only), word counts made on this computer",
    "After each practice answer, or when you press Score all on Review scores",
  ],
  [
    "AI answers (Question bank)",
    "Each picked question, your newest answer to it, verified facts only, and the brief of the job it was asked for",
    "When you press Write on AI answers in the Question bank",
  ],
  [
    "Clean up a best answer",
    "The question, that best answer with what is still missing in it, and verified facts only",
    "When you press Clean up my answer on a best answer",
  ],
  [
    "Write a best answer",
    "The question, your newest answer to it (up to 4,000 characters), verified facts only, and the brief of the job it was asked for",
    "When you press Write the best answer on a best answer",
  ],
  [
    "Suggest an answer",
    "The question, your answer, verified facts only, and the job's brief when practicing for a job",
    "After each score, or Draft best answers on an interview",
  ],
  [
    "Clean up an answer",
    "The question, the answer, what the interviewer said just before, the scorer's weak points, verified facts only, and the job's brief",
    "When you press Clean up with AI on a scored answer",
  ],
  [
    "Analyze a job description",
    "The job description and your bank's question wording, not your answers",
    "When you click Analyze",
  ],
  [
    "Digests for What the AI sees",
    "One long source of one job (a debrief, the questions asked in its interviews, or its company research brief with what Dig deeper added, less the sections you switched off for that job), with the job title, company and round; never pay, the cover letter or What's in it for me",
    "In the background when you save a debrief or What the AI sees with a section set to Digest, or click Write digests",
  ],
  [
    "Company research",
    "The company name, the role title, and any Dig deeper topics and phrase you picked, for web searches. Fill details sends the company name only",
    "When you ask for a brief, press Add to this brief, or press Fill details on the About card",
  ],
  [
    "Interview pack highlights",
    "The company's name and the title and text of each document, link and note in its interview pack",
    "When you press AI Assessment on a company's Interview pack",
  ],
  [
    "Cheat sheet",
    "With Generate, the company name, role title, round name, each interviewer's name and public role, and any sections you added (with your own section's title and request) for web searches (with Research on file first, the company's research brief stands in for the company search); then the job's brief, the interview, interviewer summaries, verified facts, best answers and what you said in this job's earlier interviews (pay talk removed); then the finished lines for a short check. Importing a PDF sheet sends its text. Shortening a long sheet to one page sends the file's text and the addresses of its links, never its scripts or pictures",
    "When you build, import or shorten one. The prompt pack sends nothing: you paste it into claude.ai yourself",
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
    "Each answer and question; with a Tough interviewer, also the text of what you have said so far, once per answer; at the end the whole interview and its scores. A mock of one round also sends the round's name, who it is with, its parts and what it judges. No profile facts",
    "During and after a mock interview",
  ],
  [
    "Negotiation practice",
    "The job title and company, and what you say on the call. Only if you tick them: the offer's terms, your asks and reasons, and that another offer exists. Never your lowest or target numbers, what other offers pay, or your pay today",
    "When you start a negotiation practice with the AI, after agreeing to it that time. Practicing on your own sends nothing",
  ],
  [
    "Debrief and follow-ups",
    "The interview's transcript or notes, the questions you prepared to ask and the call's booked length (fill-in and Read my questions from the transcript); the questions asked (prep questions); your debrief notes and the interviewer lines you marked In thank-you notes (thank-you drafts)",
    "When you click Fill in from the transcript, Read my questions from the transcript, Suggest prep questions or Draft with AI",
  ],
  [
    "Seed or link the library",
    "Your answers document or imported answers, verified facts, question wording. A playbook .html page sends nothing",
    "When you seed the library or click Link my facts",
  ],
  [
    "Ask AI too",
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
  searchParams: Promise<UsageSearch & { tab?: string; removed?: string }>;
}) {
  const sp = await searchParams;
  const ctx = await requireUnlocked();
  const status = await claudeStatus();
  const tab: SettingsTab = sp.tab === "usage" ? "usage" : "models";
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
  const groupsWith = (offered: (c: (typeof connections)[number], model: string) => boolean): ModelChoiceGroup[] => [
    ...claudeGroups,
    ...connections
      .map((c) => ({
        label: c.local ? `${c.name} (this computer)` : c.name,
        choices: c.models.filter((m) => offered(c, m)).map((m) => ({ value: connectionRef(c.id, m), label: connectionModelLabel(c.name, m) })),
      }))
      .filter((g) => g.choices.length),
  ];
  const allGroups = groupsWith(() => true);
  const webGroups = groupsWith(canSearchWeb);
  const refLabel = (ref: string | null): string | null => {
    const t = ref ? parseTargetRef(ref) : null;
    if (!t) return null;
    if (t.kind === "claude") return models.find((m) => m.id === t.model)?.label ?? t.model;
    const c = connections.find((x) => x.id === t.connectionId);
    return c ? connectionModelLabel(c.name, t.model) : null;
  };
  const defaultLabel = refLabel(routing.default) ?? modelLabel;
  const defaultTarget = routing.default ? parseTargetRef(routing.default) : null;
  const defaultConnection = defaultTarget?.kind === "conn" ? connections.find((c) => c.id === defaultTarget.connectionId) : undefined;
  const webDefaultLabel = defaultTarget && defaultConnection && !canSearchWeb(defaultConnection, defaultTarget.model) ? modelLabel : defaultLabel;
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
      <PageHeader title="AI models and usage">
        Which AI runs each task, and what it has used and cost. Connect Claude with your own Anthropic API key, another online
        service, or a model on this computer, then pick which one does each task.
      </PageHeader>
      {sp.removed ? <Banner tone="ok">The saved key was removed from your vault.</Banner> : null}
      <SettingsShell current="/settings">
        <AiTabs
          active={tab}
          badges={{ models: ownChoices ? `${ownChoices} changed` : "All default", usage: monthUsageBadge(ctx.database.db) }}
        />
        {tab === "usage" ? (
          <UsageTab sp={sp} db={ctx.database.db} />
        ) : (
          <>
            {/* Connections side by side; the task list and the sent list run the full width below. */}
            <div className="grid items-start gap-5 xl:grid-cols-2">
              <div className="flex min-w-0 flex-col gap-5">
                <FoldCard
                  storageKey="settings-ai:in-use"
                  title="In use now"
                  icon={<Cpu />}
                  summary={defaultLabel}
                  actions={<span className={pill}>{monthUsageBadge(ctx.database.db)}</span>}
                >
                  <dl className="grid gap-4 text-sm sm:grid-cols-3">
                    <div>
                      <dt className="text-[13px] text-muted">Claude key</dt>
                      <dd className="mt-1 font-mono font-bold text-ink">{status.maskedKey ?? "None"}</dd>
                      <dd className="text-[12px] text-muted">
                        {status.keySource === "vault" ? "Saved in your vault" : status.keySource === "env" ? "From ANTHROPIC_API_KEY in .env.local" : "Only Claude models need one"}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[13px] text-muted">Default model</dt>
                      <dd className="mt-1 font-bold text-ink">{defaultLabel}</dd>
                      <dd className="text-[12px] text-muted">
                        {ownChoices ? `${ownChoices} ${ownChoices === 1 ? "task uses" : "tasks use"} another model` : "Used for every task"}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[13px] text-muted">What is sent</dt>
                      <dd className="mt-1 text-[13px] font-medium text-ink">Text only. Never audio or original files.</dd>
                      <dd className="text-[12px]">
                        <a href="#sent" className="font-semibold text-accent-text underline">
                          See every step
                        </a>
                      </dd>
                    </div>
                  </dl>
                </FoldCard>

                <FoldCard
                  storageKey="settings-ai:claude"
                  title="Claude connection"
                  icon={<KeyRound />}
                  summary={`${modelLabel}${status.maskedKey ? ` · key ${status.maskedKey}` : ""}`}
                  actions={
                    status.keySource ? (
                      <span className="rounded-full bg-people-soft px-3 py-1 text-[13px] font-bold text-people">● Key set</span>
                    ) : (
                      <span className="rounded-full bg-product-soft px-3 py-1 text-[13px] font-bold text-product">● Not connected</span>
                    )
                  }
                >
                  <div className="flex flex-col gap-5">
                    <p className="text-sm">
                      Get a key at{" "}
                      <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noreferrer" className="font-bold text-accent-text underline">
                        console.anthropic.com
                      </a>
                      , under API keys. Saving checks the key with Claude before it is stored; checking costs nothing.
                    </p>
                    <ClaudeSettingsForm
                      models={models}
                      currentModel={status.model}
                      hasSavedKey={status.keySource === "vault"}
                      saveAction={saveClaudeSettingsAction}
                      testAction={testClaudeConnectionAction}
                    />
                    {status.keySource === "vault" ? (
                      <form action={removeClaudeKeyAction} className="border-t border-line pt-5">
                        <SubmitButton title="Delete the saved Claude API key from your vault" variant="danger" icon={<Trash2 />} pending="Removing…">
                          Remove saved key
                        </SubmitButton>
                      </form>
                    ) : null}
                  </div>
                </FoldCard>
              </div>

              <FoldCard
                storageKey="settings-ai:services"
                title="Other AI services"
                icon={<Cable />}
                summary={connections.map((c) => c.name).join(", ") || "None added"}
                actions={
                  <span className={pill}>
                    {connections.length} {connections.length === 1 ? "connection" : "connections"}
                  </span>
                }
                className="min-w-0"
              >
                <div className="flex flex-col gap-4">
                  <p className="text-sm">
                    Add any service with an OpenAI-style API: OpenAI, OpenRouter, Groq, Gemini, or a model running on this computer in Ollama or LM
                    Studio. Then pick it for the tasks below. Adding checks that the service answers by asking for its model list, which costs
                    nothing. Open a service to change its models or remove it.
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
                    Local models: long transcripts need a large context window. In Ollama, raise the context length (for example
                    OLLAMA_CONTEXT_LENGTH=32768) or long texts are cut off without warning. Answers from other models are checked against the same
                    shapes as Claude&apos;s; a model that gets the shape wrong twice shows an error.
                  </p>
                </div>
              </FoldCard>
            </div>

            <FoldCard
              storageKey="settings-ai:tasks"
              title="Model for each task"
              icon={<ListChecks />}
              summary={`Default: ${defaultLabel}`}
              actions={<span className={pill}>{ownChoices ? `${ownChoices} with their own model` : "All on the default"}</span>}
            >
              <div className="flex flex-col gap-4">
                <p className="text-sm">
                  Try a stronger model where quality matters most (scoring, cheat sheets) and a cheaper or local one for routine work (speaker
                  labels, sorting). Compare the results and costs on the{" "}
                  <Link href="/settings?tab=usage" className="font-semibold text-accent-text underline">
                    Usage
                  </Link>{" "}
                  tab.
                </p>
                <TaskModelsForm
                  action={saveTaskModelsAction}
                  defaultLabel={defaultLabel}
                  currentDefault={routing.default ?? ""}
                  allGroups={allGroups}
                  webGroups={webGroups}
                  webDefaultLabel={webDefaultLabel}
                  sections={taskSections}
                />
              </div>
            </FoldCard>

            <FoldCard
              id="sent"
              storageKey="settings-ai:sent"
              defaultOpen={false}
              title="What is sent, and when"
              icon={<Send />}
              summary="Text only: transcripts, answers and verified facts. Never audio or original files."
              actions={<span className={pill}>{SENT.length} steps</span>}
              padded={false}
            >
              <div className="flex flex-col gap-2.5 p-5 text-sm">
                <p>
                  Each task sends this only to the service picked for it. A model on this computer keeps it on this computer. Web searches run on the side of the service that does the task; a model on this computer can&apos;t search.
                </p>
                <p className="text-[13px] text-muted">
                  Audio is transcribed on this computer, and nothing from a connected calendar is ever sent. <Chip>Local only</Chip>
                </p>
              </div>
              <div className={`${tableBleedClass} border-t border-line`}>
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
            </FoldCard>
          </>
        )}
      </SettingsShell>
    </>
  );
}
