import type Database from "better-sqlite3";
import type { OpenDatabase } from "../db/client";
import type { LineMark } from "../search/documents";
import type { SearchGroup, SearchHit, SearchKind, SearchResults } from "../search/groups";
import { bestLine, matchQuery, SEARCH_CLOSE, SEARCH_OPEN } from "../search/query";
import { BODY_COLUMN, clearSearchIndex, INDEX_TABLE, syncSearchIndex, TITLE_COLUMN } from "../search/search-index";

export type { SearchHit, SearchResults } from "../search/groups";

/** Results per group when every group shows, and when one is picked. */
export const HITS_PER_GROUP = 4;
export const HITS_IN_GROUP = 40;

/** A word in the title counts most, then where the record belongs, then its text. One weight per index column. */
const WEIGHTS = "0, 0, 0, 0, 0, 0, 10, 4, 1";

interface Row {
  rowid: number;
  key: string;
  kind: SearchKind;
  href: string;
  marks: string;
  title: string;
  context: string;
  body: string;
}

function toHit(row: Row): SearchHit {
  const best = bestLine(row.body);
  const mark = best ? (JSON.parse(row.marks) as LineMark[]).findLast(([line]) => line <= best.line) : undefined;
  return {
    key: row.key,
    kind: row.kind,
    title: row.title,
    context: row.context,
    excerpt: best?.excerpt ?? null,
    label: mark?.[1] ?? null,
    href: best && mark?.[2] ? mark[2].replace("{line}", String(best.line)) : row.href,
  };
}

function runSearch(sqlite: Database.Database, match: string, group: SearchGroup | undefined): SearchResults {
  const ranked = sqlite
    .prepare(`SELECT rowid, grp FROM ${INDEX_TABLE} WHERE ${INDEX_TABLE} MATCH ? ORDER BY bm25(${INDEX_TABLE}, ${WEIGHTS}), rowid DESC`)
    .all(match) as { rowid: number; grp: SearchGroup }[];
  const found = new Map<SearchGroup, number[]>();
  for (const { rowid, grp } of ranked) {
    const list = found.get(grp);
    if (list) list.push(rowid);
    else found.set(grp, [rowid]);
  }
  const limit = (g: SearchGroup) => (group === undefined ? HITS_PER_GROUP : g === group ? HITS_IN_GROUP : 0);
  const shown = [...found].map(([g, ids]) => ({ group: g, total: ids.length, ids: ids.slice(0, limit(g)) }));
  const ids = shown.flatMap((g) => g.ids);
  // Only the results shown are read in full and marked: a transcript can be long.
  const rows = sqlite
    .prepare(
      `SELECT rowid, key, kind, href, marks, context, highlight(${INDEX_TABLE}, ${TITLE_COLUMN}, ?, ?) AS title, highlight(${INDEX_TABLE}, ${BODY_COLUMN}, ?, ?) AS body
       FROM ${INDEX_TABLE} WHERE ${INDEX_TABLE} MATCH ? AND rowid IN (${ids.map(() => "?").join(", ")})`,
    )
    .all(SEARCH_OPEN, SEARCH_CLOSE, SEARCH_OPEN, SEARCH_CLOSE, match, ...ids) as Row[];
  const hits = new Map(rows.map((r) => [r.rowid, toHit(r)]));
  return { total: ranked.length, groups: shown.map((g) => ({ group: g.group, total: g.total, hits: g.ids.flatMap((id) => hits.get(id) ?? []) })) };
}

/**
 * Finds every record that holds all the typed words, best match first, a few
 * per group, or more of one group when it is picked. A damaged index is built
 * again once before giving up.
 */
export function searchEverything(database: Pick<OpenDatabase, "sqlite" | "db">, opts: { q: string; group?: SearchGroup }): SearchResults {
  const match = matchQuery(opts.q);
  const search = () => {
    syncSearchIndex(database);
    return match ? runSearch(database.sqlite, match, opts.group) : { total: 0, groups: [] };
  };
  try {
    return search();
  } catch (err) {
    if (!database.sqlite.open) throw err;
    clearSearchIndex(database.sqlite);
    return search();
  }
}
