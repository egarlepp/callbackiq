import { z } from "zod";

/*
 * The Live view as the user built it. The view is three columns of panels. A
 * panel is one of the app's own tools (story lookup, questions to ask to tick
 * off, notes), a block of what the app knows about this interview (a cheat
 * sheet section, the people), or a panel the user wrote. With no saved
 * layout the suggested one is shown: the intro, proof points and risks, the
 * story lookup, then questions and notes.
 */

export const LIVE_COLUMNS = 3;
export const MAX_LIVE_PANELS = 18;
export const MAX_CUSTOM_CHARS = 2000;

/** The Live view's own tools. Each can be on the view once. */
export const LIVE_TOOLS = {
  stories: "If they ask…",
  ask: "Questions to ask",
  notes: "Notes",
} as const;
export type LiveTool = keyof typeof LIVE_TOOLS;

const panelSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("tool"), key: z.enum(["stories", "ask", "notes"]) }),
  z.object({
    kind: z.literal("data"),
    /** A cheat sheet section's key, or "people". */
    key: z.string().min(1).max(40),
    /** Lines of the block the user left out, by their normalized text. */
    omit: z.array(z.string().max(400)).max(40).default([]),
  }),
  z.object({
    kind: z.literal("custom"),
    id: z.string().min(1).max(40),
    title: z.string().trim().min(1).max(60),
    text: z.string().max(MAX_CUSTOM_CHARS),
  }),
]);

export type LivePanel = z.infer<typeof panelSchema>;

export const liveLayoutSchema = z
  .object({ columns: z.array(z.array(panelSchema).max(MAX_LIVE_PANELS)).length(LIVE_COLUMNS) })
  .superRefine((v, ctx) => {
    const seen = new Set<string>();
    let count = 0;
    for (const p of v.columns.flat()) {
      count += 1;
      const id = panelId(p);
      if (seen.has(id)) ctx.addIssue({ code: "custom", message: "A panel can be on the Live view once." });
      seen.add(id);
    }
    if (count > MAX_LIVE_PANELS) ctx.addIssue({ code: "custom", message: `The Live view holds up to ${MAX_LIVE_PANELS} panels.` });
  });

export type LiveLayout = z.infer<typeof liveLayoutSchema>;

export function panelId(p: LivePanel): string {
  return p.kind === "custom" ? `custom:${p.id}` : `${p.kind}:${p.key}`;
}

/** One block of what the app knows about the interview, ready to place on the Live view. */
export interface LiveBlock {
  key: string;
  title: string;
  /** Where it comes from, for the builder: "Cheat sheet" or "This interview". */
  from: string;
  /** "lead" shows as one large paragraph; "risk" is tinted as a warning. */
  style: "lead" | "risk" | "list";
  lines: { label: string; text: string }[];
}

export const lineKey = (l: { label: string; text: string }) =>
  `${l.label} ${l.text}`
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 400);

/** The view the app suggests: what the Live view showed before it could be built. */
export function suggestedLiveLayout(blocks: readonly LiveBlock[]): LiveLayout {
  const has = (key: string) => blocks.some((b) => b.key === key && b.lines.length > 0);
  const data = (key: string): LivePanel[] => (has(key) || key === "intro" ? [{ kind: "data", key, omit: [] }] : []);
  return {
    columns: [
      [...data("intro"), ...data("lead"), ...data("risks")],
      [{ kind: "tool", key: "stories" }],
      [
        { kind: "tool", key: "ask" },
        { kind: "tool", key: "notes" },
      ],
    ],
  };
}

export type ResolvedPanel =
  | { id: string; kind: "tool"; key: LiveTool; title: string }
  | { id: string; kind: "data"; key: string; title: string; style: LiveBlock["style"]; lines: { label: string; text: string }[]; missing: boolean }
  | { id: string; kind: "custom"; title: string; text: string };

/**
 * The layout with each panel's content filled in. A data panel whose block has
 * gone (the cheat sheet was rebuilt without that section) is dropped from the
 * view; the builder still lists it as missing so the user can remove it.
 */
export function resolveLiveLayout(layout: LiveLayout, blocks: readonly LiveBlock[], opts: { keepMissing?: boolean } = {}): ResolvedPanel[][] {
  const byKey = new Map(blocks.map((b) => [b.key, b]));
  return layout.columns.map((col) =>
    col.flatMap((p): ResolvedPanel[] => {
      const id = panelId(p);
      if (p.kind === "tool") return [{ id, kind: "tool", key: p.key, title: LIVE_TOOLS[p.key] }];
      if (p.kind === "custom") return [{ id, kind: "custom", title: p.title, text: p.text }];
      const block = byKey.get(p.key);
      if (!block) return opts.keepMissing ? [{ id, kind: "data", key: p.key, title: p.key, style: "list", lines: [], missing: true }] : [];
      const omit = new Set(p.omit);
      return [{ id, kind: "data", key: p.key, title: block.title, style: block.style, lines: block.lines.filter((l) => !omit.has(lineKey(l))), missing: false }];
    }),
  );
}
