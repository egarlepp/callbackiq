import { WatermarkMark } from "@/components/brand-mark";
import { RegionCheckboxes } from "@/components/region-checkboxes";
import { regionLabels } from "@/lib/questions/regions";
import {
  BadgeCheck,
  Briefcase,
  CheckCheck,
  ContactRound,
  FileUp,
  FolderGit2,
  FolderOpen,
  Globe,
  Link2,
  ListChecks,
  MapPin,
  Plus,
  ShieldCheck,
  Sparkles,
  Star,
  Target,
  Trophy,
} from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { extractFactsAction, verifyAllAction } from "../actions";
import { saveUserProfileAction } from "./actions";
import { AddFactForm } from "./add-fact-form";
import { FactGroups } from "./fact-groups";
import { LinkedInImport } from "./linkedin-import";
import { WebLinksImport } from "./web-links-import";
import { PhotoForm } from "./photo-form";
import { ProfileEditToggle } from "./profile-edit-toggle";
import { SimilarFacts } from "./similar-facts";
import { ProfileUploadForm } from "./upload-form";
import { CvRow, DeleteImport, IMPORT_STATUS } from "./import-manage";
import { Avatar } from "@/components/app-header";
import { FoldCard } from "@/components/fold-card";
import { SubmitButton } from "@/components/submit-button";
import { Banner, ButtonLink, Card, Chip, Field, inputClass, MetricCard, SectionLabel } from "@/components/ui";
import { aiLastRun, claudeStatus, friendlyError, requireUnlocked } from "@/lib/app/server";
import { localIsoDate } from "@/lib/jobs/calendar";
import { listSimilarPairs } from "@/lib/services/fact-import";
import { listFacts } from "@/lib/services/profile";
import {
  careerTimeline,
  getUserProfile,
  listProofPoints,
  PROFILE_REGIONS,
  profileImports,
  profileStats,
  type ProfileImport,
  type ProofPointView,
} from "@/lib/services/user-profile";


const count = (v: string | undefined) => (v !== undefined && /^\d+$/.test(v) ? Number(v) : null);
const facts = (n: number) => `${n} ${n === 1 ? "fact" : "facts"}`;

type ProfileSearch = {
  error?: string;
  verified?: string;
  held?: string;
  deleted?: string;
  li_added?: string;
  li_skipped?: string;
  li_similar?: string;
  li_claude?: string;
  cv_added?: string;
  cv_same?: string;
  cv_similar?: string;
  web?: string;
  resolved?: string;
  checked?: string;
  by?: string;
  reworded?: string;
  saved?: string;
  photo?: string;
  import_deleted?: string;
  cv_replaced?: string;
  cv_renamed?: string;
  cv_uploaded?: string;
  facts_deleted?: string;
  facts_kept?: string;
  moved?: string;
};

/** Proof point tiles shown before "Show all". */
const PROOF_PREVIEW = 8;

const IMPORT_KIND: Record<ProfileImport["kind"], string> = { cv: "CV", linkedin: "LinkedIn", playbook: "Interview playbook", web: "GitHub or portfolio" };

const shortDate = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

const RESOLVED: Record<string, string> = {
  keep_existing: "Kept your fact and dropped the new one.",
  use_new: "Your fact now has the new wording.",
  keep_both: "Kept both facts.",
};

