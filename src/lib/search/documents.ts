import { asc, desc, isNotNull } from "drizzle-orm";
import type { AppDatabase } from "../db/client";
import {
  aiAnswers,
  answerLibrary,
  askedBack,
  askQuestions,
  attempts,
  cheatSheets,
  companies,
  companyPackItems,
  facts,
  hiringSteps,
  interviewers,
  interviewRounds,
  jobEvents,
  jobFiles,
  jobLinks,
  lessons,
  offerAsks,
  offers,
  offerUpdates,
  personDetails,
  prepItems,
  questions,
  researchBriefAdditions,
  researchBriefs,
  roles,
  roundInterviewers,
  sourceDocuments,
  stories,
} from "../db/schema";
import { companyHref, interviewHref, jobHref, offerHref, personHref, sheetHref, sourceHref, stepHref } from "../links";
import type { SearchKind } from "./groups";

/*
 * Everything Search everywhere can find, read from its own tables and written
 * out as plain lines. To make something new searchable, add it here; nothing
 * else needs to know about it.
 */

/** From this line on, what the text is and where a match in it leads. "{line}" in the link becomes the line's number. */
export type LineMark = [line: number, label: string | null, href: string | null];

export interface SearchDoc {
  key: string;
  kind: SearchKind;
  href: string;
  title: string;
  context: string;
  body: string;
  marks: LineMark[];
}

/** One line of clean text: no control characters (they mark matches) and no runs of space. */
const oneLine = (s: string) => s.replace(/[\p{Cc}\s]+/gu, " ").trim();
const joined = (parts: readonly (string | null | undefined)[]) => parts.map((p) => oneLine(p ?? "")).filter(Boolean).join(" · ");

/** Markdown read as text: no heading marks, bold marks or link addresses. */
const unmark = (md: string) => md.replace(/^\s*#+\s*/gm, "").replace(/\*\*|__|`/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");

const dayFmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
/** "Dec 4, 2026" from YYYY-MM-DD; anything else is left out. */
function day(iso: string | null | undefined): string | null {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const at = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(at.getTime()) ? null : dayFmt.format(at);
}

type Text = string | null | undefined;

/** Collects a record's lines, remembering what each stretch of them is. */
class Lines {
  private readonly lines: string[] = [];
  readonly marks: LineMark[] = [];

  add(text: Text | readonly Text[], label: string | null = null, href: string | null = null): this {
    const texts = typeof text === "string" || text == null ? [text] : text;
    const clean = texts.flatMap((t) => (t ?? "").split(/\r?\n/)).map(oneLine).filter(Boolean);
    if (!clean.length) return this;
    this.mark(label, href);
    this.lines.push(...clean);
    return this;
  }

  /** Exactly one line, even when empty, so line numbers stay those of the source. */
  addRow(text: string, label: string | null, href: string | null): this {
    this.mark(label, href);
    this.lines.push(oneLine(text));
    return this;
  }

  private mark(label: string | null, href: string | null): void {
    const last = this.marks.at(-1);
    if ((last?.[1] ?? null) !== label || (last?.[2] ?? null) !== href) this.marks.push([this.lines.length, label, href]);
  }

  get body(): string {
    return this.lines.join("\n");
  }
}

function groupBy<T>(rows: readonly T[], key: (row: T) => string | null): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const row of rows) {
    const k = key(row);
    if (k === null) continue;
    const list = out.get(k);
    if (list) list.push(row);
    else out.set(k, [row]);
  }
  return out;
}

