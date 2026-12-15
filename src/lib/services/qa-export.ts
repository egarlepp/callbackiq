import { asc, inArray } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase } from "../db/client";
import { answerLibrary, attempts, questions, type CitedSentence, type LibraryStatus, type Methodology, type QuestionCategory } from "../db/schema";
import { listQuestions } from "./bank";

/*
 * Questions and answers as a readable file to use outside the app. Unlike a
 * backup, this file is NOT encrypted: the UI asks for confirmation first.
 * Holds question text, where each was asked, best answers from the library
 * and (optionally) practice answers. No facts, notes, pay or audio.
 */

export const QA_FORMATS = ["markdown", "csv", "json"] as const;
export type QaFormat = (typeof QA_FORMATS)[number];

export const qaExportOptionsSchema = z.object({
  format: z.enum(QA_FORMATS).default("markdown"),
  /** Add every practice answer (transcript and score), not only library answers. */
  includePractice: z.boolean().default(true),
  /** Leave out questions with no library or practice answer. */
  answeredOnly: z.boolean().default(false),
});
export type QaExportOptions = z.infer<typeof qaExportOptionsSchema>;

export interface QaBestAnswer {
  methodology: Methodology;
  status: LibraryStatus;
  text: string;
  /** What each gap sentence still needs, in order. */
  gaps: string[];
  updatedAt: string;
}

export interface QaPracticeAnswer {
  date: string;
  methodology: Methodology;
  transcript: string;
  /** 0-100, or null when not scored. */
  score: number | null;
}

export interface QaExportQuestion {
  question: string;
  category: QuestionCategory;
  competencies: string[];
  companies: string[];
  roles: string[];
  askedBy: string[];
  bestAnswers: QaBestAnswer[];
  practiceAnswers: QaPracticeAnswer[];
}

const METHOD_LABEL: Record<Methodology, string> = { classic: "Classic (STAR)", demo: "Demo" };

export function answerText(sentences: readonly CitedSentence[]): string {
  return sentences
    .map((s) => s.text.trim())
    .filter(Boolean)
    .join(" ");
}

/** Every bank question with its answers, oldest question first. */
export function collectQaExport(db: AppDatabase, input: z.input<typeof qaExportOptionsSchema> = {}): QaExportQuestion[] {
  const opts = qaExportOptionsSchema.parse(input);
  const bank = listQuestions(db);
  // Near-duplicate wordings point at a canonical question; their answers belong to it.
  const canonicalOf = new Map<string, string>();
  for (const q of db.select({ id: questions.id, canonicalId: questions.canonicalId }).from(questions).all()) {
    canonicalOf.set(q.id, q.canonicalId ?? q.id);
  }
  const best = new Map<string, QaBestAnswer[]>();
  for (const e of db.select().from(answerLibrary).orderBy(asc(answerLibrary.methodology)).all()) {
    const key = canonicalOf.get(e.questionId) ?? e.questionId;
    const list = best.get(key) ?? [];
    list.push({
      methodology: e.methodology,
      status: e.status,
      text: answerText(e.answer),
      gaps: e.answer.flatMap((s) => (s.gap ? [s.gap] : [])),
      updatedAt: e.updatedAt.toISOString(),
    });
    best.set(key, list);
  }
  const practice = new Map<string, QaPracticeAnswer[]>();
  if (opts.includePractice) {
    // Answered or scored; skipped and restarted attempts are left out.
    const rows = db
      .select({
        questionId: attempts.questionId,
        transcript: attempts.transcript,
        score: attempts.overallScore,
        methodology: attempts.methodology,
        createdAt: attempts.createdAt,
      })
      .from(attempts)
      .where(inArray(attempts.status, ["answered", "scored"]))
      .orderBy(asc(attempts.createdAt))
      .all();
    for (const a of rows) {
      if (!a.transcript?.trim()) continue;
      const key = canonicalOf.get(a.questionId) ?? a.questionId;
      const list = practice.get(key) ?? [];
      list.push({
        date: a.createdAt.toISOString(),
        methodology: a.methodology ?? "classic",
        transcript: a.transcript.trim(),
        score: a.score ?? null,
      });
      practice.set(key, list);
    }
  }
  return bank
    .map((q) => ({
      question: q.text,
      category: q.category,
      competencies: q.competencies,
      companies: q.companies,
      roles: q.roles,
      askedBy: q.askedBy,
      bestAnswers: best.get(q.id) ?? [],
      practiceAnswers: practice.get(q.id) ?? [],
    }))
    .filter((q) => !opts.answeredOnly || q.bestAnswers.length > 0 || q.practiceAnswers.length > 0);
}

