import type { ReactNode } from "react";
import type { PostingBlock, PostingPiece } from "@/lib/jobs/posting";

/*
 * Draws a job description's Markdown: headings, paragraphs, nested lists,
 * tables, bold, italics and links. Everything is React text, never HTML.
 * `renderHit` draws a piece that is evidence for a competency (Job Fit's
 * side-by-side view makes it a button); without it evidence is plain text.
 */

const HEADING_CLASS = ["", "text-xl font-extrabold", "text-lg font-bold", "text-base font-bold", "text-sm font-bold uppercase tracking-wide text-muted"];

function piece(p: PostingPiece, key: string): ReactNode {
  let node: ReactNode = p.text;
  if (p.italic) node = <em key={`${key}-i`}>{node}</em>;
  if (p.bold) node = <strong key={`${key}-b`} className="font-bold text-ink">{node}</strong>;
  if (p.href)
    node = (
      <a key={`${key}-a`} href={p.href} target="_blank" rel="noopener noreferrer nofollow" className="text-accent-text underline">
        {node}
      </a>
    );
  return <span key={key}>{node}</span>;
}

function Pieces({ pieces, prefix, renderHit }: { pieces: PostingPiece[]; prefix: string; renderHit?: (p: PostingPiece, node: ReactNode, key: string) => ReactNode }) {
  return (
    <>
      {pieces.map((p, i) => {
        const key = `${prefix}-${i}`;
        const node = piece(p, key);
        return p.competency !== undefined && renderHit ? renderHit(p, node, key) : node;
      })}
    </>
  );
}

export function PostingView({
  blocks,
  renderHit,
  className = "",
}: {
  blocks: PostingBlock[];
  renderHit?: (p: PostingPiece, node: ReactNode, key: string) => ReactNode;
  className?: string;
}) {
  return (
    <div className={`space-y-3 text-sm leading-7 ${className}`}>
      {blocks.map((b, i) => {
        const prefix = `b${i}`;
        switch (b.kind) {
          case "heading": {
            const level = Math.min(Math.max(b.level, 1), 4);
            const cls = `${HEADING_CLASS[level]} text-ink ${i ? "pt-3" : ""}`;
            const inner = <Pieces pieces={b.pieces} prefix={prefix} renderHit={renderHit} />;
            if (level === 1) return <h3 key={i} className={cls}>{inner}</h3>;
            if (level === 2) return <h4 key={i} className={cls}>{inner}</h4>;
            return <h5 key={i} className={cls}>{inner}</h5>;
          }
          case "list": {
            const items = b.items.map((it, j) => (
              <li key={j} style={it.level ? { marginLeft: `${it.level * 1.25}rem` } : undefined} className={it.level ? (b.ordered ? "list-[lower-alpha]" : "list-[circle]") : ""}>
                <Pieces pieces={it.pieces} prefix={`${prefix}-${j}`} renderHit={renderHit} />
              </li>
            ));
            return b.ordered ? (
              <ol key={i} start={b.start} className="list-decimal space-y-1 pl-5">
                {items}
              </ol>
            ) : (
              <ul key={i} className="list-disc space-y-1 pl-5">
                {items}
              </ul>
            );
          }
          case "table":
            return (
              <div key={i} className="relative overflow-x-auto">
                <table className="w-full border-collapse text-left text-sm">
                  <tbody>
                    {b.rows.map((row, r) => (
                      <tr key={r} className="border-b border-line">
                        {row.map((c, k) =>
                          r === 0 ? (
                            <th key={k} className="px-2 py-1.5 align-top">
                              <Pieces pieces={c} prefix={`${prefix}-${r}-${k}`} renderHit={renderHit} />
                            </th>
                          ) : (
                            <td key={k} className="px-2 py-1.5 align-top">
                              <Pieces pieces={c} prefix={`${prefix}-${r}-${k}`} renderHit={renderHit} />
                            </td>
                          ),
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          case "rule":
            return <hr key={i} className="border-line" />;
          default:
            return (
              <p key={i} className="whitespace-pre-line">
                <Pieces pieces={b.pieces} prefix={prefix} renderHit={renderHit} />
              </p>
            );
        }
      })}
    </div>
  );
}
