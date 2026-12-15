import type { ReactNode } from "react";

/*
 * Renders the small Markdown subset Claude writes for briefs: "##"/"###"
 * headings, "-"/"*" and numbered lists, paragraphs, **bold** and [links](url).
 * Everything becomes React text nodes, never HTML, because the content comes
 * from web search results. Links must be http(s) and open in a new tab.
 */

function safeHref(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
}

/** Inline formatting: **bold** and [text](url). Anything else is plain text. */
export function inline(text: string, keyPrefix = "i"): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\*\*([^*]+)\*\*|\[([^\]]+)\]\(([^)\s]+)\)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let n = 0;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1] !== undefined) {
      out.push(<strong key={`${keyPrefix}-${n++}`} className="font-bold text-ink">{m[1]}</strong>);
    } else {
      const href = safeHref(m[3] ?? "");
      out.push(
        href ? (
          <a key={`${keyPrefix}-${n++}`} href={href} target="_blank" rel="noopener noreferrer nofollow" className="text-accent-text underline">
            {m[2]}
          </a>
        ) : (
          m[2]
        ),
      );
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

type Block = { kind: "h2" | "h3" | "p"; text: string } | { kind: "ul" | "ol"; items: string[] };

export function parseBlocks(markdown: string): Block[] {
  const blocks: Block[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) blocks.push({ kind: "p", text: para.join(" ") });
    para = [];
  };
  for (const raw of markdown.replace(/\r\n/g, "\n").split("\n")) {
    const line = raw.trim();
    if (!line) {
      flush();
      continue;
    }
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    const bullet = /^[-*•]\s+(.*)$/.exec(line);
    const numbered = /^\d+[.)]\s+(.*)$/.exec(line);
    if (heading) {
      flush();
      blocks.push({ kind: (heading[1]?.length ?? 2) <= 2 ? "h2" : "h3", text: heading[2] ?? "" });
    } else if (bullet || numbered) {
      flush();
      const kind = bullet ? "ul" : "ol";
      const text = (bullet ?? numbered)?.[1] ?? "";
      const prev = blocks.at(-1);
      if (prev && prev.kind === kind) prev.items.push(text);
      else blocks.push({ kind, items: [text] });
    } else {
      para.push(line);
    }
  }
  flush();
  return blocks;
}

export function PlainMarkdown({ markdown }: { markdown: string }) {
  return (
    <div className="space-y-3 text-sm leading-relaxed">
      {parseBlocks(markdown).map((b, i) => {
        switch (b.kind) {
          case "h2":
            return <h2 key={i} className="pt-3 text-lg font-bold text-ink">{inline(b.text, `h${i}`)}</h2>;
          case "h3":
            return <h3 key={i} className="pt-2 font-bold text-ink">{inline(b.text, `h${i}`)}</h3>;
          case "ul":
            return <ul key={i} className="list-disc space-y-1 pl-5">{b.items.map((t, j) => <li key={j}>{inline(t, `${i}-${j}`)}</li>)}</ul>;
          case "ol":
            return <ol key={i} className="list-decimal space-y-1 pl-5">{b.items.map((t, j) => <li key={j}>{inline(t, `${i}-${j}`)}</li>)}</ol>;
          default:
            return <p key={i}>{inline(b.text, `p${i}`)}</p>;
        }
      })}
    </div>
  );
}
