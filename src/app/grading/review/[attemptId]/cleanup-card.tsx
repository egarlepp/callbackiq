import Link from "next/link";
import { eq } from "drizzle-orm";
import { ArrowLeftRight, BookOpen, CircleAlert, ListChecks, MessageSquareQuote, PenLine, RotateCcw, Ruler, Save, Sparkles, Wand2 } from "lucide-react";
import { cleanUpAnswerAction, saveCleanupAction } from "../../../actions";
import { SubmitButton } from "@/components/submit-button";
import { Card, CollapsibleCard, METHODOLOGY_LABELS, MetricCard } from "@/components/ui";
import { aiLastRun, claudeClient, claudeStatus } from "@/lib/app/server";
import type { AppDatabase } from "@/lib/db/client";
import { attempts, DEFAULT_METHODOLOGY, METHODOLOGIES, type Methodology } from "@/lib/db/schema";
import { CLEAN_PART_LABELS, CLEAN_PARTS, type CleanSentence, type CleanSource } from "@/lib/ai/clean-answer";
import { cleanupStats, estimateCleanupCost, getCleanup, MIN_CLEANUP_WORDS } from "@/lib/services/answer-cleanup";
import { slotFor } from "@/lib/services/library";
import { listFacts } from "@/lib/services/profile";
import { getWordLists } from "@/lib/services/settings";
import { clock, ESTIMATED_WORDS_PER_MINUTE } from "@/lib/text/delivery-facts";

const usd = (n: number) => (n < 0.01 ? "under $0.01" : `about $${n.toFixed(2)}`);

/** How each kind of sentence is marked, so you can see at a glance what is yours. */
const SOURCE_STYLE: Record<CleanSource, string> = {
  answer: "bg-surface-2 rounded-sm",
  fact: "bg-surface-2 rounded-sm border-b-2 border-accent",
  added: "bg-product-soft rounded-sm border-b-2 border-product",
  gap: "bg-danger-soft rounded-sm border-b-2 border-dashed border-danger",
};

const SOURCE_LEGEND: [CleanSource, string][] = [
  ["answer", "Your point, reworded"],
  ["fact", "From a verified fact"],
  ["added", "Added by the AI, not in your answer"],
  ["gap", "Gap: you need to supply this"],
];

function sentenceTitle(s: CleanSentence, factText: Map<string, string>): string {
  switch (s.source) {
    case "answer":
      return s.quote ? `From your answer: "${s.quote}"` : "From your answer.";
    case "fact":
      return `From your verified facts: ${s.factIds.map((id) => factText.get(id) ?? "a fact").join(" · ")}`;
    case "added":
      return `Added by the AI. You did not say this.${s.note ? ` ${s.note}` : ""} Keep it only if it is true for you.`;
    case "gap":
      return `Gap. ${s.note ?? "Supply this yourself."} The AI will not guess it.`;
  }
}

function spoken(words: number): string {
  return `≈ ${clock(Math.round((words / ESTIMATED_WORDS_PER_MINUTE) * 60))} spoken`;
}

type CleanupProps = {
  db: AppDatabase;
  attemptId: string;
  answer: string;
  reviewMethodology: Methodology;
  clean: string | undefined;
};

function methodsFor(clean: string | undefined, reviewMethodology: Methodology) {
  const method: Methodology = METHODOLOGIES.find((m) => m === clean) ?? reviewMethodology;
  const other: Methodology = METHODOLOGIES.find((m) => m !== method) ?? DEFAULT_METHODOLOGY;
  return { method, other };
}

/**
 * "Clean up this answer": the button. Like every card but Score and delivery it
 * starts folded, unless you just came from a clean-up (the link carries ?clean=). It sits under your answer, so the page has no
 * empty column beside it; the result shows full width below the scores.
 */
