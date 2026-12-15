import { Lightbulb, Plus, Save, Trash2 } from "lucide-react";
import Link from "next/link";
import { addLessonAction, deleteLessonAction, updateLessonAction } from "./actions";
import { SubmitButton } from "@/components/submit-button";
import { Banner, buttonClass, Card, Field, inputClass, PageHeader } from "@/components/ui";
import { requireUnlocked } from "@/lib/app/server";
import { listLessons } from "@/lib/services/lessons";

export const dynamic = "force-dynamic";

type Params = { error?: string; added?: string; saved?: string; deleted?: string };

export default async function LessonsPage({ searchParams }: { searchParams: Promise<Params> }) {
  const sp = await searchParams;
  const ctx = await requireUnlocked();
  const lessons = listLessons(ctx.database.db);

  return (
    <>
      <PageHeader title="Lessons learned" eyebrow="Interviews">
        Patterns from past interview loops, such as &ldquo;Lead with the outcome&rdquo;. They show on every{" "}
        <Link href="/jobs" className="font-semibold text-accent-text underline">job page</Link> while you prepare. Add your own, or import a
        playbook from the <Link href="/library/import" className="font-semibold text-accent-text underline">library</Link>.
      </PageHeader>
      {sp.error ? <Banner tone="error">{sp.error}</Banner> : null}
      {sp.added ? <Banner tone="ok">Lesson added.</Banner> : null}
      {sp.saved ? <Banner tone="ok">Lesson saved.</Banner> : null}
      {sp.deleted ? <Banner tone="ok">Lesson deleted.</Banner> : null}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card title={`Your lessons (${lessons.length})`} icon={<Lightbulb />}>
          {lessons.length ? (
            <ul className="divide-y divide-line">
              {lessons.map((l) => (
                <li key={l.id} className="py-3">
                  <details>
                    <summary className="cursor-pointer">
                      <span className="font-bold text-ink">{l.title}</span>
                      {l.text ? <span className="block text-sm text-muted">{l.text}</span> : null}
                    </summary>
                    <form action={updateLessonAction.bind(null, l.id)} className="mt-3 space-y-3">
                      <Field label="Headline">
                        <input name="title" defaultValue={l.title} required minLength={3} maxLength={300} className={inputClass} />
                      </Field>
                      <Field label="Detail">
                        <textarea name="text" defaultValue={l.text} rows={3} maxLength={2000} className={inputClass} />
                      </Field>
                      <div className="flex flex-wrap gap-3">
                        <SubmitButton title="Save your edits to this lesson" icon={<Save />} pending="Saving…">Save</SubmitButton>
                        <button title="Delete this lesson" formAction={deleteLessonAction.bind(null, l.id)} className={buttonClass("danger")}>
                          <Trash2 aria-hidden />
                          Delete
                        </button>
                      </div>
                    </form>
                  </details>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">No lessons yet.</p>
          )}
        </Card>
        <Card title="Add a lesson" icon={<Plus />}>
          <form action={addLessonAction} className="space-y-3">
            <Field label="Headline">
              <input name="title" required minLength={3} maxLength={300} placeholder="Lead with the outcome" className={inputClass} />
            </Field>
            <Field label="Detail" hint="optional">
              <textarea name="text" rows={3} maxLength={2000} className={inputClass} />
            </Field>
            <SubmitButton title="Add this lesson" icon={<Plus />} pending="Adding…">Add lesson</SubmitButton>
          </form>
        </Card>
      </div>
    </>
  );
}
