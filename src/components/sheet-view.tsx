import type { CheatSheetContent, SheetItem, SheetSource } from "@/lib/db/schema";
import { sheetColumns } from "@/lib/cheatsheet/layout";
import { FLAG_LABELS, OTHER_SECTION, planTitle, type SectionDef, sectionTitle } from "@/lib/cheatsheet/model";

/*
 * The printed cheat sheet: a title block with the 20-second intro, three
 * columns, a full-width band, and numbered sources. Everything is plain text
 * from the database, rendered by React (never as HTML), and the print styles
 * fit it to one landscape letter page.
 */

export const SHEET_CSS = `
.cs{--cs-ink:#16233A;--cs-muted:#56657A;--cs-rule:#D6DDE5;--cs-allow:#2B7A57;--cs-allow-soft:#E6F2EC;--cs-deny:#A8392F;--cs-deny-soft:#F7E9E7;--cs-steel:#2F5B8A;--cs-steel-soft:#E8EFF7;--cs-warn:#8A5A00;--cs-warn-soft:#FBF0DA;
  background:#fff;color:var(--cs-ink);border:1px solid var(--cs-rule);border-radius:8px;padding:22px 26px 16px;font-size:13px;line-height:1.4}
.cs h1,.cs h2,.cs h3{margin:0;line-height:1.15;color:var(--cs-ink)}
.cs-head{display:grid;grid-template-columns:minmax(220px,1fr) 2.2fr;gap:22px;padding-bottom:12px;border-bottom:2px solid var(--cs-ink)}
.cs-title h1{font-size:28px;font-weight:800;letter-spacing:-.2px}
.cs-title p{margin:4px 0 0;color:var(--cs-muted)}
.cs-pills{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
.cs-pill{font-size:11.5px;font-weight:700;padding:2px 8px;border-radius:999px;background:var(--cs-steel-soft);color:var(--cs-steel)}
.cs-intro{border-left:5px solid var(--cs-allow);background:var(--cs-allow-soft);padding:10px 14px;border-radius:0 6px 6px 0}
.cs-intro h2{font-size:14px;color:var(--cs-allow);margin-bottom:4px}
.cs-intro p{margin:0;font-size:14.5px;line-height:1.45}
.cs-intro .cs-lead{margin-top:6px;font-size:12.5px}
.cs-intro .cs-lead b{color:var(--cs-allow)}
.cs-intro .cs-lead ol{margin:1px 0 0;padding-left:18px}
.cs-intro .cs-lead li{margin:1px 0}
.cs-cols{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:0 22px;margin-top:12px}
.cs-cols-2{grid-template-columns:repeat(2,minmax(0,1fr))}.cs-cols-1{grid-template-columns:minmax(0,1fr)}
.cs-col{display:flex;flex-direction:column;gap:12px;min-width:0}
.cs section h2{font-size:15.5px;font-weight:800;padding-bottom:3px;border-bottom:1px solid var(--cs-rule);margin-bottom:5px}
.cs ul{margin:0;padding-left:16px}
.cs li{margin:2px 0}
.cs dl{display:grid;grid-template-columns:auto 1fr;gap:2px 10px;margin:0}
.cs dt{color:var(--cs-muted);white-space:nowrap;max-width:11em;overflow:hidden;text-overflow:ellipsis}
.cs dd{margin:0}
.cs-terms dt{color:var(--cs-steel);font-weight:700}
.cs-risk{border:1px solid var(--cs-rule);border-left:4px solid var(--cs-deny);padding:5px 9px;border-radius:0 5px 5px 0;margin:4px 0}
.cs-risk strong{color:var(--cs-deny)}
.cs-story h3{font-size:13px;color:var(--cs-steel);margin:5px 0 1px}
.cs-story p{margin:0}
.cs-qa li b{color:var(--cs-steel)}
.cs-band{margin-top:10px;padding-top:6px;border-top:2px solid var(--cs-ink)}
.cs-band-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:0 14px}
.cs-band section+section{margin-top:6px}
.cs-band-grid h3{font-size:13px;color:var(--cs-steel);margin-bottom:2px}
.cs-maps{margin-top:6px;background:var(--cs-allow-soft);border-radius:5px;padding:4px 9px}
.cs-maps b{color:var(--cs-allow)}
.cs-tag{display:inline-block;max-width:100%;margin-left:4px;padding:0 5px;border-radius:3px;font-size:.82em;font-weight:700;overflow-wrap:anywhere}
.cs-tag-fill_in{background:var(--cs-steel-soft);color:var(--cs-steel)}
.cs-tag-unverified{background:var(--cs-warn-soft);color:var(--cs-warn)}
.cs-tag-unsourced{background:var(--cs-deny-soft);color:var(--cs-deny)}
.cs-tag-estimate,.cs-tag-inferred{background:#EEF0F3;color:var(--cs-muted)}
.cs-tag-unconfirmed{background:var(--cs-warn-soft);color:var(--cs-warn)}
.cs sup{font-size:.7em;color:var(--cs-muted);margin-left:1px}
.cs-foot{margin-top:10px;padding-top:5px;border-top:1px solid var(--cs-rule);color:var(--cs-muted);font-size:11px}
.cs-foot ol{display:inline;padding:0;margin:0;list-style:none}
.cs-foot li{display:inline;margin-right:8px}
.cs-foot a{color:inherit}
@media screen and (max-width:900px){.cs-head{grid-template-columns:1fr}.cs-cols{grid-template-columns:1fr;gap:12px}.cs-band-grid{grid-template-columns:1fr}}
@media print{
  @page{size:letter landscape;margin:.3in}
  body *{visibility:hidden}
  .cs,.cs *{visibility:visible}
  .cs{position:absolute;left:0;top:0;width:100%;border:0;border-radius:0;padding:0;font-size:8.4px;line-height:1.3;-webkit-print-color-adjust:exact;print-color-adjust:exact}
  .cs-head{gap:14px;padding-bottom:6px}
  .cs-title h1{font-size:20px}
  .cs-title p,.cs-pill{font-size:8.5px}
  .cs-intro{padding:5px 9px}
  .cs-intro h2{font-size:10.5px}
  .cs-intro p{font-size:10px}
  .cs-intro .cs-lead{font-size:8.6px;margin-top:3px}
  .cs-cols{gap:0 13px;margin-top:6px}
  .cs-col{gap:5px}
  .cs section h2{font-size:11.5px;margin-bottom:2px}
  .cs li{margin:1px 0}
  .cs-risk{padding:3px 6px;margin:2px 0}
  .cs-band{margin-top:5px;padding-top:3px}
  .cs-band-grid h3,.cs-story h3{font-size:9.5px}
  .cs-story h3{margin:3px 0 0}
  .cs-foot{font-size:7.2px;margin-top:5px;padding-top:3px}
  .cs a{text-decoration:none}
}`;

