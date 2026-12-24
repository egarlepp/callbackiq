"use client";

import { Bot, Check, Handshake, LockKeyhole, UserRound, X } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { SubmitButton } from "@/components/submit-button";
import { Card, Chip } from "@/components/ui";
import type { NegotiationAi } from "@/lib/app/negotiation-ai";
import { CALL_KINDS, CALLS, MANNER_LABELS, MANNERS, type CallKind, type Manner } from "@/lib/jobs/negotiation";
import { possessive } from "@/lib/links";
import { startPracticeAction } from "./actions";

const focus = "has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent";

function Choices({ kind, manner }: { kind: CallKind; manner: Manner }) {
  return (
    <>
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="manner" value={manner} />
    </>
  );
}

function Share({ name, label, detail, on = false, needed = false }: { name?: string; label: string; detail: string; on?: boolean; needed?: boolean }) {
  return (
    <li className="border-t border-line first:border-t-0">
      <label className="flex items-start gap-3 py-3">
        <input type="checkbox" name={name} defaultChecked={on || needed} disabled={needed} className="mt-0.5 size-4 shrink-0" />
        <span className="flex-1">
          <span className="block font-bold text-ink">{label}</span>
          <span className="text-muted">{detail}</span>
        </span>
        {needed ? <Chip>Needed</Chip> : null}
      </label>
    </li>
  );
}

function Way({ title, icon, chip, first = false, children }: { title: string; icon: ReactNode; chip: ReactNode; first?: boolean; children: ReactNode }) {
  return (
    <section className={`card overflow-hidden rounded-xl bg-surface ${first ? "border-2 border-accent" : "border border-line"}`}>
      <div className="card-bar flex flex-wrap items-center gap-3 border-b border-line px-5 py-4">
        <span className="text-accent-text [&_svg]:size-5" aria-hidden>
          {icon}
        </span>
        <h2 className="flex-1 text-lg font-bold text-ink">{title}</h2>
        {chip}
      </div>
      <div className="p-5 text-sm">{children}</div>
    </section>
  );
}

