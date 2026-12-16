## What

<!-- What changed and why, in a few lines. -->

## Blast radius

<!-- Schema or migration changes, dependency changes, anything that touches existing data. Write "None" if there are none. -->

## Checks

- [ ] `npm run typecheck`, `npm run lint`, `npm test` pass
- [ ] `package.json` version bumped (next number after `main`, no gaps; after `x.99.y` a feature goes to `(x+1).0.0`, never `x.100.0`) and an entry added at the top of `src/lib/app/release-notes.ts`
- [ ] New Claude calls (if any) listed in SECURITY.md's "What is sent to Claude" table
- [ ] Only fictional data in code, tests, fixtures and screenshots
