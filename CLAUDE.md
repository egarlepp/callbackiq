# CLAUDE.md

Guidance for Claude Code (or any other AI assistant) working in this repository. People should
read [CONTRIBUTING.md](CONTRIBUTING.md); this file repeats the rules an assistant most often
misses.

## What this is

CallbackIQ is a single-user desktop web app for interview practice: Next.js (App Router, server
components and server actions), Drizzle ORM on an encrypted SQLite vault (WAL, busy_timeout),
Zod, Tailwind v4 and Vitest. Claude calls go through `src/lib/ai/`. The repository is **public**.

## Never commit personal data

- No secrets, API keys, recovery keys, real transcripts, recordings, CVs or real job and
  interviewer details, in code, tests, fixtures, docs or screenshots. Fictional people and
  companies only.
- Real data lives in `data/` (git-ignored). Scratch scripts that need the `@/` paths can sit in
  `data/` while you run them; delete them afterwards, because eslint lints that folder.
- `next dev` writes an untracked `AGENTS.md` into the repository root. Delete it; don't commit it.

## Versioning (every pull request)

- Bump `version` in `package.json` **and** `package-lock.json`, and add an entry at the top of
  `RELEASES` in `src/lib/app/release-notes.ts` (newest first, written for app users). The header
  badge and "What's new" read it; `tests/release-notes.test.ts` checks all three match.
- A feature bumps the minor, a fix bumps the patch.
- **The minor never goes past 99.** After `x.99.y` the next feature release is `(x+1).0.0`:
  `0.99.0` is followed by `1.0.0`, never `0.100.0`. A patch after `0.99.0` is `0.99.1`. Use
  `nextVersion(current, "minor" | "patch" | "major")` from `release-notes.ts`; `releaseProblems()`
  rejects a minor above 99, so CI fails on `0.100.0`.
- No gaps: each pull request takes the next number after `main`. When several are open, the
  later ones renumber when an earlier one merges.
- **New tables, data folders and settings files** must be listed for backups and exports, or
  `tests/backup-coverage.test.ts` fails: a table in `QA_EXPORT_TABLES` or `BACKUP_ONLY_TABLES`
  (`src/lib/services/qa-export.ts`), a name under the data folder in `DATA_FOLDER_LAYOUT`, a sealed
  settings file in `SETTINGS_FILES` (both `src/lib/backup/constants.ts`). Keep user data in the
  database, `files/` or `settings/`; anything else is not in a backup.
- Migrations: edit `src/lib/db/schema.ts`, then `npx drizzle-kit generate --name <name>`. Never
  edit a migration that has shipped. Two open pull requests must not take the same migration
  number.

## Conventions

- **Buttons** need hover text: `title=` on every `<button>` and button-styled link (a test checks
  it). Delete buttons are red (`variant="danger"`). Icons sit left of the label.
- **US spelling** in the UI ("Practice", not "Practise").
- **Server actions** import `redirect` from `src/lib/app/fresh-redirect.ts`, so other open pages
  refresh after a save.
- **AI wording**: say "the AI" or "AI service" in the UI and docs. Name Claude only where only Claude is meant (its key, models, prices).
- **New AI calls** get a feature id in `src/lib/ai/features.ts`, a row in SECURITY.md's
  "What is sent to the AI" table and a row in the Settings list of what is sent
  (`src/app/settings/page.tsx`). Suggested answers cite verified facts only, or mark a gap.
- **Voice separation** (`src/lib/speech/voices.ts`) loads the native `sherpa-onnx-node` package
  only through `createRequire` and runs it in a worker thread; keep it out of the bundle (it is in
  `serverExternalPackages`) and off the main thread. Model files are pinned by SHA-256.
- **Speech-to-text** call sites get their model with `getSpeechModelFor(db, use)`
  (`src/lib/services/settings.ts`); a new kind of recording adds a use in `src/lib/speech/uses.ts`.
- **Navigation** is capped by a test; add new pages inside an existing group in
  `src/components/nav.ts`.
- **Theme color**: never write the navy hex values in a component. Use `bg-navy`/`bg-navy-2`/`border-navy-line` (they follow
  the preset picked in Settings, Colors, from `src/lib/brand-colors.ts`) and `text-on-brand`/`text-on-brand-muted` for text
  on them. The accent follows the preset too: `text-teal`/`bg-teal` (on dark surfaces) and `accent`/`accent-text`;
  never write the teal hex. A new preset must pass `tests/brand-colors.test.ts`.
- **Card title bars**: `Card`, `CollapsibleCard` and `FoldCard` get the dark title bar automatically. A hand-built card gets it
  with the `card` class on the card and `card-bar` on its title row; `tone="plain"` keeps a plain title. Metric tiles stay plain.
  A card inside a card stays plain, except a section title row marked `sub-bar` (a round's sections under Prep by round).
  The bar style (dark, subtle, light, plain) is set in Settings, Colors and styled in `globals.css` only.
- **Metric cards** use `MetricCard` (`src/components/ui.tsx`); its `icon` is required and is drawn again large and
  faint in the corner. A tile built by hand (on the navy banner, the 3Ps) adds `CornerIcon` and makes its content `relative`.
- Shared UI pieces live in `src/components/ui.tsx`; links and breadcrumbs helpers in
  `src/lib/links.ts`.

## Before you push

```bash
npm run typecheck
npm run lint
npm test
npm run build && npm run test:browser   # when a page, form or link changed
```

- **Search everywhere** finds only what `src/lib/search/documents.ts` gathers. New text a person writes or reads (a table or a
  column) needs a line there. The index is built from it and stays in the encrypted database.
- **Browser tests** (`e2e/`, see `e2e/README.md`) find every page on disk. A new page with an id in its
  address needs a line in `WITH_ID` (`e2e/pages.spec.ts`) and, if nothing suits, a row in
  `e2e/support/seed.ts`. A new AI call a test triggers needs an answer in `e2e/support/ai-stand-in.ts`.
- A page that polls for its own background run and opens the result itself calls `watchRun()`
  (`src/lib/app/run-notices.ts`), or the header's refresh can replace it first.

Fill in `.github/pull_request_template.md` (What, Blast radius, Checks).
