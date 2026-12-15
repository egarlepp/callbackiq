import { unzipSync, zipSync } from "fflate";
import { csvRecords } from "./csv";

/*
 * LinkedIn's "Get a copy of your data" export is a ZIP of CSV files. Only the
 * profile files below are read: messages, connections, ads and every other
 * entry are skipped by the unzip filter and never decompressed, stored or sent
 * anywhere. Nothing is written to disk from the ZIP, so entry paths are only
 * compared by name, never joined to a directory.
 */

/** Profile files we read, by lower-case file name. */
const WANTED = new Map(
  [
    "Profile.csv",
    "Profile Summary.csv",
    "Positions.csv",
    "Education.csv",
    "Skills.csv",
    "Certifications.csv",
    "Honors.csv",
    "Projects.csv",
    "Languages.csv",
    "Volunteering.csv",
    "Recommendations_Received.csv",
  ].map((n) => [n.toLowerCase(), n] as const),
);
/** Guards against zip bombs: the profile files are a few hundred KB at most. */
const MAX_UNCOMPRESSED_BYTES = 20 * 1024 * 1024;
const MAX_FILE_BYTES = 5 * 1024 * 1024;
/** A real export has well under a thousand entries. */
const MAX_ENTRIES = 20_000;
/** Profile files sit at the top of the export or one folder down. */
const MAX_DEPTH = 2;

export class LinkedInExportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LinkedInExportError";
  }
}

export interface LinkedInPosition {
  company: string;
  title: string;
  description: string;
  location: string;
  startedOn: string;
  finishedOn: string;
}

export interface LinkedInRecommendation {
  author: string;
  jobTitle: string;
  company: string;
  text: string;
  date: string;
}

export interface LinkedInProfile {
  headline: string;
  summary: string;
  positions: LinkedInPosition[];
  education: { school: string; degree: string; start: string; end: string }[];
  certifications: { name: string; authority: string; startedOn: string }[];
  skills: string[];
  languages: { name: string; proficiency: string }[];
  honors: { title: string; issuedOn: string; description: string }[];
  projects: { title: string; startedOn: string; finishedOn: string; description: string }[];
  volunteering: { organization: string; role: string; startedOn: string; finishedOn: string }[];
  recommendations: LinkedInRecommendation[];
  /** The profile files found, by their canonical names. */
  filesRead: string[];
}

/** The entry's canonical file name if it is one of the profile files we read, else null. */
function wantedName(entryName: string): string | null {
  const parts = entryName.replace(/\\/g, "/").split("/").filter(Boolean);
  if (parts.length === 0 || parts.length > MAX_DEPTH || parts.includes("..")) return null;
  return WANTED.get((parts.at(-1) ?? "").toLowerCase()) ?? null;
}

/** Unzips only the profile files, enforcing size and entry limits. Returns canonical name to raw bytes. */
function readProfileFiles(zip: Uint8Array): Map<string, Uint8Array> {
  let total = 0;
  let entries = 0;
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(zip, {
      filter: (f) => {
        entries += 1;
        if (entries > MAX_ENTRIES) throw new LinkedInExportError("That ZIP has too many files to be a LinkedIn export");
        if (!wantedName(f.name)) return false;
        if (f.originalSize > MAX_FILE_BYTES) throw new LinkedInExportError("A profile file in the export is too large");
        total += f.originalSize;
        if (total > MAX_UNCOMPRESSED_BYTES) throw new LinkedInExportError("The export's profile files are too large");
        return true;
      },
    });
  } catch (err) {
    if (err instanceof LinkedInExportError) throw err;
    throw new LinkedInExportError("That file is not a readable ZIP");
  }
  const out = new Map<string, Uint8Array>();
  for (const [name, data] of Object.entries(files)) {
    const canonical = wantedName(name);
    // A declared size can lie; check what was actually inflated too.
    if (data.byteLength > MAX_FILE_BYTES) throw new LinkedInExportError("A profile file in the export is too large");
    // Keep the shallowest copy if a name appears twice.
    if (canonical && !out.has(canonical)) out.set(canonical, data);
  }
  return out;
}

const cell = (r: Record<string, string>, ...keys: string[]) => {
  for (const k of keys) {
    const v = r[k]?.trim();
    if (v) return v;
  }
  return "";
};