export default async function ProfilePage({ searchParams }: { searchParams: Promise<ProfileSearch> }) {
  const sp = await searchParams;
  const { error, li_claude } = sp;
  const verifiedCount = count(sp.verified);
  const heldCount = count(sp.held) ?? 0;
  const deletedCount = count(sp.deleted);
  const liAdded = count(sp.li_added);
  const liSkipped = count(sp.li_skipped) ?? 0;
  const liSimilar = count(sp.li_similar) ?? 0;
  const cvAdded = count(sp.cv_added);
  const cvSame = count(sp.cv_same) ?? 0;
  const cvSimilar = count(sp.cv_similar) ?? 0;
  const checked = count(sp.checked);
  const ctx = await requireUnlocked();
  const { db } = ctx.database;
  const allFacts = listFacts(db);
  const unverified = allFacts.filter((f) => !f.verified);
  const pairs = listSimilarPairs(db);
  const looksLike = new Map(pairs.map((p) => [p.fact.id, p.similarTo.text]));
  const hasKey = (await claudeStatus()).ready;
  const me = getUserProfile(db);
  const stats = profileStats(db, localIsoDate(new Date()));
  const proof = listProofPoints(db);
  const career = careerTimeline(db);
  const imports = profileImports(db);
  const cvs = imports.filter((d) => d.kind === "cv");
  const factsDeleted = count(sp.facts_deleted) ?? 0;
  const factsKept = count(sp.facts_kept) ?? 0;
  const moved = count(sp.moved) ?? 0;
  const factsNote = [factsDeleted ? `deleted ${facts(factsDeleted)}` : null, factsKept ? `kept ${facts(factsKept)}` : null].filter(Boolean).join(" and ");
  const otherRegions = me.regions.filter((r) => !PROFILE_REGIONS.includes(r));

  return (
    <>
      {error ? <Banner tone="error">{friendlyError(error)}</Banner> : null}
      {sp.saved ? <Banner tone="ok">Your profile is saved.</Banner> : null}
      {sp.photo === "1" ? <Banner tone="ok">Your photo is saved, encrypted in your vault.</Banner> : null}
      {sp.photo === "0" ? <Banner tone="ok">Your photo is removed.</Banner> : null}
      {sp.import_deleted ? <Banner tone="ok">Import deleted{factsNote ? `; ${factsNote}` : ""}.</Banner> : null}
      {sp.cv_replaced ? (
        <Banner tone="ok">
          CV replaced{factsNote ? `; ${factsNote} from the old one` : ""}.{moved ? ` ${moved === 1 ? "1 job now uses" : `${moved} jobs now use`} the new version.` : ""}
          {cvAdded === null ? " Extract facts from it when you are ready." : ""}
        </Banner>
      ) : null}
      {sp.cv_renamed ? <Banner tone="ok">CV renamed.</Banner> : null}
      {sp.cv_uploaded ? <Banner tone="ok">CV uploaded and encrypted. Extract facts from it below, then pick it on the jobs you sent it for.</Banner> : null}
      {!hasKey ? (
        <Banner tone="warn">
          Fact extraction needs an AI service. <Link href="/settings" className="font-bold underline">Connect one in Settings</Link>.
        </Banner>
      ) : null}

      {/* Compact: the photo column is no taller than name, headline, details and buttons; only an About me grows it. */}
      <section className="relative isolate mb-6 flex flex-wrap items-start gap-6 overflow-hidden rounded-2xl border border-line bg-surface px-6 py-5">
        {/* Same faint brand mark as the Home banner, here in the top right corner of your card. */}
        <WatermarkMark className="-top-20 -right-20 -z-10 size-[300px] text-ink opacity-[0.05]" />
        <div className="flex flex-col items-center gap-3 pt-1">
          <Avatar name={me.name} photoVersion={me.photoVersion} className="size-28 text-3xl ring-4 ring-accent ring-offset-4 ring-offset-surface" />
          <PhotoForm hasPhoto={me.hasPhoto} />
        </div>
        <div className="min-w-0 flex-[999_1_28rem] space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <SectionLabel className="mb-0">Profile</SectionLabel>
            <p className="flex items-center gap-1.5 rounded-full bg-surface/85 px-2 py-0.5 text-xs text-muted">
              <ShieldCheck className="size-3.5 shrink-0 text-people" aria-hidden />
              Encrypted in your vault. Never sent to the AI.
            </p>
          </div>
          <h1 className="text-4xl font-extrabold tracking-tight text-ink">
            {me.name ?? "Add your name"}
            <span className="text-accent">.</span>
          </h1>
          {me.headline ? <p className="text-lg font-semibold text-text">{me.headline}</p> : null}
          <div className="flex flex-wrap gap-x-5 gap-y-1.5 text-sm text-text">
            {me.location ? (
              <span className="flex items-center gap-1.5">
                <MapPin className="size-4 text-accent-text" aria-hidden />
                {me.location}
              </span>
            ) : null}
            {me.regions.length ? (
              <span className="flex items-center gap-1.5">
                <Globe className="size-4 text-accent-text" aria-hidden />
                Regions: {regionLabels(me.regions).join(", ")}
              </span>
            ) : null}
            {me.targetRole ? (
              <span className="flex items-center gap-1.5">
                <Target className="size-4 text-accent-text" aria-hidden />
                Looking for: {me.targetRole}
              </span>
            ) : null}
            {me.githubUrl ? (
              <a href={me.githubUrl} target="_blank" rel="noopener noreferrer" title="Open your GitHub profile in a new tab" className="flex items-center gap-1.5 hover:underline">
                <FolderGit2 className="size-4 text-accent-text" aria-hidden />
                GitHub: {me.githubUrl.replace("https://github.com/", "")}
              </a>
            ) : null}
            {me.portfolioUrl ? (
              <a href={me.portfolioUrl} target="_blank" rel="noopener noreferrer" title="Open your portfolio in a new tab" className="flex items-center gap-1.5 hover:underline">
                <Link2 className="size-4 text-accent-text" aria-hidden />
                Portfolio: {new URL(me.portfolioUrl).hostname.replace(/^www\./, "")}
              </a>
            ) : null}
          </div>
          {me.about ? <p className="max-w-3xl text-[15px] leading-relaxed whitespace-pre-line text-text">{me.about}</p> : null}
          {!me.name && !me.headline ? (
            <p className="max-w-3xl text-sm text-muted">
              Everything in this app works from you: the facts you verify here are the only ones suggested answers may cite. Start
              with your name and headline, then upload your CV or import from LinkedIn.
            </p>
          ) : null}
          <ProfileEditToggle
            startOpen={!me.name}
            form={
              <form action={saveUserProfileAction} className="grid gap-4 md:grid-cols-2">
                <Field label="Name">
                  <input name="name" defaultValue={me.name ?? ""} maxLength={120} className={inputClass} autoComplete="name" />
                </Field>
                <Field label="Headline" hint="one line under your name">
                  <input name="headline" defaultValue={me.headline ?? ""} maxLength={200} className={inputClass} placeholder="Director of Solutions Engineering" />
                </Field>
                <Field label="Location">
                  <input name="location" defaultValue={me.location ?? ""} maxLength={120} className={inputClass} placeholder="City, remote or hybrid" />
                </Field>
                <Field label="Looking for" hint="the roles you are going for">
                  <input name="targetRole" defaultValue={me.targetRole ?? ""} maxLength={200} className={inputClass} />
                </Field>
                <fieldset className="text-sm md:col-span-2">
                  <legend className="font-bold text-ink">Regions you will work in</legend>
                  <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-2">
                    <RegionCheckboxes name="regions" choices={PROFILE_REGIONS} defaultValue={me.regions.filter((r) => PROFILE_REGIONS.includes(r))} />
                    <input
                      name="regions_other"
                      defaultValue={otherRegions.join(", ")}
                      aria-label="Other regions, comma separated"
                      placeholder="Other regions, comma separated"
                      className={`${inputClass} max-w-xs`}
                    />
                  </div>
                </fieldset>
                <Field label="GitHub" hint="your public profile">
                  <input name="githubUrl" inputMode="url" defaultValue={me.githubUrl ?? ""} maxLength={300} className={inputClass} placeholder="https://github.com/your-name" />
                </Field>
                <Field label="Portfolio" hint="a public site or page">
                  <input name="portfolioUrl" inputMode="url" defaultValue={me.portfolioUrl ?? ""} maxLength={300} className={inputClass} placeholder="https://your-site.com" />
                </Field>
                <div className="md:col-span-2">
                  <Field label="About me" hint="a few lines in your own words">
                    <textarea name="about" defaultValue={me.about ?? ""} maxLength={1500} rows={3} className={inputClass} />
                  </Field>
                </div>
                <div className="flex items-center gap-3 md:col-span-2">
                  <SubmitButton title="Save your profile card" icon={<CheckCheck />} pending="Saving…">
                    Save profile
                  </SubmitButton>
                  <span className="text-xs text-muted">Kept in your encrypted vault. None of this card is sent to the AI.</span>
                </div>
              </form>
            }
          >
            <ButtonLink title="Jump to Your CVs to upload one" href="#cv" variant="secondary" icon={<FileUp aria-hidden />}>
              Upload CV
            </ButtonLink>
            <ButtonLink title="Jump to the LinkedIn import" href="#linkedin" variant="secondary" icon={<ContactRound aria-hidden />}>
              Import from LinkedIn
            </ButtonLink>
            <ButtonLink title="Jump to the form for adding a fact by hand" href="#add-fact" variant="secondary" icon={<Plus aria-hidden />}>
              Add a fact
            </ButtonLink>
          </ProfileEditToggle>
        </div>
      </section>

      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        <MetricCard label="Verified facts" icon={<BadgeCheck />} value={stats.verifiedFacts} detail="Answers may cite these" />
        <MetricCard label="To verify" icon={<ListChecks />} value={stats.factsToVerify} detail={stats.factsToVerify ? <a href="#facts" className="underline">Check them below</a> : "All checked"} />
        <MetricCard label="Proof points" icon={<Trophy />} value={stats.proofPoints} detail="From your playbook" />
        <MetricCard label="Best answers" icon={<Star />} value={stats.bestAnswers} detail="Verified in My best answers" />
        <MetricCard label="Jobs applied" icon={<Briefcase />} value={stats.jobsApplied} detail={<Link href="/jobs" className="underline">See every job</Link>} />
        <MetricCard
          label="Avg round reached"
          icon={<Target />}
          value={stats.avgRound === null ? "–" : stats.avgRound.toFixed(1)}
          detail={stats.jobsApplied ? `Rounds per job, across ${stats.jobsApplied} ${stats.jobsApplied === 1 ? "job" : "jobs"}` : "Add a job to see this"}
        />
      </div>


      {proof.length ? <ProofPoints proof={proof} /> : null}

      <div className="flex flex-wrap items-start gap-6">
        <div className="min-w-0 flex-[999_1_40rem] space-y-6">
          {sp.resolved && RESOLVED[sp.resolved] ? <Banner tone="ok">{RESOLVED[sp.resolved]}</Banner> : null}
          {checked !== null ? (
            <Banner tone="ok">
              {checked
                ? `${sp.by === "claude" ? "The AI found" : "Found"} ${facts(checked)} like an older one. Decide on each below.`
                : sp.by === "claude"
                  ? "The AI found no other repeats."
                  : "No new similar facts found."}
            </Banner>
          ) : null}
          <SimilarFacts pairs={pairs} hasFacts={allFacts.length > 0} hasKey={hasKey} factCount={allFacts.length} />

          <section id="facts">
            <h2 className="mb-1 flex items-center gap-2 text-xl font-bold">
              <BadgeCheck className="size-5 text-accent-text" aria-hidden />
              {allFacts.length} facts · {unverified.length} to verify
            </h2>
            <p className="mb-4 text-sm">
              Grouped by type, unverified first. Edit a fact and save it on its own, or tick the ones you have read and verify
              them together.
            </p>
            {liAdded !== null ? (
              <Banner tone="ok">
                Imported {facts(liAdded)} from LinkedIn, unverified
                {liSkipped ? `; skipped ${facts(liSkipped)} already in your profile word for word` : ""}. Read them below, then verify or delete them.
                {liSimilar ? ` ${facts(liSimilar)} look like ones you have: decide on them under Similar facts.` : ""}
                {li_claude === "failed" ? " The AI could not be reached, so job descriptions were split line by line." : ""}
                {li_claude === "nokey" ? " No AI service is connected, so job descriptions were split line by line." : ""}
              </Banner>
            ) : null}
            {cvAdded !== null ? (
              <Banner tone="ok">
                Extracted {facts(cvAdded)} from your {sp.web === "github" ? "GitHub profile" : sp.web === "portfolio" ? "portfolio" : "CV"}, unverified
                {cvSame ? `; skipped ${facts(cvSame)} already in your profile word for word` : ""}.
                {cvSimilar ? ` ${facts(cvSimilar)} look like ones you have: decide on them under Similar facts.` : ""}
              </Banner>
            ) : null}
            {sp.reworded ? <Banner tone="ok">Your fact now has the wording you typed.</Banner> : null}
            {deletedCount !== null ? <Banner tone="ok">Deleted {facts(deletedCount)}.</Banner> : null}
            {verifiedCount !== null ? (
              <Banner tone="ok">
                Verified {verifiedCount} {verifiedCount === 1 ? "fact" : "facts"}.
                {heldCount ? ` ${facts(heldCount)} left unverified: ${heldCount === 1 ? "it looks" : "they look"} like ones you have, so decide on ${heldCount === 1 ? "it" : "them"} under Similar facts first.` : ""}
              </Banner>
            ) : null}
            <FactGroups
              facts={allFacts.map((f) => ({
                id: f.id,
                type: f.type,
                text: f.text,
                sourceQuote: f.sourceQuote,
                sourceTitle: f.sourceTitle,
                verified: f.verified,
                similarTo: looksLike.get(f.id) ?? null,
              }))}
            />
            <div id="add-fact">
              <AddFactForm />
            </div>
          </section>
        </div>

        <aside className="min-w-0 flex-[1_1_22rem] space-y-6">
          <Card title="Career" icon={<Briefcase />}>
            {career.length ? (
              <LatestFirst
                items={career.map((c) => (
                  <div key={c.id} className="flex gap-3">
                    <span className={`mt-1.5 size-2.5 shrink-0 rounded-full ${c.verified ? "bg-accent" : "bg-line-2"}`} aria-hidden />
                    <span className="text-sm leading-snug text-ink">
                      {c.text}
                      {c.verified ? null : <span className="ml-1.5 text-xs text-muted">(not verified)</span>}
                    </span>
                  </div>
                ))}
                more={(n) => `Show ${n} earlier ${n === 1 ? "role" : "roles"}`}
                less={(n) => `Hide ${n} earlier ${n === 1 ? "role" : "roles"}`}
              />
            ) : (
              <p className="text-sm text-muted">Your roles show here once your CV or LinkedIn import adds them.</p>
            )}
          </Card>

          <Card title="Imports" icon={<FolderOpen />} id="imports" className="scroll-mt-4">
            {imports.length ? (
              <LatestFirst items={imports.map((d) => <ImportRow key={d.id} doc={d} hasKey={hasKey} />)} more={(n) => `Show ${n} earlier`} less={(n) => `Hide ${n} earlier`} />
            ) : (
              <p className="text-sm text-muted">Nothing imported yet. Upload your CV or import from LinkedIn below.</p>
            )}
          </Card>

          <FoldCard storageKey="profile-cvs" id="cv" title={cvs.length > 1 ? `Your CVs (${cvs.length})` : "Your CV"} icon={<FileUp />}>
            {cvs.length ? (
              <ul className="mb-5 divide-y divide-line">
                {cvs.map((d) => (
                  <CvRow key={d.id} doc={d} hasKey={hasKey} />
                ))}
              </ul>
            ) : null}
            {cvs.length ? (
              <details className="border-t border-line pt-4">
                <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 text-sm font-bold text-accent-text hover:underline [&::-webkit-details-marker]:hidden">
                  <Plus className="size-4" aria-hidden />
                  Add another CV, such as one for a different kind of job
                </summary>
                <div className="mt-3">
                  <ProfileUploadForm hasCvs />
                </div>
              </details>
            ) : (
              <ProfileUploadForm hasCvs={false} />
            )}
            <p className="mt-3 text-xs text-muted">Files are read and encrypted on this computer. Extract facts sends the CV&apos;s text to the AI. Checking a CV against a job sends that CV&apos;s text too, and only when you press the button on that job&apos;s Check your CV page.</p>
          </FoldCard>
          <FoldCard storageKey="profile-linkedin" id="linkedin" title="Import from LinkedIn" icon={<ContactRound />} defaultOpen={false}>
            <LinkedInImport hasKey={hasKey} />
          </FoldCard>
          <FoldCard storageKey="profile-web" id="web-links" title="Import from GitHub and portfolio" icon={<FolderGit2 />} defaultOpen={false}>
            <WebLinksImport githubUrl={me.githubUrl} portfolioUrl={me.portfolioUrl} hasKey={hasKey} />
          </FoldCard>

          <section className="rounded-xl bg-navy p-5 text-white">
            <h2 className="flex items-center gap-2 text-lg font-bold text-white">
              <Sparkles className="size-5 text-teal" aria-hidden />
              Where your profile is used
            </h2>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-on-brand">
              <li>Suggested answers and My best answers cite verified facts only</li>
              <li>Cheat sheets and the job brief draw on your verified facts</li>
              <li>Scoring checks your claims against verified facts</li>
            </ul>
            <p className="mt-3 text-xs text-on-brand-muted">Never sent to the AI: your photo, name, headline, location, regions and About me.</p>
          </section>
        </aside>
      </div>
    </>
  );
}

