# Browser tests

These tests open the built app in Chromium and use it like a person would. They catch what the unit
tests cannot: a page that no longer opens, a button that does nothing, a form that loses its answer.

```bash
npx playwright install chromium   # once per computer, and after a Playwright update
npm run build
npm run test:browser
npm run test:browser -- practice   # only the files whose name contains "practice"
npm run test:browser -- --ui       # watch and step through them
```

Run `npm run build` again after changing the app; the tests use the last build.

## What they cover

| File | What it does |
|---|---|
| `first-run.spec.ts` | Sets up a vault, saves the recovery key, locks, unlocks with the passphrase and the recovery key |
| `pages.spec.ts` | Opens every page in `src/app` and checks that it loads, has its title and shows no error |
| `navigation.spec.ts` | Follows every menu item; dark mode stays on |
| `jobs.spec.ts` | Adds a job with a new company, then an interview |
| `questions.spec.ts` | Adds and finds a question; imports a transcript and saves the reviewed questions |
| `search.spec.ts` | Searches from the keyboard, opens a transcript on the matching part, finds a question just added |
| `practice.spec.ts` | Types a practice answer and waits for the score |

Every test also fails on a script error, a server error, a request to another computer, or an AI
request it did not expect.

Not covered: the microphone, speech models, real AI answers, calendar feeds, and backup and restore.

## Your data is never touched

Each test process starts its own copy of the app on a spare port, with a temporary data folder that
is deleted afterwards. The data is fictional and made by `support/seed.ts`. AI requests go to
`support/ai-stand-in.ts`, a local server with fixed answers, so no key is needed and nothing is
charged. The browser cannot reach the internet.

## Adding to them

- **A new page** is found by itself. If its address has an id in it (`[roleId]`), add a line to
  `WITH_ID` in `pages.spec.ts`, and a row to `support/seed.ts` if there is none to open. If it only
  sends people on to another page, add it to `SENT_ON`.
- **A new kind of AI request** needs an answer in `support/ai-stand-in.ts`.
- **Never wait for a fixed time.** Wait for what the user would see (`await expect(...)`). To look at
  the page while the AI works, use `app.ai.hold()`.
- Open pages with `open()` from `support/test.ts`; it waits until the page reacts to clicks.
- Tests share one vault per process and run in any order, so each adds what it needs under names of
  its own.

## When one fails in a pull request

Open the failed `browser` check and download `browser-test-report`. It has a screenshot, what the
server printed and, for a test that ran twice, a recording of each step. A test that fails once and then passes is
listed as flaky: the check still passes, but the test or the app has a timing problem worth fixing.