/** Quotes a CSV cell, and defuses spreadsheet formulas (=, +, -, @ at the start). */
export function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

const CSV_HEADER = ["Question", "Category", "Companies", "Roles", "Asked by", "Answer type", "Methodology", "Status", "Score", "Date", "Answer"];

/** One row per answer; a question with no answers gets one row with the answer columns empty. */
export function qaCsv(items: readonly QaExportQuestion[]): string {
  const rows: string[][] = [];
  for (const q of items) {
    const base = [q.question, q.category, q.companies.join("; "), q.roles.join("; "), q.askedBy.join("; ")];
    if (!q.bestAnswers.length && !q.practiceAnswers.length) rows.push([...base, "", "", "", "", "", ""]);
    for (const b of q.bestAnswers) {
      rows.push([...base, "Best answer", METHOD_LABEL[b.methodology], b.status, "", b.updatedAt.slice(0, 10), b.text]);
    }
    for (const p of q.practiceAnswers) {
      rows.push([...base, "Practice", METHOD_LABEL[p.methodology], "", p.score === null ? "" : String(p.score), p.date.slice(0, 10), p.transcript]);
    }
  }
  return "﻿" + [CSV_HEADER, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

/** Markdown text can't start a heading, list or block by accident. */
function mdLine(value: string): string {
  return value.replace(/\r?\n+/g, " ").replace(/^([#>*+-]|\d+\.)\s/, "\\$1 ");
}

function mdBlock(value: string): string {
  return value
    .split(/\r?\n/)
    .map((l) => `> ${l.replace(/^([#>])/, "\\$1")}`)
    .join("\n");
}

export function qaMarkdown(items: readonly QaExportQuestion[], exportedAt: Date): string {
  const out: string[] = [
    "# Interview questions and answers",
    "",
    `Exported from CallbackIQ on ${exportedAt.toISOString().slice(0, 10)}. ${items.length} ${items.length === 1 ? "question" : "questions"}.`,
    "",
  ];
  items.forEach((q, i) => {
    out.push(`## ${i + 1}. ${mdLine(q.question)}`, "");
    const meta = [`**Category:** ${q.category}`];
    if (q.companies.length) meta.push(`**Companies:** ${q.companies.map(mdLine).join(", ")}`);
    if (q.roles.length) meta.push(`**Roles:** ${q.roles.map(mdLine).join(", ")}`);
    if (q.askedBy.length) meta.push(`**Asked by:** ${q.askedBy.map(mdLine).join(", ")}`);
    if (q.competencies.length) meta.push(`**Competencies:** ${q.competencies.map(mdLine).join(", ")}`);
    out.push(meta.join("  \n"), "");
    for (const b of q.bestAnswers) {
      out.push(`### Best answer, ${METHOD_LABEL[b.methodology]} (${b.status})`, "", mdBlock(b.text || "(empty)"), "");
      if (b.gaps.length) out.push("Still needs:", "", ...b.gaps.map((g) => `- ${mdLine(g)}`), "");
    }
    if (q.practiceAnswers.length) {
      out.push("### Practice answers", "");
      for (const p of q.practiceAnswers) {
        const score = p.score === null ? "not scored" : `score ${p.score}`;
        out.push(`**${p.date.slice(0, 10)}**, ${METHOD_LABEL[p.methodology]}, ${score}`, "", mdBlock(p.transcript), "");
      }
    }
    if (!q.bestAnswers.length && !q.practiceAnswers.length) out.push("_No answers yet._", "");
  });
  return out.join("\n");
}

export interface RenderedExport {
  body: string;
  contentType: string;
  extension: string;
}

export function renderQaExport(items: readonly QaExportQuestion[], format: QaFormat, exportedAt = new Date()): RenderedExport {
  switch (format) {
    case "csv":
      return { body: qaCsv(items), contentType: "text/csv; charset=utf-8", extension: "csv" };
    case "json":
      return {
        body: JSON.stringify({ exportedAt: exportedAt.toISOString(), source: "CallbackIQ", questions: items }, null, 2),
        contentType: "application/json; charset=utf-8",
        extension: "json",
      };
    case "markdown":
      return { body: qaMarkdown(items, exportedAt), contentType: "text/markdown; charset=utf-8", extension: "md" };
  }
}