/** Every record worth finding, as searchable text. */
export function searchDocuments(db: AppDatabase): SearchDoc[] {
  const docs: SearchDoc[] = [];
  const add = (kind: SearchKind, id: string, href: string, title: string, context: readonly Text[], lines: Lines = new Lines()) =>
    docs.push({ key: `${kind}:${id}`, kind, href, title: oneLine(title), context: joined(context), body: lines.body, marks: lines.marks });

  // ── Names other records are described by ───────────────────────────────────
  const companyRows = db.select().from(companies).all();
  const companyName = new Map(companyRows.map((c) => [c.id, c.name]));
  const roleRows = db
    .select({
      id: roles.id,
      companyId: roles.companyId,
      title: roles.title,
      competencies: roles.competencies,
      pay: roles.pay,
      briefNotes: roles.briefNotes,
      about: roles.about,
      whatsInItForMe: roles.whatsInItForMe,
      jobDescriptionDocId: roles.jobDescriptionDocId,
    })
    .from(roles)
    .all();
  const roleById = new Map(roleRows.map((r) => [r.id, r]));
  const jobContext = (roleId: string | null): string[] => {
    const role = roleId ? roleById.get(roleId) : undefined;
    return role ? [companyName.get(role.companyId ?? "") ?? "", role.title] : [];
  };
  const people = db.select().from(interviewers).all();
  const personName = new Map(people.map((p) => [p.id, p.name]));
  const rounds = db
    .select({
      id: interviewRounds.id,
      roleId: interviewRounds.roleId,
      name: interviewRounds.name,
      date: interviewRounds.date,
      notes: interviewRounds.notes,
      debrief: interviewRounds.debrief,
      thankYou: interviewRounds.thankYou,
      runOfShow: interviewRounds.runOfShow,
      askQuestions: interviewRounds.askQuestions,
      liveNotes: interviewRounds.liveNotes,
    })
    .from(interviewRounds)
    .orderBy(asc(interviewRounds.date))
    .all();
  const roundById = new Map(rounds.map((r) => [r.id, r]));
  const panel = db.select().from(roundInterviewers).all();
  const panelByRound = groupBy(panel, (p) => p.roundId);
  const panelByPerson = groupBy(panel, (p) => p.interviewerId);
  const panelNames = (roundId: string | null) => (roundId ? (panelByRound.get(roundId) ?? []).map((p) => personName.get(p.interviewerId)).join(", ") : "");

  // ── People and companies ───────────────────────────────────────────────────
  const details = groupBy(db.select().from(personDetails).all(), (d) => d.interviewerId);
  for (const p of people) {
    const met = (panelByPerson.get(p.id) ?? []).flatMap((x) => roundById.get(x.roundId) ?? []).sort((a, b) => b.date.localeCompare(a.date))[0];
    const href = p.companyId ? personHref(p.companyId, p.id) : met ? interviewHref(met.roleId, met.id) : "/companies";
    const lines = new Lines()
      .add([p.interviewRole, p.team])
      .add(p.styleNotes, "Your notes")
      .add([p.profile?.headline, p.profile?.summary, ...(p.profile?.roles ?? []), ...(p.profile?.education ?? []), ...(p.profile?.insights?.points ?? [])], "Background")
      .add(p.profile?.insights?.cares, "Likely to care about")
      .add(p.profile?.insights?.common.map((c) => c.text), "Common ground")
      .add((details.get(p.id) ?? []).flatMap((d) => [d.detail, d.quote]), "They shared");
    add("person", p.id, href, p.name, [p.title, companyName.get(p.companyId ?? "")], lines);
  }
  for (const c of companyRows) {
    add("company", c.id, companyHref(c.id), c.name, [c.hq], new Lines().add(c.notes, "Your notes").add([c.summary, c.website, c.ownership, c.ceo]));
  }

  // ── Jobs and interviews ────────────────────────────────────────────────────
  // What happened with an offer and why the user asks. Never an amount, and never their target or lowest number.
  const offerRows = new Map(db.select({ id: offers.id, roleId: offers.roleId }).from(offers).all().map((o) => [o.roleId, o.id]));
  const askRows = groupBy(db.select({ offerId: offerAsks.offerId, label: offerAsks.label, reason: offerAsks.reason }).from(offerAsks).all(), (a) => a.offerId);
  const updateRows = groupBy(db.select({ offerId: offerUpdates.offerId, title: offerUpdates.title, note: offerUpdates.note }).from(offerUpdates).all(), (u) => u.offerId);
  const events = groupBy(db.select().from(jobEvents).all(), (e) => e.roleId);
  for (const r of roleRows) {
    const lines = new Lines()
      .add([r.about, r.whatsInItForMe, r.pay, r.competencies.join(", ")])
      .add(r.briefNotes, "Your notes for the AI")
      .add((events.get(r.id) ?? []).map((e) => joined([e.title, e.detail])), "Timeline")
      .add((updateRows.get(offerRows.get(r.id) ?? "") ?? []).map((u) => joined([u.title, u.note])), "Offer", offerHref(r.id))
      .add((askRows.get(offerRows.get(r.id) ?? "") ?? []).map((a) => joined([a.label, a.reason])), "Your ask", offerHref(r.id));
    add("job", r.id, jobHref(r.id), r.title, [companyName.get(r.companyId ?? "")], lines);
  }
  const heard = groupBy(db.select().from(askedBack).all(), (a) => a.roundId);
  const steps = db.select().from(hiringSteps).all();
  const stepByRound = new Map(steps.flatMap((s) => (s.interviewRoundId ? [[s.interviewRoundId, s] as const] : [])));
  const prep = groupBy(db.select().from(prepItems).where(isNotNull(prepItems.title)).all(), (p) => p.roundId);
  for (const r of rounds) {
    const page = interviewHref(r.roleId, r.id);
    const before = `${page}?tab=before`;
    const after = `${page}?tab=after`;
    const step = stepByRound.get(r.id);
    const lines = new Lines()
      .add(r.notes, "Your notes")
      .add([step?.notes, step?.requirements?.notes, step?.who], "About the round")
      .add((prep.get(r.id) ?? []).map((p) => p.title), "Prep", before)
      .add(r.runOfShow?.map((s) => joined([s.title, s.land])), "Run of show", `${before}#run-of-show`)
      .add(r.askQuestions, "Questions to ask", `${before}#ask`)
      .add(r.liveNotes, "Live notes", `${after}#live-notes-copy`)
      .add(r.debrief ? [r.debrief.topics, r.debrief.wentWell, r.debrief.improve, r.debrief.nextSteps] : null, "Debrief", `${after}#debrief`)
      .add((heard.get(r.id) ?? []).flatMap((a) => [a.question, a.answer]), "What they said back", `${after}#asked-back`)
      .add(r.thankYou?.flatMap((t) => [t.subject, t.body]), "Thank-you note", `${after}#thanks-${r.id}`);
    add("interview", r.id, page, r.name, [...jobContext(r.roleId), panelNames(r.id), day(r.date)], lines);
  }
  for (const s of steps) {
    if (s.interviewRoundId) continue;
    add("round", s.id, stepHref(s.roleId, s.id), s.name, jobContext(s.roleId), new Lines().add([s.notes, s.requirements?.notes, s.who]));
  }

  // ── Questions and answers ──────────────────────────────────────────────────
  const bank = db
    .select({ id: questions.id, text: questions.text, canonicalId: questions.canonicalId, mockFollowUp: questions.mockFollowUp, theme: questions.theme, tip: questions.tip, upgrade: questions.upgrade })
    .from(questions)
    .all();
  const questionText = new Map(bank.map((q) => [q.id, q.text]));
  const wordings = groupBy(bank, (q) => q.canonicalId);
  const own = groupBy(db.select({ questionId: answerLibrary.questionId, answer: answerLibrary.answer }).from(answerLibrary).all(), (a) => a.questionId);
  const drafted = groupBy(db.select({ questionId: aiAnswers.questionId, answer: aiAnswers.answer }).from(aiAnswers).all(), (a) => a.questionId);
  const spoken = (rows: { answer: { text: string }[] }[] | undefined) => rows?.map((a) => a.answer.map((s) => s.text).join(" "));
  for (const q of bank) {
    // A wording is found through its main question; a mock's follow-up only makes sense with the answer it replied to.
    if (q.canonicalId || q.mockFollowUp) continue;
    const lines = new Lines()
      .add(wordings.get(q.id)?.map((w) => w.text), "Also asked as")
      .add(spoken(own.get(q.id)), "Your best answer")
      .add(spoken(drafted.get(q.id)), "AI answer")
      .add([q.tip, q.upgrade?.whatHappened, q.upgrade?.stronger], "Tip");
    add("question", q.id, `/questions?open=${encodeURIComponent(q.id)}`, q.text, [q.theme], lines);
  }
  for (const a of db.select().from(askQuestions).all()) {
    add("ask", a.id, `/questions-to-ask?view=lists&open=${encodeURIComponent(a.id)}#ask`, a.text, [a.theme, companyName.get(a.companyId ?? "")], new Lines().add(a.why, "Why ask it"));
  }

  // ── Stories, facts and lessons ─────────────────────────────────────────────
  for (const s of db.select().from(stories).all()) {
    const lines = new Lines().add(s.headline).add(s.situation, "Situation").add(s.task, "Task").add(s.action, "Action").add(s.result, "Result");
    add("story", s.id, `/stories/library?id=${encodeURIComponent(s.id)}`, s.title, [s.competencies.join(", ")], lines);
  }
  for (const f of db.select({ id: facts.id, text: facts.text, verified: facts.verified, proofLabel: facts.proofLabel }).from(facts).all()) {
    add("fact", f.id, "/profile#facts", f.text, [f.verified ? "Verified" : "Not verified", f.proofLabel]);
  }
  for (const l of db.select().from(lessons).all()) {
    add("lesson", l.id, `/lessons?open=${encodeURIComponent(l.id)}#lesson-${encodeURIComponent(l.id)}`, l.title, [], new Lines().add(l.text).add(l.keptWhen, "Kept when").add(l.missedWhen, "Missed when"));
  }

  // ── Transcripts, notes and imported documents ──────────────────────────────
  const jobOfDescription = new Map(roleRows.flatMap((r) => (r.jobDescriptionDocId ? [[r.jobDescriptionDocId, r.id] as const] : [])));
  const sources = db
    .select({
      id: sourceDocuments.id,
      kind: sourceDocuments.kind,
      title: sourceDocuments.title,
      parsedText: sourceDocuments.parsedText,
      speakers: sourceDocuments.speakers,
      companyId: sourceDocuments.companyId,
      roleId: sourceDocuments.roleId,
      roundId: sourceDocuments.roundId,
      interviewDate: sourceDocuments.interviewDate,
      interviewerHints: sourceDocuments.interviewerHints,
    })
    .from(sourceDocuments)
    .all();
  for (const d of sources) {
    const round = d.roundId ? roundById.get(d.roundId) : undefined;
    const roleId = d.roleId ?? round?.roleId ?? null;
    const where = [
      ...(roleId ? jobContext(roleId) : [companyName.get(d.companyId ?? "")]),
      round?.name,
      panelNames(d.roundId) || d.interviewerHints.join(", "),
      day(round?.date ?? d.interviewDate),
    ];
    const lines = new Lines();
    if (d.kind === "transcript") {
      if (d.speakers) {
        const names = new Map(d.speakers.speakers.map((s) => [s.id, s.name]));
        const href = `${sourceHref(d.id)}?part={line}`;
        for (const part of d.speakers.parts) lines.addRow(part.text, names.get(part.speaker) ?? null, href);
      } else {
        lines.add(d.parsedText);
      }
      add("transcript", d.id, sourceHref(d.id), d.title, where, lines);
    } else if (d.kind === "notes") {
      add("notes", d.id, sourceHref(d.id), d.title, where, lines.add(d.parsedText));
    } else if (d.kind === "job_description") {
      const job = jobOfDescription.get(d.id) ?? d.roleId;
      if (job) add("file", d.id, `${jobHref(job)}?tab=artifacts&item=jd`, d.title, ["Job description", ...jobContext(job)], lines.add(d.parsedText));
    } else if (d.kind === "answers") {
      add("file", d.id, `/library/import/${encodeURIComponent(d.id)}`, d.title, ["Imported answers"], lines.add(d.parsedText));
    } else {
      add("file", d.id, "/profile", d.title, [d.kind === "cv" ? "CV" : "Your profile"], lines.add(d.parsedText));
    }
  }
  for (const a of db.select({ id: attempts.id, questionId: attempts.questionId, transcript: attempts.transcript, createdAt: attempts.createdAt }).from(attempts).where(isNotNull(attempts.transcript)).all()) {
    add("practice", a.id, `/practice/attempts/${encodeURIComponent(a.id)}`, questionText.get(a.questionId) ?? "Practice answer", [dayFmt.format(a.createdAt)], new Lines().add(a.transcript, "You said"));
  }

  // ── Job and company documents ──────────────────────────────────────────────
  for (const f of db.select().from(jobFiles).all()) {
    add("file", f.id, `${jobHref(f.roleId)}?tab=artifacts&item=file-${encodeURIComponent(f.id)}`, f.title, jobContext(f.roleId), new Lines().add(f.text));
  }
  for (const l of db.select().from(jobLinks).all()) {
    add("link", l.id, `${jobHref(l.roleId)}?tab=artifacts&item=link-${encodeURIComponent(l.id)}`, l.title, jobContext(l.roleId), new Lines().add([l.note, l.url]));
  }
  for (const i of db.select().from(companyPackItems).all()) {
    add("file", i.id, `${companyHref(i.companyId)}#pack`, i.title, ["Interview pack", companyName.get(i.companyId)], new Lines().add([i.text, i.url]));
  }
  const additions = groupBy(db.select().from(researchBriefAdditions).all(), (a) => a.briefId);
  // The company page opens on the newest brief; the ones it replaced would only repeat it.
  const newest = new Set<string>();
  for (const b of db.select().from(researchBriefs).orderBy(desc(researchBriefs.fetchedAt)).all()) {
    if (newest.has(b.companyId)) continue;
    newest.add(b.companyId);
    const lines = new Lines().add(unmark(b.briefMarkdown));
    for (const more of additions.get(b.id) ?? []) lines.add(unmark(more.markdown));
    add("research", b.id, `${companyHref(b.companyId)}#research`, `${companyName.get(b.companyId) ?? "Company"} research brief`, [dayFmt.format(b.fetchedAt)], lines);
  }
  for (const s of db.select().from(cheatSheets).all()) {
    const round = s.roundId ? roundById.get(s.roundId) : undefined;
    const roleId = s.roleId ?? round?.roleId ?? null;
    const lines = new Lines().add([s.content.headline, s.content.pills.join(", ")]);
    for (const items of Object.values(s.content.sections)) lines.add(items.map((i) => (i.label ? `${i.label}: ${i.text}` : i.text)));
    add("sheet", s.id, sheetHref(s.id), s.title ?? (round ? `${round.name} cheat sheet` : "Cheat sheet"), roleId ? [...jobContext(roleId), round?.name] : [companyName.get(s.companyId ?? "")], lines);
  }
  return docs;
}
