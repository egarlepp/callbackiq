/*
 * Regions a question can be tagged with on the Question bank. Edit this list
 * to change what is offered; questions keep any region they already have,
 * and regions already in use are always offered too.
 *
 * A region may name a parent. Filtering on a parent also finds questions
 * tagged with any region under it, so "NAM" finds "NAM Northeast" and
 * "NAM East" finds "NAM Northeast" and "NAM Southeast".
 */
export const REGION_TREE: readonly { name: string; parent?: string }[] = [
  { name: "Global" },
  { name: "NAM" },
  { name: "NAM East", parent: "NAM" },
  { name: "NAM Northeast", parent: "NAM East" },
  { name: "NAM Southeast", parent: "NAM East" },
  { name: "NAM Central", parent: "NAM" },
  { name: "NAM North Central", parent: "NAM Central" },
  { name: "NAM South Central", parent: "NAM Central" },
  { name: "NAM West", parent: "NAM" },
  { name: "NAM Northwest", parent: "NAM West" },
  { name: "NAM Southwest", parent: "NAM West" },
  { name: "LATAM" },
  { name: "EMEA" },
  { name: "APAC" },
];

export const DEFAULT_REGIONS: readonly string[] = REGION_TREE.map((r) => r.name);

const PARENT = new Map(REGION_TREE.filter((r) => r.parent).map((r) => [r.name, r.parent as string]));

/** How deep a region sits in the tree: 0 for top level, used to indent it. */
export function regionDepth(region: string): number {
  let depth = 0;
  for (let p = PARENT.get(region); p && depth < 10; p = PARENT.get(p)) depth++;
  return depth;
}

/** True when `region` is `filter` or sits anywhere under it. */
export function regionWithin(region: string, filter: string): boolean {
  let depth = 0;
  for (let r: string | undefined = region; r && depth < 10; r = PARENT.get(r), depth++) if (r === filter) return true;
  return false;
}

/** True when any of a question's regions is `filter` or under it. */
export function regionsMatch(regions: readonly string[], filter: string): boolean {
  return regions.some((r) => regionWithin(r, filter));
}

/**
 * Lays region choices out in rows for checkbox lists: first the top-level
 * regions, then one row per second-level region with everything under it,
 * so NAM's sub-regions read as East / Central / West lines.
 */
export function regionRows(choices: readonly string[]): string[][] {
  const top = choices.filter((r) => regionDepth(r) === 0);
  const mids = choices.filter((r) => regionDepth(r) === 1);
  const used = new Set([...top, ...mids]);
  const rows: string[][] = [top];
  let lone: string[] | null = null;
  for (const m of mids) {
    const under = choices.filter((r) => !used.has(r) && regionWithin(r, m));
    under.forEach((r) => used.add(r));
    if (under.length) {
      rows.push([m, ...under]);
      lone = null;
    } else if (lone) {
      // Neighbors with nothing shown under them share a line: "NAM East  NAM Central  NAM West".
      lone.push(m);
    } else {
      lone = [m];
      rows.push(lone);
    }
  }
  const rest = choices.filter((r) => !used.has(r));
  if (rest.length) rows[0] = [...top, ...rest];
  return rows;
}

/** The region a region sits under, or undefined at the top level. */
export function regionParent(region: string): string | undefined {
  return PARENT.get(region);
}

/**
 * Whether a region's choice is offered, given what is ticked. Top-level
 * regions always are. A sub-region shows only once its parent, or something
 * under its parent, is ticked: NAM's breakdown appears when NAM is picked,
 * and NAM East's when NAM East is.
 */
export function regionShown(region: string, selected: ReadonlySet<string> | readonly string[]): boolean {
  const parent = PARENT.get(region);
  if (!parent) return true;
  const ticked = [...selected];
  return ticked.some((s) => regionWithin(s, parent)) && regionShown(parent, ticked);
}

/** The choices to show for what is ticked, in list order. */
export function shownRegions(choices: readonly string[], selected: ReadonlySet<string> | readonly string[]): string[] {
  return choices.filter((r) => regionShown(r, selected));
}

/**
 * Ticks or unticks a region. Unticking also unticks everything under it, so a
 * hidden sub-region is never left ticked (and never sent without being seen).
 */
export function toggleRegion(selected: ReadonlySet<string>, region: string, on: boolean): Set<string> {
  const next = new Set(selected);
  if (on) next.add(region);
  else for (const r of selected) if (regionWithin(r, region)) next.delete(r);
  return next;
}

/**
 * A region list for display: drops a region when a more specific one under
 * it is also there ("NAM, NAM East" reads as "NAM East"), keeping list order.
 */
export function regionLabels(regions: readonly string[]): string[] {
  const set = [...new Set(regions)];
  return set.filter((r) => !set.some((o) => o !== r && regionWithin(o, r)));
}

/**
 * Cleans a typed or ticked region list: trims, drops blanks and repeats, and
 * caps each name, so every form that saves regions stores them the same way.
 */
export function cleanRegions(raw: readonly unknown[]): string[] {
  return [...new Set(raw.filter((v): v is string => typeof v === "string").map((v) => v.trim().slice(0, 60)).filter(Boolean))].slice(0, 20);
}
