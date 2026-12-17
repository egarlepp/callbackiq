import { Check, ChevronRight, Save, Sparkles, Trash2, Undo2, Users } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { SubmitButton } from "@/components/submit-button";
import { aiLastRun } from "@/lib/app/server";
import { Banner, Chip, inputClass, tableClass, tableWrapClass, tdClass, thClass } from "@/components/ui";
import { CUSTOM_ASK_MAX, CUSTOM_TITLE_MAX } from "@/lib/cheatsheet/extras";
import {
  baseLines,
  INDUSTRIES,
  LINE_DEFS,
  LINE_MAX,
  levelByKey,
  NAME_MAX,
  profileLabel,
  ROLES,
  SPEC_FIELDS,
  SPEC_MAX,
  storySplit,
  updatePreview,
  type LineSource,
  type SheetProfile,
} from "@/lib/cheatsheet/role-profile";
import type { SavedProfile } from "@/lib/services/role-profiles";
import {
  chooseIndustryAction,
  chooseRoleAction,
  followRoleAction,
  levelAction,
  removeProfileAction,
  reviewAction,
  sectionsAction,
  specAction,
  undoStructureAction,
  updateStructureAction,
} from "./actions";
import { LevelPicker } from "./level-picker";

const SOURCE_LABELS: Record<LineSource, string> = { role: "role", industry: "industry", level: "level", claude: "Claude", you: "you" };

/** One step of the builder: a numbered row that is closed until opened, showing its answer on one line. */
function Step({ n, title, optional, value, done, open, children }: { n: number; title: string; optional?: boolean; value: string; done: boolean; open: boolean; children: ReactNode }) {
  return (
    <details id={`step-${n}`} open={open} className="group scroll-mt-28 rounded-xl border border-line bg-surface">
      <summary title={`Open or close step ${n}: ${title}`} className="flex cursor-pointer list-none items-center gap-3 px-5 py-4 [&::-webkit-details-marker]:hidden">
        <span className={`flex size-7 shrink-0 items-center justify-center rounded-full border-2 text-sm font-bold ${done ? "border-people bg-people text-white" : "border-line-2 text-muted"}`}>
          {done ? <Check className="size-4" aria-hidden /> : n}
        </span>
        <span className="w-52 shrink-0 font-bold text-ink">
          {title}
          {optional ? <span className="ml-2 text-xs font-normal text-muted">optional</span> : null}
        </span>
        <span className={`min-w-0 flex-1 truncate text-sm ${done ? "text-ink" : "text-muted"}`}>{value}</span>
        <span className="text-sm font-bold text-accent-text group-open:hidden">{done ? "Change" : "Open"}</span>
        <ChevronRight className="size-4 shrink-0 text-muted transition-transform group-open:rotate-90" aria-hidden />
      </summary>
      <div className="space-y-4 border-t border-line px-5 py-5 sm:pl-[60px]">{children}</div>
    </details>
  );
}

/** The two updates, always shown together: one keeps the user's edits and ticks, one replaces everything. */
function UpdateButtons({ roleId, hasKey }: { roleId: string; hasKey: boolean }) {
  const how = hasKey ? "Claude proposes the structure from your role, industry, level and specification" : "Claude is not set up, so the app's own list for this role is used";
  return (
    <>
      <SubmitButton
        icon={<Sparkles />}
        pending="Starting…"
        formAction={updateStructureAction.bind(null, roleId, "keep")}
        lastRun={aiLastRun(`role-structure:${roleId}`)}
        title={`${how}. Lines you edited and every tick stay as you left them.`}
      >
        Update, keep my edits and ticks
      </SubmitButton>
      <SubmitButton
        icon={<Sparkles />}
        variant="secondary"
        pending="Starting…"
        formAction={updateStructureAction.bind(null, roleId, "overwrite")}
        lastRun={aiLastRun(`role-structure:${roleId}`)}
        title={`${how}. Every line and tick is replaced, including your edits. Undo puts them back.`}
      >
        Update, overwrite everything
      </SubmitButton>
    </>
  );
}