/** Reads the profile files of a LinkedIn data export into plain records. */
export function readLinkedInExport(zip: Uint8Array): LinkedInProfile {
  const raw = readProfileFiles(zip);
  if (!raw.has("Positions.csv") && !raw.has("Profile.csv")) {
    throw new LinkedInExportError("No Profile.csv or Positions.csv found. Use the ZIP from LinkedIn's \"Get a copy of your data\".");
  }
  const decoder = new TextDecoder("utf-8");
  const records = (name: string) => {
    const data = raw.get(name);
    return data ? csvRecords(decoder.decode(data)) : [];
  };

  const profileRow = records("Profile.csv")[0] ?? {};
  const summaryRows = records("Profile Summary.csv").map((r) => cell(r, "Profile Summary", "Summary"));
  return {
    headline: cell(profileRow, "Headline"),
    summary: cell(profileRow, "Summary") || summaryRows.filter(Boolean).join("\n\n"),
    positions: records("Positions.csv")
      .map((p) => ({
        company: cell(p, "Company Name"),
        title: cell(p, "Title"),
        description: cell(p, "Description"),
        location: cell(p, "Location"),
        startedOn: cell(p, "Started On"),
        finishedOn: cell(p, "Finished On"),
      }))
      .filter((p) => p.company || p.title),
    education: records("Education.csv")
      .map((e) => ({ school: cell(e, "School Name"), degree: cell(e, "Degree Name"), start: cell(e, "Start Date"), end: cell(e, "End Date") }))
      .filter((e) => e.school || e.degree),
    certifications: records("Certifications.csv")
      .map((c) => ({ name: cell(c, "Name"), authority: cell(c, "Authority"), startedOn: cell(c, "Started On") }))
      .filter((c) => c.name),
    skills: [...new Set(records("Skills.csv").map((s) => cell(s, "Name")).filter(Boolean))],
    languages: records("Languages.csv")
      .map((l) => ({ name: cell(l, "Name"), proficiency: cell(l, "Proficiency") }))
      .filter((l) => l.name),
    honors: records("Honors.csv")
      .map((h) => ({ title: cell(h, "Title"), issuedOn: cell(h, "Issued On"), description: cell(h, "Description") }))
      .filter((h) => h.title),
    projects: records("Projects.csv")
      .map((p) => ({
        title: cell(p, "Title", "Name"),
        startedOn: cell(p, "Started On", "Start Date"),
        finishedOn: cell(p, "Finished On", "End Date"),
        description: cell(p, "Description"),
      }))
      .filter((p) => p.title),
    volunteering: records("Volunteering.csv")
      .map((v) => ({
        organization: cell(v, "Company Name", "Organization"),
        role: cell(v, "Role", "Title", "Position"),
        startedOn: cell(v, "Started On", "Start Date"),
        finishedOn: cell(v, "Finished On", "End Date"),
      }))
      .filter((v) => v.organization),
    recommendations: records("Recommendations_Received.csv")
      // Hidden recommendations are ones you chose not to show on your profile.
      .filter((r) => !cell(r, "Status") || cell(r, "Status").toUpperCase() === "VISIBLE")
      .map((r) => ({
        author: [cell(r, "First Name"), cell(r, "Last Name")].filter(Boolean).join(" "),
        jobTitle: cell(r, "Job Title"),
        company: cell(r, "Company"),
        text: cell(r, "Text"),
        date: cell(r, "Creation Date"),
      }))
      .filter((r) => r.text && r.author),
    filesRead: [...raw.keys()].sort(),
  };
}

/** A new ZIP holding only the profile files, so the rest of the export is never stored. */
export function profileFilesOnly(zip: Uint8Array): Uint8Array {
  const raw = readProfileFiles(zip);
  return zipSync(Object.fromEntries(raw));
}

const join = (parts: (string | undefined)[], sep = " · ") => parts.filter((p) => p && p.trim()).join(sep);

/** The profile as Markdown, kept as the source document's readable text. */
export function linkedInProfileToMarkdown(p: LinkedInProfile): string {
  const sections: string[] = ["# LinkedIn profile export"];
  if (p.headline) sections.push(p.headline);
  if (p.summary) sections.push(`## About\n${p.summary}`);
  if (p.positions.length) {
    sections.push("## Experience");
    for (const x of p.positions) {
      sections.push(
        `### ${join([x.title, x.company], " at ")}\n${join([x.startedOn, x.finishedOn || "present"], " to ")}${x.location ? ` · ${x.location}` : ""}${x.description ? `\n${x.description}` : ""}`,
      );
    }
  }
  if (p.education.length) {
    sections.push("## Education");
    for (const e of p.education) sections.push(`- ${join([e.degree, e.school, join([e.start, e.end], " to ")])}`);
  }
  if (p.certifications.length) {
    sections.push("## Certifications");
    for (const c of p.certifications) sections.push(`- ${join([c.name, c.authority, c.startedOn])}`);
  }
  if (p.honors.length) sections.push(`## Honors\n${p.honors.map((h) => `- ${join([h.title, h.issuedOn, h.description])}`).join("\n")}`);
  if (p.projects.length) sections.push(`## Projects\n${p.projects.map((x) => `- ${join([x.title, x.startedOn, x.description])}`).join("\n")}`);
  if (p.volunteering.length) sections.push(`## Volunteering\n${p.volunteering.map((v) => `- ${join([v.role, v.organization])}`).join("\n")}`);
  if (p.languages.length) sections.push(`## Languages\n${p.languages.map((l) => join([l.name, l.proficiency])).join(", ")}`);
  if (p.skills.length) sections.push(`## Skills\n${p.skills.join(", ")}`);
  if (p.recommendations.length) {
    sections.push(`## Recommendations received\n${p.recommendations.map((r) => `> ${r.text}\n> — ${join([r.author, r.jobTitle, r.company], ", ")}`).join("\n\n")}`);
  }
  return sections.join("\n\n");
}

/** Turns the export into Markdown that fact extraction can read like a CV. */
export function linkedInToMarkdown(zip: Uint8Array): string {
  return linkedInProfileToMarkdown(readLinkedInExport(zip));
}
