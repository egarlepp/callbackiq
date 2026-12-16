import { asc } from "drizzle-orm";
import { Check, Plus, Power, PowerOff, SpellCheck, Trash2 } from "lucide-react";
import { SubmitButton } from "@/components/submit-button";
import { Banner, Card, Field, inputClass, PageHeader, selectClass, tableWrapClass } from "@/components/ui";
import { requireUnlocked } from "@/lib/app/server";
import { companies } from "@/lib/db/schema";
import { listWordFixes } from "@/lib/services/word-fixes";
import { SettingsShell } from "../settings-nav";
import { addWordFixAction, changeWordFixAction } from "./actions";

export const dynamic = "force-dynamic";

const SAVED: Record<string, string> = {
  added: "Word fix added. It goes into the next recordings you import.",
  approve: "Approved: used from the next import.",
  on: "Turned on.",
  off: "Turned off. It stays on the list, and fixing the same words again won't turn it back on.",
  delete: "Deleted.",
};

export default async function WordFixesPage({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string }> }) {
  const sp = await searchParams;
  const ctx = await requireUnlocked();
  const db = ctx.database.db;
  const fixes = listWordFixes(db);
  const companyList = db.select({ id: companies.id, name: companies.name }).from(companies).orderBy(asc(companies.name)).all();
  return (
    <>
      <PageHeader title="Word fixes" eyebrow="Settings">
        Words the speech model keeps getting wrong, such as a company or a person&apos;s name, and what they should be. When you fix a few words
        in a transcript and save, the change goes on this list; recordings you import afterwards get the right words, and Whisper models are told
        to expect them. Everything here stays on this computer.
      </PageHeader>
      {sp.saved && SAVED[sp.saved] ? <Banner tone="ok">{SAVED[sp.saved]}</Banner> : null}
      {sp.error ? <Banner tone="error">{sp.error}</Banner> : null}
      <SettingsShell current="/settings/words">
        <div className="space-y-6">
          <Card title="Your word fixes" icon={<SpellCheck />}>
            {fixes.length ? (
              <div className={tableWrapClass}>
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-line text-left text-xs text-muted">
                      <th className="py-2 pr-3 font-semibold">Heard</th>
                      <th className="py-2 pr-3 font-semibold">Becomes</th>
                      <th className="py-2 pr-3 font-semibold">In</th>
                      <th className="py-2 pr-3 font-semibold">Status</th>
                      <th className="py-2 font-semibold">
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {fixes.map((f) => (
                      <tr key={f.id} className="border-b border-line/60 align-top">
                        <td className="py-2 pr-3 text-ink">
                          {f.heard}
                          {f.capitalized ? <span className="ml-1 text-xs text-muted" title="Only where the word starts with a capital, so the ordinary word is left alone">(capitalized)</span> : null}
                        </td>
                        <td className="py-2 pr-3 font-semibold text-ink">{f.replacement}</td>
                        <td className="py-2 pr-3 text-muted">{f.companyName ?? "Every transcript"}</td>
                        <td className="py-2 pr-3 text-muted">
                          {!f.enabled
                            ? "Off"
                            : f.active
                              ? f.trusted
                                ? "In use (approved)"
                                : `In use${f.seenIn ? `, fixed in ${f.seenIn} ${f.seenIn === 1 ? "transcript" : "transcripts"}` : ""}`
                              : "Waiting: fixed in 1 transcript. A fix for every transcript is used once you make it in a second, or approve it."}
                        </td>
                        <td className="py-2">
                          <div className="flex flex-wrap justify-end gap-1.5">
                            {f.enabled && !f.active ? (
                              <form action={changeWordFixAction.bind(null, f.id, "approve")}>
                                <SubmitButton variant="secondary" title="Use this fix for every transcript from the next import" icon={<Check />} pending="Saving…">
                                  Approve
                                </SubmitButton>
                              </form>
                            ) : null}
                            <form action={changeWordFixAction.bind(null, f.id, f.enabled ? "off" : "on")}>
                              <SubmitButton
                                variant="ghost"
                                title={f.enabled ? "Stop using this fix, but keep it on the list" : "Use this fix again"}
                                icon={f.enabled ? <PowerOff /> : <Power />}
                                pending="Saving…"
                              >
                                {f.enabled ? "Turn off" : "Turn on"}
                              </SubmitButton>
                            </form>
                            <form action={changeWordFixAction.bind(null, f.id, "delete")}>
                              <SubmitButton variant="danger" title="Delete this fix (fixing the same words again adds it back)" icon={<Trash2 />} pending="Deleting…">
                                Delete
                              </SubmitButton>
                            </form>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-sm text-muted">
                No word fixes yet. Fix a misheard name in a transcript (click the words, or use Find and replace) and save: it shows up here.
              </p>
            )}
          </Card>
          <Card title="Add a word fix" icon={<Plus />}>
            <form action={addWordFixAction} className="grid max-w-2xl gap-4 sm:grid-cols-2">
              <Field label="Heard as" hint="up to 3 words, as the transcript has them">
                <input name="heard" required maxLength={80} placeholder="Varnu" className={inputClass} />
              </Field>
              <Field label="Should be" hint="up to 4 words, spelled as you want them">
                <input name="replacement" required maxLength={80} placeholder="Varnoo" className={inputClass} />
              </Field>
              <Field label="In" hint="a company's transcripts only, or every transcript">
                <select name="companyId" defaultValue="" className={selectClass}>
                  <option value="">Every transcript</option>
                  {companyList.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </Field>
              <div className="flex items-end">
                <SubmitButton title="Add this word fix; it is used from the next import" icon={<Plus />} pending="Adding…">
                  Add word fix
                </SubmitButton>
              </div>
            </form>
          </Card>
        </div>
      </SettingsShell>
    </>
  );
}