/** Shown in the step whose answer changed: what an update would do, and the two updates. */
function StaleNotice({ roleId, profile, hasKey }: { roleId: string; profile: SheetProfile; hasKey: boolean }) {
  if (!profile.stale) return null;
  const now = profile.stale.field === "role" ? profile.role.name : (profile.industry?.name ?? "no industry");
  const preview = updatePreview(profile.lines, baseLines(profile));
  return (
    <div className="rounded-lg border border-product/40 bg-product-soft p-4 text-sm text-ink">
      <p className="font-bold">
        You changed the {profile.stale.field} from {profile.stale.from} to {now}. The specification and sections still describe the old one.
      </p>
      {preview.length ? (
        <>
          <p className="mt-2 text-muted">What the app&apos;s own list would change{hasKey ? " (Claude's proposal goes further, from your specification)" : ""}:</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {preview.slice(0, 8).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </>
      ) : null}
      <form className="mt-3 flex flex-wrap items-center gap-2">
        <UpdateButtons roleId={roleId} hasKey={hasKey} />
      </form>
      <p className="mt-2 text-xs text-muted">Nothing a sheet uses changes until you save in step 6. Undo in step 5 puts the old structure back.</p>
    </div>
  );
}

const pickClass = "inline-flex cursor-pointer items-center gap-2 rounded-full border border-line-2 px-3 py-1.5 text-sm has-[:checked]:border-accent has-[:checked]:bg-accent has-[:checked]:font-bold has-[:checked]:text-on-accent";

export interface BuilderProps {
  /** "job:<id>" or "role:<id>", passed to every action. */
  target: string;
  kind: "job" | "role";
  /** The page header, with its crumbs and links. */
  header: ReactNode;
  profile: SheetProfile | null;
  /** The user's roles, offered in step 1 of a job. */
  saved: SavedProfile[];
  hasKey: boolean;
  step: number;
  ok?: string;
  error?: string;
  /** A job's link to a role: whether it has its own version. */
  link?: { roleId: string; roleName: string; own: boolean } | null;
  /** The job title on file, for step 1. */
  jobTitle?: string;
}

/**
 * The six-step structure builder, on a job (its own version) or on a role
 * from the Roles page (every job that follows it).
 */
export function ProfileBuilder({ target, kind, header, profile, saved, hasKey, step, ok, error, link, jobTitle }: BuilderProps) {
  const roleId = target;
  const forJob = kind === "job";
  const whose = forJob ? "this job's sheets" : "the sheets of every job that follows this role";
  const specCount = profile ? SPEC_FIELDS.filter((f) => profile.spec[f.key]).length : 0;
  const onCount = profile ? profile.lines.filter((l) => l.on).length + (profile.custom ? 1 : 0) : 0;
  const total = LINE_DEFS.length + 1;
  const split = profile ? storySplit(profile.handsOn) : null;
  const byKey = new Map(profile?.lines.map((l) => [l.key, l]) ?? []);
  const doneSteps = profile ? [true, Boolean(profile.industry), true, specCount > 0, true, profile.active].filter(Boolean).length : 0;

  return (
    <div className="space-y-4">
      {header}
      <p className="-mt-2 text-sm text-muted">{profile ? `${doneSteps} of 6 steps done.` : "Start with step 1."}</p>

      {error ? <Banner tone="error">{error}</Banner> : null}
      {ok ? <Banner tone="ok">{ok}</Banner> : null}
      {forJob && link ? (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-surface-2 px-4 py-3 text-sm text-ink">
          <Users className="size-4 shrink-0 text-accent-text" aria-hidden />
          <span className="min-w-0 flex-1">
            {link.own ? (
              <>
                This job is a <b>{link.roleName}</b> job with <b>its own version</b> of the structure. Changes to the role do not reach it.
              </>
            ) : (
              <>
                This job follows the <b>{link.roleName}</b> role&apos;s structure. Change it on the role to change every job that follows it; a change made here becomes this job&apos;s own
                version.
              </>
            )}
          </span>
          <Link href={`/roles/${encodeURIComponent(link.roleId)}/structure`} title={`Open the ${link.roleName} role's structure`} className="font-bold text-accent-text">
            Edit the role&apos;s structure
          </Link>
          {link.own ? (
            <form action={followRoleAction.bind(null, target)}>
              <SubmitButton variant="secondary" icon={<Undo2 />} pending="Switching…" title={`Drop this job's own version, so its sheets follow the ${link.roleName} role again`}>
                Follow the role again
              </SubmitButton>
            </form>
          ) : null}
        </div>
      ) : null}
      {profile && !profile.active ? (
        <Banner tone="warn">{forJob ? "Sheets for this job" : "Jobs that follow this role"} do not follow this structure yet. Save it in step 6 when it reads right.</Banner>
      ) : null}

      <div className="flex gap-1.5" aria-hidden>
        {[1, 2, 3, 4, 5, 6].map((n) => (
          <span key={n} className={`h-1.5 flex-1 rounded-full ${profile && (n < 6 || profile.active) && (n !== 2 || profile.industry) && (n !== 4 || specCount) ? "bg-people" : "bg-line"}`} />
        ))}
      </div>

      <Step n={1} title="Role" value={link && profile ? `${link.roleName}${link.roleName === profile.role.name ? "" : ` (${profile.role.name})`}` : (profile?.role.name ?? "Pick or add a role")} done={Boolean(profile)} open={step === 1 || (!profile && step === 0)}>
        <p className="text-sm text-muted">
          {forJob
            ? "What the work is. Pick one of your roles from the Roles page so this job follows it, pick a listed role, or enter one that is not listed and describe it in step 4."
            : "The kind of work this role is, which sets the starting structure. Pick a listed one, or enter your own and describe it in step 4."}
        </p>
        <form action={chooseRoleAction.bind(null, roleId)} className="space-y-4">
          {forJob && saved.length ? (
            <div className="flex flex-wrap gap-2">
              {saved.map((s) => (
                <label key={s.id} className={pickClass} title={`Your role: ${profileLabel(s.profile)}. This job follows its structure.`}>
                  <input type="radio" name="role" value={`saved:${s.id}`} defaultChecked={link?.roleId === s.id && !link.own} className="sr-only" />
                  <Users className="size-3.5" aria-hidden />
                  {s.name}
                </label>
              ))}
            </div>
          ) : null}
          {forJob && saved.length ? <p className="text-xs font-bold tracking-wide text-muted uppercase">Or start from a listed role</p> : null}
          <div className="flex flex-wrap gap-2">
            {ROLES.map((r) => (
              <label key={r.key} className={pickClass} title={`${r.label}: stories are "${r.stories}"`}>
                <input type="radio" name="role" value={`listed:${r.key}`} defaultChecked={profile?.role.key === r.key} className="sr-only" />
                {r.label}
              </label>
            ))}
          </div>
          <label className="block max-w-xl text-sm font-bold text-ink">
            Or enter a role that is not listed
            <input name="roleName" maxLength={NAME_MAX} defaultValue={profile && !profile.role.key ? profile.role.name : ""} placeholder="Such as Detection Engineer" className={`${inputClass} mt-1 font-normal`} />
            <span className="mt-1 block text-xs font-normal text-muted">{jobTitle ? `Job title on file: ${jobTitle}. ` : ""}A role typed here wins over a pick above.</span>
          </label>
          <SubmitButton icon={<ChevronRight />} title="Save the role and open the next step">
            Next: Industry
          </SubmitButton>
        </form>
        {profile?.stale?.field === "role" ? <StaleNotice roleId={roleId} profile={profile} hasKey={hasKey} /> : null}
        {forJob ? (
          <p className="border-t border-line pt-3 text-sm text-muted">
            Add, rename or delete roles, and set the question categories each is about, on the{" "}
            <Link href="/roles" title="Open the Roles page" className="font-bold text-accent-text">
              Roles page
            </Link>
            .
          </p>
        ) : null}
      </Step>

      <Step n={2} title="Industry" optional value={profile?.industry?.name ?? (profile ? "No industry" : "Pick an industry")} done={Boolean(profile?.industry)} open={step === 2}>
        <p className="text-sm text-muted">
          The world the job is in. It adds that industry&apos;s terms, its rules and who the customer is. A Security Engineer at a bank can pick Financial services; the role already
          carries the security work.
        </p>
        <form action={chooseIndustryAction.bind(null, roleId)} className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {INDUSTRIES.map((i) => (
              <label key={i.key} className={pickClass} title={`${i.label}: ${i.terms}`}>
                <input type="radio" name="industry" value={`listed:${i.key}`} defaultChecked={profile?.industry?.key === i.key} className="sr-only" />
                {i.label}
              </label>
            ))}
            <label className={pickClass} title="Leave the industry out">
              <input type="radio" name="industry" value="none" defaultChecked={Boolean(profile) && !profile?.industry} className="sr-only" />
              No industry
            </label>
          </div>
          <label className="block max-w-xl text-sm font-bold text-ink">
            Or enter an industry that is not listed
            <input name="industryName" maxLength={NAME_MAX} defaultValue={profile?.industry && !profile.industry.key ? profile.industry.name : ""} placeholder="Such as Insurance" className={`${inputClass} mt-1 font-normal`} />
          </label>
          <div className={`${tableWrapClass}`}>
            <table className={tableClass}>
              <thead>
                <tr>
                  <th className={thClass}>Industry</th>
                  <th className={thClass}>Terms</th>
                  <th className={thClass}>Rules and compliance</th>
                  <th className={thClass}>Who the customer is</th>
                </tr>
              </thead>
              <tbody>
                {INDUSTRIES.map((i) => (
                  <tr key={i.key}>
                    <td className={`${tdClass} font-bold`}>{i.label}</td>
                    <td className={tdClass}>{i.terms}</td>
                    <td className={tdClass}>{i.compliance}</td>
                    <td className={tdClass}>{i.customers}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <SubmitButton icon={<ChevronRight />} disabled={!profile} title="Save the industry and open the next step">
            Next: Level
          </SubmitButton>
        </form>
        {profile?.stale?.field === "industry" ? <StaleNotice roleId={roleId} profile={profile} hasKey={hasKey} /> : null}
      </Step>

      <Step
        n={3}
        title="Level"
        value={profile ? `${levelByKey.get(profile.level)?.label ?? profile.level} · ${profile.handsOn}% hands-on` : "Pick a level"}
        done={Boolean(profile)}
        open={step === 3}
      >
        <p className="text-sm text-muted">How much of the job is leading. Each level starts at its usual hands-on share, and you can move it for any level.</p>
        <form action={levelAction.bind(null, roleId)} className="space-y-4">
          <LevelPicker key={`${profile?.level}-${profile?.handsOn}`} level={profile?.level ?? "ic"} handsOn={profile?.handsOn ?? 100} />
          <SubmitButton icon={<ChevronRight />} disabled={!profile} title="Save the level and hands-on share, and open the next step">
            Next: Specification
          </SubmitButton>
        </form>
      </Step>

      <Step
        n={4}
        title="Specification"
        optional
        value={profile ? (specCount ? `${specCount} of ${SPEC_FIELDS.length} lines written` : "Nothing written") : "Describe the role in your words"}
        done={specCount > 0}
        open={step === 4}
      >
        <p className="text-sm text-muted">
          Needed for a role you added, useful to steer a listed one. These lines, with the role, industry, level{forJob ? ", this job's title and its competencies," : " and the role's name,"} are what Claude is given to
          build the structure. Keep pay, names and contact details out.
        </p>
        <form action={specAction.bind(null, roleId)} className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            {SPEC_FIELDS.map((f) => (
              <label key={f.key} className="block text-sm font-bold text-ink">
                {f.label}
                <textarea name={`spec-${f.key}`} rows={3} maxLength={SPEC_MAX} defaultValue={profile?.spec[f.key] ?? ""} placeholder={f.placeholder} className={`${inputClass} mt-1 font-normal`} />
              </label>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <SubmitButton icon={<ChevronRight />} variant="secondary" disabled={!profile} title="Save the specification without changing the sections, and open the next step">
              Save and go to Sections
            </SubmitButton>
            {profile ? <UpdateButtons roleId={roleId} hasKey={hasKey} /> : null}
          </div>
          <p className="text-xs text-muted">
            {hasKey ? "An update runs in the background and lands in step 5 for you to check." : "Add a Claude API key in Settings to have Claude build the structure from these lines. Without one, an update uses the app's own list for the role."}{" "}
            No sheet follows it until you save in step 6.
          </p>
        </form>
      </Step>

      <Step n={5} title="Sections" value={profile ? `${onCount} of ${total} sections on` : "Choose and edit sections"} done={Boolean(profile)} open={step === 5}>
        {profile ? (
          <>
            <p className="text-sm text-muted">
              Tick a section to include it, untick to leave it out, and edit any line. The tag says what wrote the line; a line you edit becomes yours, and an update that keeps edits
              leaves it alone. The app&apos;s checks on figures and sources run whatever is ticked.
            </p>
            <form action={sectionsAction.bind(null, roleId)} className="space-y-4">
              <div className={tableWrapClass}>
                <table className={tableClass}>
                  <thead>
                    <tr>
                      <th className={thClass}>On</th>
                      <th className={thClass}>Section</th>
                      <th className={`${thClass} w-1/2`}>What goes in it</th>
                      <th className={thClass}>What it does</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td className={tdClass}>
                        <input type="checkbox" checked disabled readOnly className="size-4" aria-label="Who they are is always on" title="Always on for a named interviewer" />
                      </td>
                      <td className={`${tdClass} font-bold`}>Who they are, how to read them</td>
                      <td className={`${tdClass} text-muted`}>From their LinkedIn PDF and marked web findings</td>
                      <td className={`${tdClass} text-muted`}>Always on for a named interviewer.</td>
                    </tr>
                    {LINE_DEFS.map((d) => {
                      const line = byKey.get(d.key);
                      return (
                        <tr key={d.key}>
                          <td className={tdClass}>
                            <input type="checkbox" name={`on-${d.key}`} defaultChecked={line?.on ?? false} className="size-4 accent-[var(--accent)]" aria-label={`Include ${d.label}`} title={`Include ${d.label} on ${whose}`} />
                          </td>
                          <td className={`${tdClass} font-bold whitespace-nowrap`}>
                            {d.label} {line ? <Chip tone={line.source === "you" ? "people" : line.source === "claude" ? "product" : "process"}>{SOURCE_LABELS[line.source]}</Chip> : null}
                          </td>
                          <td className={tdClass}>
                            <input name={`text-${d.key}`} defaultValue={line?.text ?? ""} maxLength={LINE_MAX} aria-label={`${d.label}: what goes in it`} className={inputClass} />
                          </td>
                          <td className={`${tdClass} text-muted`}>{d.note}</td>
                        </tr>
                      );
                    })}
                    <tr>
                      <td className={tdClass} />
                      <td className={`${tdClass} font-bold`}>Your own section</td>
                      <td className={`${tdClass} space-y-2`}>
                        <input name="customTitle" defaultValue={profile.custom?.title ?? ""} maxLength={CUSTOM_TITLE_MAX} placeholder="Title, such as Partner ecosystem" aria-label="Your own section: title" className={inputClass} />
                        <textarea name="customAsk" defaultValue={profile.custom?.ask ?? ""} maxLength={CUSTOM_ASK_MAX} rows={2} placeholder="What you want in it. Leave empty for no section of your own." aria-label="Your own section: what you want in it" className={inputClass} />
                      </td>
                      <td className={`${tdClass} text-muted`}>One section of your own, on {whose}. Its lines follow the same rules as company sections.</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <SubmitButton icon={<ChevronRight />} title="Save the ticks and lines as they are here, and open the review step">
                  Next: Review and save
                </SubmitButton>
                <UpdateButtons roleId={roleId} hasKey={hasKey} />
              </div>
              <p className="text-xs text-muted">An update first saves the ticks and lines as they are here. You can still tick sections on or off on each sheet before it is built.</p>
            </form>
            {profile.previous ? (
              <form action={undoStructureAction.bind(null, roleId)}>
                <SubmitButton variant="secondary" icon={<Undo2 />} pending="Restoring…" title="Put back the lines and ticks from before the last update">
                  Undo the last update
                </SubmitButton>
              </form>
            ) : null}
          </>
        ) : (
          <p className="text-sm text-muted">Pick a role in step 1 first.</p>
        )}
      </Step>

      <Step n={6} title="Review and save" value={profile ? (profile.active ? `Saved: ${whose} follow it` : "Not saved yet") : "Check and save"} done={Boolean(profile?.active)} open={step === 6}>
        {profile ? (
          <>
            <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[10rem_1fr]">
              <dt className="font-bold text-ink">Role</dt>
              <dd>{profile.role.name}{profile.role.key ? "" : " (your own role)"}</dd>
              <dt className="font-bold text-ink">Industry</dt>
              <dd>{profile.industry?.name ?? "None"}</dd>
              <dt className="font-bold text-ink">Level</dt>
              <dd>
                {levelByKey.get(profile.level)?.label}, {profile.handsOn}% hands-on{split ? `: ${split.own} story cards about your own work, ${split.team} about leading` : ""}
              </dd>
              <dt className="font-bold text-ink">Sections on</dt>
              <dd>
                {[...LINE_DEFS.filter((d) => byKey.get(d.key)?.on).map((d) => d.label), ...(profile.custom ? [`your section "${profile.custom.title}"`] : [])].join(", ") || "None"}
              </dd>
              <dt className="font-bold text-ink">Left out</dt>
              <dd>{LINE_DEFS.filter((d) => !byKey.get(d.key)?.on).map((d) => d.label).join(", ") || "Nothing"}</dd>
              <dt className="font-bold text-ink">Hiring manager band</dt>
              <dd>{byKey.get("managerBand")?.on ? byKey.get("managerBand")?.text : "Off"}</dd>
              <dt className="font-bold text-ink">Technical round band</dt>
              <dd>{byKey.get("workBand")?.on ? byKey.get("workBand")?.text : "Off"}</dd>
            </dl>
            {profile.stale ? <Banner tone="warn">The {profile.stale.field} changed from {profile.stale.from} and the sections were not updated. Saving accepts them as they are.</Banner> : null}
            {forJob ? (
              <>
                <form action={reviewAction.bind(null, roleId)} className="space-y-3">
                  <label className="block max-w-md text-sm font-bold text-ink">
                    Role name, if you save it as a role
                    <input name="name" maxLength={NAME_MAX} defaultValue={link?.roleName ?? profile.role.name} className={`${inputClass} mt-1 font-normal`} />
                    <span className="mt-1 block text-xs font-normal text-muted">The name of one of your roles saves over it, and every job that follows that role changes too.</span>
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <SubmitButton icon={<Save />} name="intent" value="save" pending="Saving…" title="Save this structure as a role on the Roles page and have this job follow it. A role with the same name is replaced.">
                      Save as a role
                    </SubmitButton>
                    <SubmitButton icon={<Check />} variant="secondary" name="intent" value="job" pending="Saving…" title="Use this structure for this job's sheets only, as this job's own version">
                      Use for this job only
                    </SubmitButton>
                  </div>
                </form>
                <form action={removeProfileAction.bind(null, roleId)}>
                  <SubmitButton variant="danger" icon={<Trash2 />} pending="Removing…" title="Remove this job's structure and its link to a role. Its sheets go back to the standard layout; your roles are not touched.">
                    Remove the structure from this job
                  </SubmitButton>
                </form>
              </>
            ) : (
              <form action={reviewAction.bind(null, roleId)}>
                <SubmitButton icon={<Save />} pending="Saving…" title="Save this structure on the role. Every job that follows the role uses it for the sheets you build from now on.">
                  Save the role&apos;s structure
                </SubmitButton>
              </form>
            )}
            <p className="text-xs text-muted">Sheets already built stay as they are until you build them again.</p>
          </>
        ) : (
          <p className="text-sm text-muted">Pick a role in step 1 first.</p>
        )}
      </Step>
    </div>
  );
}