export async function CleanupStart({ db, attemptId, answer, reviewMethodology, clean }: CleanupProps) {
  const { method } = methodsFor(clean, reviewMethodology);
  const words = answer.trim().split(/\s+/).filter(Boolean).length;
  const claude = await claudeStatus();
  const model = (await claudeClient())?.modelFor("clean-answer") ?? claude.model;
  const estimate = model ? estimateCleanupCost(db, model) : null;
  const cleanup = getCleanup(db, attemptId, method);
  const run = cleanUpAnswerAction.bind(null, attemptId, reviewMethodology);
  const tooShort = words < MIN_CLEANUP_WORDS;

  return (
    <CollapsibleCard
      open={Boolean(clean)}
      id={cleanup ? "cleanup-start" : "cleanup"}
      title="Clean up this answer"
      icon={<Wand2 />}
      summary={cleanup ? `${METHODOLOGY_LABELS[method]} version below` : undefined}
    >
      <div className="flex flex-col gap-3">
        <p className="text-sm text-text">
          The AI rebuilds your answer from <span className="font-bold text-ink">your own key points</span> in the shape you pick. Anything it
          adds is marked, and a claim nothing backs is shown as a gap, never filled in.
        </p>
        <form action={run} className="flex flex-wrap items-center gap-3">
          <div role="radiogroup" aria-label="Method to clean up in" className="flex rounded-full border border-line-2 p-0.5">
            {METHODOLOGIES.map((m) => (
              <label
                key={m}
                title={`Rebuild the answer in the ${METHODOLOGY_LABELS[m]} shape`}
                className="cursor-pointer rounded-full px-3 py-1 text-sm font-semibold text-muted has-[:checked]:bg-navy has-[:checked]:text-on-brand has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent"
              >
                <input type="radio" className="sr-only" name="clean" value={m} defaultChecked={m === method} />
                {METHODOLOGY_LABELS[m]}
              </label>
            ))}
          </div>
          <SubmitButton
            title="Sends the question, this answer, the scorer's fixes and your verified facts to the AI (uses your AI service), then marks every sentence with where it came from"
            icon={<Sparkles />}
            disabled={!claude.ready || tooShort}
            pending="Starting…"
            lastRun={aiLastRun(`clean-answer:${attemptId}:${method}`)}
          >
            {cleanup ? "Run again" : "Clean up with AI"}
          </SubmitButton>
        </form>
        <p className="text-xs text-muted">
          Sends the question, this answer, the scorer&apos;s fixes and your verified facts.
          {estimate ? ` ${usd(estimate.usd).replace(/^a/, "A")} with ${estimate.modelLabel}${estimate.basis === "guess" ? " (a guess until you have run a few)" : ""}.` : ""} Your
          original answer and its score do not change. The result shows below your scores.
        </p>
        {!claude.ready ? (
          <p className="text-xs text-muted">
            Needs an AI service.{" "}
            <Link href="/settings" className="font-bold text-accent-text underline">
              Connect one in Settings
            </Link>
            .
          </p>
        ) : null}
        {tooShort ? <p className="text-xs text-muted">This answer is under {MIN_CLEANUP_WORDS} words, so there is nothing to clean up.</p> : null}
      </div>
    </CollapsibleCard>
  );
}

/**
 * The cleaned-up answer, full width: every sentence is marked with where it came
 * from. Nothing shows until there is one.
 */