/** The first item, with the rest behind a "Show more" that needs no client code. */
function LatestFirst({ items, more, less }: { items: ReactNode[]; more: (n: number) => string; less: (n: number) => string }) {
  const [first, ...rest] = items;
  return (
    <div className="space-y-3">
      {first}
      {rest.length ? (
        <details className="group">
          <summary className="cursor-pointer list-none text-sm font-bold text-accent-text hover:underline [&::-webkit-details-marker]:hidden">
            <span className="group-open:hidden">{more(rest.length)}</span>
            <span className="hidden group-open:inline">{less(rest.length)}</span>
          </summary>
          <div className="mt-3 space-y-3">{rest}</div>
        </details>
      ) : null}
    </div>
  );
}

function ImportRow({ doc, hasKey }: { doc: ProfileImport; hasKey: boolean }) {
  const status = doc.kind === "playbook" ? null : IMPORT_STATUS[doc.status];
  return (
    <div className="space-y-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-bold text-ink">{IMPORT_KIND[doc.kind]}</span>
        {status ? <Chip tone={status.tone}>{status.label}</Chip> : null}
      </div>
      <p className="text-xs text-muted">
        {doc.title} · {shortDate(doc.createdAt)} · {facts(doc.facts)}
      </p>
      {doc.kind !== "playbook" && (doc.status === "pending" || doc.status === "failed") ? (
        <form action={extractFactsAction.bind(null, doc.id)}>
          <SubmitButton
            lastRun={aiLastRun(`extract-facts:${doc.id}`)}
            title="The AI pulls facts out of this document for you to verify (uses your AI service)"
            variant="secondary"
            disabled={!hasKey}
            icon={<Sparkles />}
            pending="Extracting facts…"
          >
            Extract facts
          </SubmitButton>
        </form>
      ) : null}
      {doc.kind !== "playbook" && doc.status === "parsed" ? (
        <form action={verifyAllAction.bind(null, doc.id)}>
          <SubmitButton title="Mark every remaining fact from this import verified" variant="secondary" icon={<CheckCheck />} pending="Verifying…">
            I&apos;ve checked them all: verify the rest
          </SubmitButton>
        </form>
      ) : null}
      <DeleteImport doc={doc} />
    </div>
  );
}

