# Contributing

Thanks for your interest in CallbackIQ. It is a personal, single-user project, so please read this
before you spend time on a change.

## Issues first

- **Bugs and ideas:** open an issue using the templates. For anything larger than a small fix,
  open an issue before a pull request so we can agree on the approach.
- **Security problems:** report them privately through
  [a security advisory](https://github.com/egarlepp/callbackiq/security/advisories/new), never in a
  public issue. See [SECURITY.md](SECURITY.md).

## Never commit personal data

The app handles interview transcripts, CVs, recordings and API keys. None of that belongs in the
repository, in issues or in pull requests, including screenshots.

- Real data lives in `data/`, which is git-ignored.
- Tests and fixtures use fictional people and companies only (see [fixtures/README.md](fixtures/README.md)).
- `npm ci` installs a pre-commit hook that blocks data files and, if
  [gitleaks](https://github.com/gitleaks/gitleaks#installing) is installed, scans for secrets. CI
  scans the full history on every push.

## Development setup

Requirements and install steps are in the [README](README.md#setup) and the
[guide](docs/GUIDE.md). Then:

```bash
npm run setup         # npm ci plus the checks in src/lib/setup/checks.ts
npm run dev           # http://127.0.0.1:3000
npm run typecheck
npm run lint
npm test
npm run build && npm run test:browser   # clicks through the app, see e2e/README.md
npm run db:generate   # after editing src/lib/db/schema.ts
```

## Conventions

- **Versioning:** every pull request bumps `package.json` (and `package-lock.json`) and adds an
  entry at the top of `src/lib/app/release-notes.ts`, written for app users rather than
  developers. A test checks they match.
  - A new feature bumps the minor (`0.42.0` to `0.43.0`); a fix bumps the patch (`0.42.0` to `0.42.1`).
  - **The minor never goes past 99.** After `x.99.y` the next feature release is the next major:
    `0.99.0` is followed by `1.0.0`, never `0.100.0` (and `1.99.0` by `2.0.0`). A patch after
    `0.99.0` is still `0.99.1`. `nextVersion()` in `release-notes.ts` computes it, and a test
    rejects any release whose minor is above 99.
  - No gaps: each merged pull request takes the next number after `main`. When several pull
    requests are open at once, the later ones renumber when an earlier one merges.
- **Migrations** are generated with Drizzle and apply automatically on unlock. Never edit a
  migration that has already shipped.
- **Navigation** is capped by a test; add new pages inside an existing menu group in
  `src/components/nav.ts`.
- **Buttons** need hover text (`title`; a test checks it), and delete buttons use the `danger`
  variant.
- **AI calls:** a new call also needs a row in SECURITY.md's "What is sent to the AI" table
  and in the Settings list of what is sent. Suggested answers must cite verified facts or mark a gap.
- **Tests** use fictional data and the Claude API stand-in. Nothing in CI calls a real API.
- **Browser tests** (`e2e/`) open every page and click through the main flows on the built app. A new
  page with an id in its address needs a line in `e2e/pages.spec.ts`; see [e2e/README.md](e2e/README.md).

## Pull requests

- `main` is protected: changes land through a pull request with CI passing.
- Fill in the pull request template, including the blast radius (schema, migrations, dependencies,
  existing data).
- By contributing you agree that your work is licensed under the project's [license](LICENSE)
  (MIT with the Commons Clause).