export async function CleanupResult({ db, attemptId, answer, reviewMethodology, clean }: CleanupProps) {
  const { method, other } = methodsFor(clean, reviewMethodology);
  const cleanup = getCleanup(db, attemptId, method);
  if (!cleanup) return null;
  const lists = getWordLists(db);
  const facts = new Map(listFacts(db, { verified: true }).map((f) => [f.id, f.text]));
  const stats = cleanupStats(answer, cleanup.sentences, lists);
  const questionId = db.select({ questionId: attempts.questionId }).from(attempts).where(eq(attempts.id, attemptId)).get()?.questionId;
  const slot = questionId ? slotFor(db, questionId, method) : null;
  const save = saveCleanupAction.bind(null, attemptId, reviewMethodology, method);
  const parts: readonly string[] = CLEAN_PARTS[method];
  const groups = [...parts.map((p) => ({ part: p as string | null, sentences: cleanup.sentences.filter((s) => s.part === p) })), {
    part: null,
    sentences: cleanup.sentences.filter((s) => !s.part || !parts.includes(s.part)),
  }].filter((g) => g.sentences.length);
  const otherHref = `/grading/review/${attemptId}?${[reviewMethodology === DEFAULT_METHODOLOGY ? "" : `method=${reviewMethodology}`, `clean=${other}`].filter(Boolean).join("&")}#cleanup`;

  return (
    <CollapsibleCard open={Boolean(clean)} id="cleanup" className="mb-6" title={`Cleaned-up answer · ${METHODOLOGY_LABELS[method]}`} icon={<Sparkles />} summary={`${stats.wordsAfter} words · ${stats.added} added · ${stats.gaps} ${stats.gaps === 1 ? "gap" : "gaps"}`}>
        <div className="mb-4 grid grid-cols-[repeat(auto-fit,minmax(10rem,1fr))] gap-3">
          <MetricCard
            icon={<Ruler />}
            label="Length"
            value={`${stats.wordsBefore} → ${stats.wordsAfter} words`}
            detail={<span>{`${spoken(stats.wordsBefore)} → ${spoken(stats.wordsAfter)}`}</span>}
            title={`Words before and after, and how long each takes to say at ${ESTIMATED_WORDS_PER_MINUTE} words a minute`}
          />
          <MetricCard
            icon={<MessageSquareQuote />}
            label="Fillers"
            value={`${stats.fillersBefore} → ${stats.fillersAfter}`}
            title="Filler words counted with your Words counted lists, before and after"
          />
          <MetricCard
            icon={<PenLine />}
            label="From you"
            value={`${stats.fromAnswer} of ${stats.total} sentences`}
            detail={<span>{stats.fromFacts ? `+ ${stats.fromFacts} from verified facts` : "your words, tightened"}</span>}
            title="Sentences that reword something you said in the answer. Each was checked against your words on this computer."
          />
          <MetricCard
            icon={<Sparkles />}
            label="Added by the AI"
            value={stats.added}
            tone={stats.added ? "warn" : undefined}
            title="Sentences you did not say: links between parts, or framing. Keep one only if it is true for you."
          />
          <MetricCard
            icon={<CircleAlert />}
            label="Gaps"
            value={stats.gaps}
            tone={stats.gaps ? "danger" : undefined}
            title="Places the method needs something your answer and your verified facts do not have, such as a number. Fill them yourself."
          />
        </div>

        <ul className="mb-4 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted" aria-label="Legend">
          {SOURCE_LEGEND.map(([src, label]) => (
            <li key={src} className="flex items-center gap-1.5">
              <span className={`inline-block h-3 w-4 ${SOURCE_STYLE[src]}`} aria-hidden />
              {label}
            </li>
          ))}
        </ul>

        <div className="space-y-4">
          {groups.map((g) => (
            <section key={g.part ?? "other"}>
              <h3 className="mb-1 text-xs font-bold tracking-wide text-muted uppercase">
                {g.part ? CLEAN_PART_LABELS[g.part as keyof typeof CLEAN_PART_LABELS] : "Other"}
              </h3>
              <p className="leading-8 text-text">
                {g.sentences.map((s, i) => (
                  <span key={i}>
                    <span title={sentenceTitle(s, facts)} className={`px-0.5 py-0.5 ${SOURCE_STYLE[s.source]}`}>
                      {s.text}
                    </span>{" "}
                  </span>
                ))}
              </p>
            </section>
          ))}
        </div>

        <div className="mt-6 grid gap-4 xl:grid-cols-[3fr_2fr]">
          <Card title="Your key points, and where they went" icon={<ListChecks />} tone="plain">
            {cleanup.keyPoints.length ? (
              <ul className="space-y-1.5 text-sm">
                {cleanup.keyPoints.map((k, i) => (
                  <li key={i} className={k.used ? "text-text" : "text-muted"}>
                    <span className={`mr-1.5 font-bold ${k.used ? "text-people" : "line-through"}`}>{k.used ? "Used" : "Left out"}</span>
                    {k.point}
                    {k.detail ? <span className="text-muted"> → {k.detail}</span> : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted">The AI listed no key points.</p>
            )}
          </Card>
          <Card title="What the AI changed" icon={<ArrowLeftRight />} tone="plain">
            {cleanup.changes.length ? (
              <ul className="list-disc space-y-1 pl-5 text-sm text-text">
                {cleanup.changes.map((c, i) => (
                  <li key={i}>{c}</li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted">No notes.</p>
            )}
          </Card>
        </div>

        <form action={save} className="mt-6 flex flex-wrap items-center gap-3 border-t border-line pt-4">
          <SubmitButton
            title={`Save this version as your ${METHODOLOGY_LABELS[method]} best answer for the question. It stays a draft while any sentence has no verified fact.`}
            icon={<Save />}
            pending="Saving…"
          >
            Save as my best answer
          </SubmitButton>
          {slot?.status === "verified" ? (
            <label className="flex items-center gap-2 text-sm text-text" title="Your verified best answer goes back to Draft when you replace it">
              <input type="checkbox" name="replace" className="size-4" />
              Replace my verified best answer
            </label>
          ) : null}
          {slot ? (
            <Link href={`/library/${slot.id}`} title="Open the best answer you already have for this question" className="text-sm font-semibold text-accent-text underline">
              <BookOpen className="mr-1 inline size-4" />
              Your current best answer
            </Link>
          ) : null}
          <Link
            href={otherHref}
            title={`Show the ${METHODOLOGY_LABELS[other]} version, or run one`}
            className="text-sm font-semibold text-accent-text underline"
          >
            <RotateCcw className="mr-1 inline size-4" />
            Try {METHODOLOGY_LABELS[other]}
          </Link>
          <span className="basis-full text-xs text-muted">
            Saving keeps the marks: your words and the AI&apos;s additions show as gaps until a verified fact backs them, so the answer stays Draft.
          </span>
        </form>
        <p className="mt-2 text-xs text-muted">Cleaned up {cleanup.createdAt.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}{cleanup.model ? ` with ${cleanup.model}` : ""}.</p>
    </CollapsibleCard>
  );
}