function ProofTile({ p }: { p: ProofPointView }) {
  return (
    <div className="rounded-lg bg-people-soft px-3.5 py-3">
      <p className="text-xs font-extrabold tracking-wide text-people uppercase">
        {p.label}
        {p.isNew ? <span className="font-bold normal-case"> · new</span> : null}
      </p>
      <p className="mt-1 text-sm leading-snug text-ink">{p.text}</p>
      {p.verified ? null : <p className="mt-1 text-[11px] text-muted">Not verified yet</p>}
    </div>
  );
}

/** Proof points as tiles, the first few showing and the rest behind "Show all". */
function ProofPoints({ proof }: { proof: ProofPointView[] }) {
  const first = proof.slice(0, PROOF_PREVIEW);
  const rest = proof.slice(PROOF_PREVIEW);
  const grid = "grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4";
  return (
    <Card title="Proof points to drop in" icon={<Trophy />} className="mb-6">
      <p className="mb-4 text-sm text-muted">
        Use one in every &quot;what did you do&quot; answer. Each is also a fact below; verify it there before answers cite it.
      </p>
      <div className={grid}>
        {first.map((p) => (
          <ProofTile key={p.id} p={p} />
        ))}
      </div>
      {rest.length ? (
        <details className="group mt-3">
          <summary className="cursor-pointer list-none text-sm font-bold text-accent-text hover:underline [&::-webkit-details-marker]:hidden">
            <span className="group-open:hidden">Show all {proof.length} proof points</span>
            <span className="hidden group-open:inline">Show fewer</span>
          </summary>
          <div className={`${grid} mt-3`}>
            {rest.map((p) => (
              <ProofTile key={p.id} p={p} />
            ))}
          </div>
        </details>
      ) : null}
    </Card>
  );
}