/** Pick the call, then who plays the recruiter. The consent box always starts empty. */
export function PracticeSetup({
  roleId,
  company,
  start,
  terms,
  asks,
  ai,
}: {
  roleId: string;
  company: string;
  start: { kind: CallKind; manner: Manner };
  /** What each tick would send, in words. */
  terms: string;
  asks: string;
  ai: NegotiationAi;
}) {
  const [kind, setKind] = useState(start.kind);
  const [manner, setManner] = useState(start.manner);
  const [agreed, setAgreed] = useState(false);
  const action = startPracticeAction.bind(null, roleId);
  return (
    <div className="space-y-6">
      <Card title="Which call" icon={<Handshake />}>
        <fieldset>
          <legend className="sr-only">Which call</legend>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {CALL_KINDS.map((k) => (
              <label key={k} className={`cursor-pointer rounded-lg border-2 p-4 text-sm hover:bg-surface-2 ${focus} ${k === kind ? "border-accent bg-surface-2" : "border-line-2"}`}>
                <input type="radio" name="call" value={k} checked={k === kind} onChange={() => setKind(k)} className="sr-only" />
                <span className="block font-bold text-ink">{CALLS[k].label}</span>
                <span className="text-muted">{CALLS[k].hint}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset className="mt-5 flex flex-wrap items-center gap-3 text-sm">
          <legend className="float-left mr-1 font-bold text-ink">The recruiter is</legend>
          {MANNERS.map((m) => (
            <label key={m} className={`cursor-pointer rounded-full border px-3.5 py-1.5 font-bold ${focus} ${m === manner ? "border-accent bg-accent text-on-accent" : "border-line-2 text-muted hover:text-ink"}`}>
              <input type="radio" name="manner-choice" value={m} checked={m === manner} onChange={() => setManner(m)} className="sr-only" />
              {MANNER_LABELS[m]}
            </label>
          ))}
        </fieldset>
      </Card>

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Way title="On your own" icon={<UserRound />} chip={<Chip tone="people">Nothing leaves this computer</Chip>} first>
          <form action={action} className="space-y-4">
            <Choices kind={kind} manner={manner} />
            <ul className="space-y-2.5">
              {[
                "The app reads out ready-made recruiter lines for the call you picked.",
                "You answer out loud, with your asks and reasons beside you.",
                "It writes down what you said on this computer, times you, and checks whether you went below your lowest number.",
                "You go through a short checklist of what a good call does.",
              ].map((line) => (
                <li key={line} className="flex gap-2.5">
                  <Check className="mt-0.5 size-4 shrink-0 text-people" aria-hidden />
                  {line}
                </li>
              ))}
            </ul>
            <p className="text-muted">This recruiter can&apos;t react to what you say, so it is best for getting your opening line right.</p>
            <SubmitButton title="Start the call with ready-made recruiter lines, without the AI" icon={<UserRound />} pending="Starting…">
              Start on your own
            </SubmitButton>
          </form>
        </Way>

        <Way title="With the AI as recruiter" icon={<Bot />} chip={ai.local ? <Chip tone="people">Stays on this computer</Chip> : <Chip tone="product">Sends pay details</Chip>}>
          {ai.ready ? (
            <form action={action}>
              <Choices kind={kind} manner={manner} />
              <input type="hidden" name="with" value="ai" />
              <input type="hidden" name="sentTo" value={ai.name} />
              <p className="mb-2">
                It pushes back on what you actually say, then writes a debrief. For that it gets the job title, the company and what you tick here, for <strong className="text-ink">this practice only</strong>:
              </p>
              <ul>
                <Share label="What you say on the call" detail="Your words, including any number you say out loud." needed />
                <Share name="terms" label={`${possessive(company)} offer`} detail={terms || "No terms written down yet."} on />
                <Share name="asks" label="Your asks and reasons" detail={asks || "Nothing to ask for written down yet."} on />
                <Share name="rival" label="That you have another offer" detail="Only that one exists. No company name, no figures." />
                <li className="flex items-start gap-3 border-t border-line py-3">
                  <X className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden />
                  <span className="flex-1">
                    <span className="block font-bold text-ink">Your lowest and target numbers, other offers&apos; figures, your pay today</span>
                    <span className="text-muted">The app checks your lowest number itself, on this computer.</span>
                  </span>
                  <Chip tone="danger">Never sent</Chip>
                </li>
              </ul>
              <label className="mt-2 flex items-start gap-3 rounded-lg bg-product-soft p-3.5 text-ink">
                <input type="checkbox" name="consent" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-0.5 size-4 shrink-0" />
                <span>
                  <strong>
                    Yes, {ai.local ? "give" : "send"} the ticked pay details to {ai.name} for this practice.
                  </strong>{" "}
                  You&apos;ll be asked again next time.
                </span>
              </label>
              <div className="mt-4">
                <SubmitButton title={agreed ? `Start the call. What you ticked goes to ${ai.name}.` : "Tick the box above first"} icon={<Bot />} disabled={!agreed} pending="Starting…">
                  Start with the AI
                </SubmitButton>
              </div>
              <p className="mt-3 flex gap-2 text-xs text-muted">
                <LockKeyhole className="size-3.5 shrink-0" aria-hidden />
                {ai.local ? `${ai.name} runs on this computer, so nothing leaves it.` : "With a model on your own computer, picked in Settings, nothing leaves it here either."}
              </p>
            </form>
          ) : (
            <p>
              No AI service is connected for this. Add one in{" "}
              <Link href="/settings" className="font-semibold text-accent-text underline">
                Settings
              </Link>
              , or practice on your own.
            </p>
          )}
        </Way>
      </div>
    </div>
  );
}
