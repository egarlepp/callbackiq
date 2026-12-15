import { z } from "zod";
import { defaultWebFetcher, SafeFetchError, type WebFetcher } from "./safe-fetch";

/*
 * Reads the user's public GitHub profile and portfolio page into plain
 * Markdown for fact extraction. Only public data, no sign-in:
 *  - GitHub: the public REST API (profile, own non-fork repositories, the
 *    profile README and the READMEs of the top few repositories). That is at
 *    most 7 requests, well inside GitHub's 60 an hour for anonymous callers.
 *    Pinned repositories need a signed-in API, so "top" means most stars, then
 *    most recently pushed.
 *  - Portfolio: the one page at the address given. Links are not followed.
 * Everything read here is untrusted page content; the extraction prompt treats
 * it as data.
 */

/** The most text kept from one import, before it goes to Claude. */
export const MAX_WEB_TEXT = 40_000;
const README_CHARS = 4_000;
const TOP_REPOS = 8;
const README_REPOS = 4;

export class WebProfileError extends Error {
  constructor(
    readonly code: "NOT_FOUND" | "RATE_LIMITED" | "UNREACHABLE" | "EMPTY",
    message: string,
  ) {
    super(message);
  }
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", mdash: "—", ndash: "–", hellip: "…", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", copy: "©" };

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1]?.toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : "";
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** A page's readable text: title, description, headings and paragraphs, link targets kept. Scripts, styles and markup are dropped. */
export function htmlToText(html: string): string {
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]?.trim();
  const description =
    /<meta[^>]+name=["']description["'][^>]*content=["']([^"']*)["']/i.exec(html)?.[1] ??
    /<meta[^>]+content=["']([^"']*)["'][^>]*name=["']description["']/i.exec(html)?.[1];
  let body = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|template|head|iframe|canvas)\b[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<h([1-6])[^>]*>/gi, (_m, n: string) => `\n\n${"#".repeat(Math.min(Number(n) + 1, 6))} `)
    .replace(/<\/h[1-6]>/gi, "\n")
    .replace(/<li[^>]*>/gi, "\n- ")
    .replace(/<a\b[^>]*href=["'](https?:\/\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, text: string) => {
      const t = text.replace(/<[^>]+>/g, " ").trim();
      return t && !t.includes(href) ? `${t} (${href})` : href;
    })
    .replace(/<(br|hr)\b[^>]*>/gi, "\n")
    .replace(/<\/(p|div|section|article|header|footer|main|ul|ol|tr|table|blockquote|figure)>/gi, "\n\n")
    .replace(/<[^>]+>/g, " ");
  body = decodeEntities(body)
    .split("\n")
    .map((l) => l.replace(/[ \t\f\v\u00a0]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const head = [title ? `# ${decodeEntities(title)}` : "", description ? `> ${decodeEntities(description).trim()}` : ""].filter(Boolean).join("\n\n");
  return [head, body].filter(Boolean).join("\n\n");
}

const clip = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, max).trimEnd()}\n…(cut)`);

function rethrow(err: unknown, what: string): never {
  if (err instanceof SafeFetchError) {
    if (err.code === "HTTP_STATUS" && err.status === 404) throw new WebProfileError("NOT_FOUND", `${what} was not found`);
    if (err.code === "HTTP_STATUS" && (err.status === 403 || err.status === 429)) {
      throw new WebProfileError("RATE_LIMITED", "GitHub is limiting anonymous requests right now. Try again in an hour.");
    }
    throw new WebProfileError("UNREACHABLE", err.message);
  }
  throw err;
}

// ── Portfolio ────────────────────────────────────────────────────────────────

export async function readPortfolio(url: string, fetcher: WebFetcher = defaultWebFetcher): Promise<string> {
  let page;
  try {
    page = await fetcher(url);
  } catch (err) {
    rethrow(err, "That page");
  }
  const text = page.contentType.includes("html") || /^\s*</.test(page.body) ? htmlToText(page.body) : page.body.trim();
  if (text.length < 40) throw new WebProfileError("EMPTY", "That page has almost no readable text (sites that draw everything with JavaScript can't be read)");
  return clip(`# Portfolio: ${page.url}\n\n${text}`, MAX_WEB_TEXT);
}

// ── GitHub ───────────────────────────────────────────────────────────────────

const githubUser = z.object({
  login: z.string(),
  name: z.string().nullish(),
  bio: z.string().nullish(),
  company: z.string().nullish(),
  blog: z.string().nullish(),
  location: z.string().nullish(),
  public_repos: z.number().nullish(),
  followers: z.number().nullish(),
  created_at: z.string().nullish(),
});

const githubRepo = z.object({
  name: z.string(),
  description: z.string().nullish(),
  fork: z.boolean().default(false),
  archived: z.boolean().default(false),
  language: z.string().nullish(),
  stargazers_count: z.number().default(0),
  forks_count: z.number().default(0),
  topics: z.array(z.string()).nullish(),
  homepage: z.string().nullish(),
  pushed_at: z.string().nullish(),
  created_at: z.string().nullish(),
});
type GithubRepo = z.infer<typeof githubRepo>;

export interface GithubSnapshot {
  user: z.infer<typeof githubUser>;
  repos: GithubRepo[];
  profileReadme: string | null;
  readmes: Record<string, string>;
}