/** The sheet's look without its print rules, for a page that shows a sheet beside other things. */
export const SHEET_SCREEN_CSS = SHEET_CSS.slice(0, SHEET_CSS.indexOf("@media print"));

function Marks({ it, sources }: { it: SheetItem; sources: readonly SheetSource[] }) {
  return (
    <>
      {it.sources.map((n) => (sources[n] ? <sup key={n}>{n + 1}</sup> : null))}
      {it.flag ? (
        <span className={`cs-tag cs-tag-${it.flag}`} title={it.flag === "fill_in" && it.note ? `Fill in: ${it.note}` : FLAG_LABELS[it.flag]}>
          {it.flag === "fill_in" && it.note ? `fill in: ${it.note}` : FLAG_LABELS[it.flag]}
        </span>
      ) : null}
    </>
  );
}

/** The view adds its own quote marks, so drop any the text already carries. */
function unquote(text: string): string {
  return text.replace(/^["“”'‘’]+/, "").replace(/["“”'‘’]+$/, "");
}

function Section({ def, items, sources, title }: { def: SectionDef; items: readonly SheetItem[]; sources: readonly SheetSource[]; title?: string }) {
  if (!items.length) return null;
  let body;
  if (def.key === "risks") {
    body = items.map((it, i) => (
      <div key={i} className="cs-risk">
        {it.label ? <strong>{it.label}. </strong> : null}
        {it.text}
        <Marks it={it} sources={sources} />
      </div>
    ));
  } else if (def.key === "stories") {
    body = items.map((it, i) => (
      <div key={i} className="cs-story">
        <h3>
          {i + 1} · {it.label || "Story"}
        </h3>
        <p>
          {it.text}
          <Marks it={it} sources={sources} />
        </p>
      </div>
    ));
  } else if (def.label && def.key !== "expected" && items.some((it) => it.label)) {
    body = (
      <dl className={def.key === "terms" || def.key === "language" ? "cs-terms" : undefined}>
        {items.map((it, i) => (
          <div key={i} className="contents">
            <dt>{it.label}</dt>
            <dd>
              {it.text}
              <Marks it={it} sources={sources} />
            </dd>
          </div>
        ))}
      </dl>
    );
  } else {
    body = (
      <ul className={def.key === "expected" ? "cs-qa" : undefined}>
        {items.map((it, i) => (
          <li key={i}>
            {it.label ? <b>{it.label} </b> : null}
            {it.text}
            <Marks it={it} sources={sources} />
          </li>
        ))}
      </ul>
    );
  }
  return (
    <section>
      <h2>{title ?? def.title}</h2>
      {body}
    </section>
  );
}

/** A full-width strip of up to four labeled blocks side by side. */
function BandGrid({ title, items, sources }: { title: string; items: readonly SheetItem[]; sources: readonly SheetSource[] }) {
  if (!items.length) return null;
  return (
    <section>
      <h2>{title}</h2>
      <div className="cs-band-grid">
        {items.map((it, i) => (
          <div key={i}>
            {it.label ? <h3>{it.label}</h3> : null}
            <p style={{ margin: 0 }}>
              {it.text}
              <Marks it={it} sources={sources} />
            </p>
          </div>
        ))}
      </div>
    </section>
  );
}

export function SheetView({
  title,
  logistics,
  extra,
  content,
  sources,
  asOf,
}: {
  /** Company name, or the job title when there is no company. */
  title: string;
  /** "Recruiter screen · Tue Dec 15, 1:30 PM · with Dana Lee (Recruiter)". */
  logistics: string;
  /** A second line from the app's own records: format, length, office, posted pay range. Never from Claude. */
  extra?: string | null;
  content: CheatSheetContent;
  sources: readonly SheetSource[];
  /** "Research as of Dec 13, 2026", or null. */
  asOf: string | null;
}) {
  const s = content.sections;
  const intro = s.intro ?? [];
  const lead = s.lead ?? [];
  const basics = s.basics ?? [];
  const plan = s.plan ?? [];
  const maps = s.maps ?? [];
  const other = s.other ?? [];
  // Three columns even when a home column is empty: the sections with lines are spread across them.
  const columns = sheetColumns(content);
  return (
    <article className="cs" aria-label="Cheat sheet">
      <header className="cs-head">
        <div className="cs-title">
          <h1>{content.person ? `${title} · ${content.person}` : title}</h1>
          <p>{logistics}</p>
          {extra ? <p>{extra}</p> : null}
          {content.headline ? <p>{content.headline}</p> : null}
          {content.pills.length ? (
            <div className="cs-pills">
              {content.pills.map((p, i) => (
                <span key={i} className="cs-pill">
                  {p}
                </span>
              ))}
            </div>
          ) : null}
        </div>
        <div className="cs-intro">
          <h2>Tell me about yourself (20 seconds)</h2>
          {intro.length ? (
            <p>
              “
              {intro.map((it, i) => (
                <span key={i}>
                  {i ? " " : ""}
                  {unquote(it.text)}
                  <Marks it={it} sources={sources} />
                </span>
              ))}
              ”
            </p>
          ) : (
            <p className="text-muted">Not written yet.</p>
          )}
          {lead.length ? (
            <div className="cs-lead">
              <b>Lead with</b>
              <ol>
                {lead.slice(0, 3).map((it, i) => (
                  <li key={i}>
                    {it.text}
                    <Marks it={it} sources={sources} />
                  </li>
                ))}
              </ol>
            </div>
          ) : null}
        </div>
      </header>

      <div className={`cs-cols cs-cols-${columns.length}`}>
        {columns.map((defs, n) => (
          <div key={n} className="cs-col">
            {defs.map((def) => (
              <Section key={def.key} def={def} items={s[def.key] ?? []} sources={sources} title={def.key === "people" && content.person ? `Who ${content.person.split(/\s+/)[0]} is` : sectionTitle(def, content)} />
            ))}
          </div>
        ))}
      </div>

      {basics.length || plan.length || maps.length || other.length ? (
        <div className="cs-band">
          <BandGrid title="Industry basics" items={basics} sources={sources} />
          <BandGrid title={planTitle(content)} items={plan} sources={sources} />
          {maps.map((it, i) => (
            <p key={i} className="cs-maps">
              <b>Maps to you: </b>
              {it.text}
              <Marks it={it} sources={sources} />
            </p>
          ))}
          {other.length ? <Section def={OTHER_SECTION} items={other} sources={sources} /> : null}
        </div>
      ) : null}

      <footer className="cs-foot">
        {content.imported?.shortened ? "Shortened by AI from a longer file. " : ""}
        {asOf ? `${asOf}. ` : ""}
        {sources.length ? (
          <>
            Sources:{" "}
            <ol>
              {sources.map((src, i) => (
                <li key={i}>
                  {i + 1}.{" "}
                  <a href={src.url} target="_blank" rel="noreferrer noopener">
                    {src.title}
                  </a>{" "}
                </li>
              ))}
            </ol>
          </>
        ) : (
          "No web sources."
        )}
      </footer>
    </article>
  );
}