const API = "https://api.github.com";
const JSON_HEADERS = { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" };

/** The repositories worth reading: own, not forks, most stars first, then most recently pushed. */
export function topRepos(repos: readonly GithubRepo[], login: string): GithubRepo[] {
  return repos
    .filter((r) => !r.fork && r.name.toLowerCase() !== login.toLowerCase())
    .sort((a, b) => b.stargazers_count - a.stargazers_count || (b.pushed_at ?? "").localeCompare(a.pushed_at ?? ""))
    .slice(0, TOP_REPOS);
}

async function readme(login: string, repo: string, fetcher: WebFetcher): Promise<string | null> {
  try {
    const r = await fetcher(`${API}/repos/${encodeURIComponent(login)}/${encodeURIComponent(repo)}/readme`, {
      headers: { accept: "application/vnd.github.raw", "x-github-api-version": "2022-11-28" },
      maxBytes: 512 * 1024,
    });
    return r.body.trim() ? clip(r.body.trim(), README_CHARS) : null;
  } catch (err) {
    if (err instanceof SafeFetchError && err.code === "HTTP_STATUS" && err.status === 404) return null;
    rethrow(err, "A README");
  }
}

export async function fetchGithub(login: string, fetcher: WebFetcher = defaultWebFetcher): Promise<GithubSnapshot> {
  const get = async <T>(path: string, schema: z.ZodType<T>, what: string): Promise<T> => {
    try {
      const r = await fetcher(`${API}${path}`, { headers: JSON_HEADERS });
      return schema.parse(JSON.parse(r.body));
    } catch (err) {
      if (err instanceof z.ZodError || err instanceof SyntaxError) throw new WebProfileError("UNREACHABLE", "GitHub sent an answer this app could not read");
      rethrow(err, what);
    }
  };
  const user = await get(`/users/${encodeURIComponent(login)}`, githubUser, `The GitHub user ${login}`);
  const repos = await get(`/users/${encodeURIComponent(login)}/repos?type=owner&sort=pushed&per_page=100`, z.array(githubRepo), "Their repositories");
  const top = topRepos(repos, login);
  const hasProfileRepo = repos.some((r) => r.name.toLowerCase() === login.toLowerCase());
  const profileReadme = hasProfileRepo ? await readme(login, login, fetcher) : null;
  const readmes: Record<string, string> = {};
  for (const r of top.slice(0, README_REPOS)) {
    const text = await readme(login, r.name, fetcher);
    if (text) readmes[r.name] = text;
  }
  return { user, repos, profileReadme, readmes };
}

/** The snapshot as Markdown, with the numbers counted here rather than left for Claude to add up. */
export function githubToMarkdown(s: GithubSnapshot): string {
  const own = s.repos.filter((r) => !r.fork);
  const languages = new Map<string, number>();
  for (const r of own) if (r.language) languages.set(r.language, (languages.get(r.language) ?? 0) + 1);
  const stars = own.reduce((n, r) => n + r.stargazers_count, 0);
  const lines = [`# GitHub: https://github.com/${s.user.login}`, ""];
  const about = [
    s.user.name ? `Name: ${s.user.name}` : "",
    s.user.bio ? `Bio: ${s.user.bio}` : "",
    s.user.company ? `Company: ${s.user.company}` : "",
    s.user.location ? `Location: ${s.user.location}` : "",
    s.user.blog ? `Website: ${s.user.blog}` : "",
    s.user.created_at ? `On GitHub since: ${s.user.created_at.slice(0, 4)}` : "",
    `Public repositories they own (not forks): ${own.length}; stars across them: ${stars}`,
    languages.size
      ? `Languages across those repositories: ${[...languages].sort((a, b) => b[1] - a[1]).map(([l, n]) => `${l} (${n})`).join(", ")}`
      : "",
  ].filter(Boolean);
  lines.push(...about.map((l) => `- ${l}`));
  if (s.profileReadme) lines.push("", "## Profile README", s.profileReadme);
  const top = topRepos(s.repos, s.user.login);
  if (top.length) {
    lines.push("", "## Top repositories");
    for (const r of top) {
      const meta = [
        r.language,
        `${r.stargazers_count} ${r.stargazers_count === 1 ? "star" : "stars"}`,
        r.forks_count ? `${r.forks_count} forks` : "",
        r.created_at ? `created ${r.created_at.slice(0, 7)}` : "",
        r.pushed_at ? `last pushed ${r.pushed_at.slice(0, 7)}` : "",
        r.archived ? "archived" : "",
      ].filter(Boolean);
      lines.push("", `### ${r.name} (https://github.com/${s.user.login}/${r.name})`, meta.join(" · "));
      if (r.description) lines.push(r.description);
      if (r.topics?.length) lines.push(`Topics: ${r.topics.join(", ")}`);
      if (r.homepage) lines.push(`Homepage: ${r.homepage}`);
      const text = s.readmes[r.name];
      if (text) lines.push("", "README:", text);
    }
  }
  return clip(lines.join("\n"), MAX_WEB_TEXT);
}

export async function readGithub(profileUrl: string, fetcher: WebFetcher = defaultWebFetcher): Promise<{ login: string; markdown: string }> {
  const login = new URL(profileUrl).pathname.split("/").filter(Boolean)[0];
  if (!login) throw new WebProfileError("NOT_FOUND", "Add your GitHub user name first");
  const snap = await fetchGithub(login, fetcher);
  return { login: snap.user.login, markdown: githubToMarkdown(snap) };
}
