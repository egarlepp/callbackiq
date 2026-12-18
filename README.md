# CallbackIQ

A local, single-user app for interview practice. Track each job and its interviews, import
transcripts and notes, pull out the questions you were asked, practice answering them out loud,
and get feedback scored against fixed rubrics. Suggested answers only use facts you have verified
about yourself.

Your data stays on your computer, encrypted at rest. Text goes to the Claude API only when you
press a button that needs Claude; see [what leaves your computer](#what-leaves-your-computer).

## What it looks like

All screenshots use fictional sample data: the candidate, companies, interviewers, questions and
scores are invented.

![Home: this week's interviews across every job, what to catch up on, the calendar and a readiness score per interview](docs/screenshots/01-home.png)

![An interview page before the call: a prep timeline counting down to the interview, the run of show, likely questions as flip cards, who you're meeting and questions to ask](docs/screenshots/04-interview-page.png)

![Who said what: a recorded interview split by speaker with times from the recording, one line marked to check, find and replace, and copy or export](docs/screenshots/07-who-said-what.png)

![Practice feedback: a 0-100 rubric score marked uncalibrated, delivery figures, a score and reason per rubric line, and Good, Bad and Ugly notes](docs/screenshots/05-practice-feedback.png)

More screens: [a job page](docs/screenshots/02-job-page.png), [the Question bank](docs/screenshots/03-question-bank.png)
with its categories, and [Roles](docs/screenshots/06-roles.png).

## What it does

| Area | What you get |
| --- | --- |
| **Jobs and interviews** | A page per job (the center of everything): interview rounds, documents, a prep checklist that counts down to the next interview, an audit trail, and a short per-job brief that you can read and edit, sent with that job's Claude calls. Home shows a calendar, **This week** across all jobs and **Next week**. Each company gets an icon and color. Optional read-only calendar sync from a Google or Outlook private ICS link |
| **Roles** | The kinds of job you go for, each with the question categories it is tested on (core or sometimes), how many of those questions you have a verified answer for, its gaps, practice by category, and one cheat sheet structure every job of the role follows (a job can keep its own) |
| **Companies** | A page per company: its jobs (a company can have several), the people you meet there grouped by their role in the hiring process (with LinkedIn **Save to PDF** summaries and merging of duplicates), your notes, and a research brief with sources from Claude web search. Pick the company from your list when adding a job |
| **Interview page** | One page per interview: **Before** (prep timeline, a run of show, likely questions as flip cards, who you're meeting, questions to ask), **Live** (timer, intro, proof points, story finder, notes; pops out to a second screen, and you build its layout yourself from the app's blocks or your own) and **After** (debrief, thank-you notes, what was really asked beside what you expected, what they said to your questions, and how the call ran against its plan). **Read as dossier** prints the whole interview as one document |
| **Cheat sheets** | A one-page, printable sheet per interview, made three ways: Claude with web research, a prompt pack you run in claude.ai yourself, or from data already in the app. Import or attach sheets you already have. Interviewer background from their LinkedIn **Save to PDF** |
| **Import** | Transcripts and notes (.txt, .md, .docx, .pdf or pasted) and whole recorded interviews. Claude extracts each question, who asked it and your answer; you review before anything joins your bank. An interview playbook saved as one HTML page is read locally, with its themes, rounds, proof points, answer upgrades and lessons learned |
| **Transcripts** | **Who said what** for every transcript: speakers told apart by the recording itself (your microphone is louder) and named by Claude, times from the recording, a queue of lines the recording couldn't settle that you check by ear, fixes to misheard words, find and replace, and copy or export. Word fixes you make are remembered, so the next recording spells those names your way |
| **Profile** | Your home in the app, opened from your photo at the top right: name, headline, regions, an optional photo (encrypted, never sent to Claude), proof points from your playbook, career and imports. Facts from your CV and LinkedIn (data export ZIP read locally, or the profile PDF). Everything arrives unverified; you verify each fact. Look-alikes of facts you have are flagged for you to decide, with an optional **Ask Claude too** check for repeats worded differently |
| **Question bank** | Your own categories (Hiring, Coaching, Demo capability…) suggested by Claude on import; filters by type, category, company, role, interviewer, theme and round; Company, Job and Round columns; bulk tagging; sortable tables across the app |
| **Practice** | Spoken practice under two methodologies, **Classic (STAR)** and **Demo of you**. Local transcription, a 0-100 rubric score, delivery figures (pace, fillers, pauses), Good/Bad/Ugly feedback and a suggested answer that cites only verified facts. Adjustable timer, random question, mock interviews with follow-ups and a debrief, and a flashcard drill |
| **Library** | Your verified best answers, one per question per methodology, each claim tied to a fact. Answers citing a changed fact are flagged for a re-check |
| **After the call** | Debrief fill-in from the transcript, thank-you note drafts (you send them from your own mail; the app sends nothing), and a **Questions to ask** library that records what they said back |
| **Insights** | Job-description targeting with predicted questions, a story coverage map, weekly progress trends, and an optional scorer agreement check |
| **Your data** | Encrypted backup and restore, a plain questions-and-answers export, and a Claude usage page with estimated cost per run |

The full walkthrough is in **[docs/GUIDE.md](docs/GUIDE.md)**. The app has a short, live version
under **Guide** (the book icon in the header), and the version badge in the header opens **What's new**.

### Two ways to answer

| Methodology | Shape of a strong answer | Best for |
| --- | --- | --- |
| **Classic (STAR)**, the default | Situation, Task, Action, Result, with the Action carrying most of the answer | Structured behavioral rounds and interviewers who score against STAR |
| **Demo of you** | Headline first (the outcome, with a number), then how you got there, one proof point, and at most one check-in when an answer would run long | Treating the interview as a live demo of what working with you is like, and closing with intent |

The Demo methodology follows the ideas in Mike McDowell's article *The Job Interview Is the Demo
of YOU* (LinkedIn, November 2026). Each methodology has its own rubrics in `rubrics/`
(`behavioral.v1.json` is Classic, `behavioral_demo.v1.json` is Demo). Grades, scores and
calibration runs record which methodology and rubric version produced them, so the two are never
mixed.

## How it is built

| Part | Choice |
| --- | --- |
| App | Next.js + TypeScript + Tailwind, served on `127.0.0.1:3000` only |
| Database | SQLite (SQLCipher) via Drizzle, WAL mode, `busy_timeout` 5 s; migrations apply on unlock |
| Encryption | Passphrase (Argon2id) on startup plus a one-time recovery key; files are AES-256-GCM |
| AI | Claude API (`claude-opus-5-5` by default; Fable 5.2, Sonnet 5.5 and Haiku 5.5 selectable), structured outputs. Optional: other OpenAI-compatible services or local models (Ollama, LM Studio), with a model picked per task |
| Speech | Browser speech reads questions aloud; a local model you pick (Parakeet, Whisper or Qwen3-ASR via [transcribe.cpp](https://github.com/handy-computer/transcribe.cpp)) makes the transcript that is scored |

See [SECURITY.md](SECURITY.md) for the key hierarchy, every Claude call and what it sends, and
the known limits.

## Setup

Requirements: Node 22+, Git, [ffmpeg](https://ffmpeg.org/) for local transcription, Chrome or
Edge, and a Claude API key from the [Claude Console](https://console.anthropic.com/settings/keys).
The [guide](docs/GUIDE.md#part-1-install) has Windows install commands for each.

```powershell
git clone https://github.com/egarlepp/callbackiq.git
cd callbackiq
npm ci               # installs exact locked versions; also enables the pre-commit hook
npm run dev          # http://127.0.0.1:3000, reachable from this computer only
```

`.env.local` is optional (copy `.env.example`; every line is optional). The Claude key is easier
to add in the app under **Settings**, where it is stored encrypted.

**Updating.** Stop the app (`Ctrl+C`), then:

```powershell
git pull
npm ci
npm run dev
```

Database migrations run automatically the next time you unlock. Back up first (Settings, Backup
and export) if you are several versions behind.

### First run

1. **Create the vault.** Choose a passphrase of at least 12 characters and store the recovery key
   it shows once, somewhere off this computer. The app locks after 30 minutes idle
   (`CALLBACKIQ_IDLE_LOCK_MINUTES`) and on every restart. On a new computer you can choose
   **Restore from a backup** here instead.
2. **Add your Claude API key** under Settings, and pick a model. Set a monthly spend limit in the
   Claude Console too.
3. **Pick a speech model** under Settings, Speech (Automatic is fine; see below).
4. **Add a job**, then follow **Guide** (the book icon in the header), which ticks off each step from your own data.
5. **Run the [first live check](docs/GUIDE.md#25-first-live-check)** before relying on scores.

### Local transcription

Spoken answers are transcribed on your computer by transcribe.cpp (MIT), the engine the
[Handy](https://github.com/cjpais/Handy) dictation app uses. Its Node binding ships prebuilt for
macOS, Windows and Linux, so nothing compiles. ffmpeg must be on your PATH (or set `FFMPEG_PATH`).

Under **Settings, Speech** the app lists model files already on this computer: Handy's models
folder (`%APPDATA%\com.pais.handy\models` on Windows), the shared Hugging Face cache newer Handy
versions use, `data/models/`, and folders in `SPEECH_MODEL_DIRS`. **Automatic** prefers the
smallest Parakeet model, then Whisper "small", any Whisper, Qwen3-ASR, then anything else.

| Model family | Good for | Delivery figures |
| --- | --- | --- |
| Parakeet | Fast, accurate English on a CPU | Pace, fillers and pauses (word timings) |
| Whisper | Widely used; small to large-v3 | Pace and fillers; pauses only between sentences |
| Qwen3-ASR | Accurate, 30 languages | Pace and fillers; no pause figures |

Each use can have its own model (spoken answers, recorded interviews, transcript times), and
**Compare models** runs one clip of your own recording through up to four models side by side,
with timings and, when you paste what was said, a word error rate for each. **Speech runs** logs
every transcription (what it was for, which model, how much audio and how long it took), never the
audio or the words.

Without any model, practice still works: the transcript comes from the browser's live captions
(Chrome sends that audio to Google, Edge to Microsoft) and fillers are not counted. You can point
`WHISPER_MODEL` at a ggml file to use the [whisper.cpp](https://github.com/ggml-org/whisper.cpp)
CLI instead. Transcription sits behind one interface (`src/lib/speech/adapter.ts`), so a paid
speech service can plug in later.

Check a model on your machine (real transcription has not been verified on a user's PC yet):

```powershell
npm run speech:smoke -- --audio <answer.m4a>
npm run speech:smoke -- --audio <answer.m4a> --model <path-to-model.gguf>
```

## What leaves your computer

| Stays on this computer, encrypted | Leaves this computer |
| --- | --- |
| The database: jobs, interviews, questions, answers, facts, scores, debriefs, notes, pay, cover letters | Text sent to the **Claude API**, only when you press the button for that feature. [SECURITY.md](SECURITY.md#what-is-sent-to-claude) lists every call and exactly what it sends |
| Every uploaded file and recording | **Web searches** for company briefs and generated cheat sheets run on Anthropic's side; the search provider sees the queries (company name and role title; for a cheat sheet also the round and the interviewers' names and public roles) |
| Your Claude API key and calendar links | **Calendar feeds** (optional): your computer downloads them from Google or Microsoft. Nothing from a calendar is sent to Claude |
| Audio, when a local speech model is set up | **Browser captions** (only with no local speech model): Chrome sends audio to Google, Edge to Microsoft |
| The Claude usage log (counts and costs only, never content) | **Prompt packs** you copy into claude.ai yourself go under your claude.ai account's terms |

Optional Claude calls you can skip entirely: splitting LinkedIn job descriptions into facts (a
checkbox), **Ask Claude too** on Similar facts, **Link my facts** after a playbook import,
**Fill in from the transcript** on a debrief, **Draft with Claude** for thank-you notes,
**Suggest prep questions**, interviewer profiles, and any cheat sheet built with Generate.

Anthropic handles API text under its API data-retention policy; local encryption does not change
that.

## Your data

- All app data lives in `data/` (or `CALLBACKIQ_DATA_DIR`), which is git-ignored.
- `data/keyfile.json` holds your master key, wrapped by your passphrase and by your recovery key.
- **Settings, Backup and export** downloads one encrypted `.ciqbackup` file that restores on this
  or another install with the passphrase in use when it was made, or the recovery key.
- The same page exports questions and answers as Markdown, CSV or JSON.
  **That export is not encrypted.** Keep it somewhere private, and delete it when you are done.
- **Settings, AI models and usage**, **Usage** tab, shows estimated cost per run at Anthropic's list prices. Your actual
  bill is on the [Console usage page](https://console.anthropic.com/usage).
- **If you lose both your passphrase and your recovery key, your data cannot be recovered.**

## Development

```bash
npm run typecheck
npm run lint
npm test
npm run db:generate   # after editing src/lib/db/schema.ts
```

- Every change bumps `package.json` and adds an entry at the top of
  `src/lib/app/release-notes.ts` (a test checks they match); that list is the record of what shipped.
- The main navigation has six top-level entries (a test pins it); add pages inside a group in
  `src/components/nav.ts`.
- Everything in `fixtures/` is fictional (see [fixtures/README.md](fixtures/README.md)). Never commit
  real transcripts, CVs, recordings, job details or keys; the pre-commit hook and CI (gitleaks)
  both try to stop that. Install [gitleaks](https://github.com/gitleaks/gitleaks#installing)
  locally so the hook can scan too.
- Screenshots in `docs/screenshots/` are numbered and named for what they show, and are taken from
  a run with fictional sample data only, never from a real vault.

### Dependency updates

Dependabot (`.github/dependabot.yml`) checks weekly, on Mondays. Every update is a pull request
that must pass CI before it merges.

- **npm:** minor and patch updates only, grouped into one pull request, with at most 3 npm pull
  requests open at a time. Major versions are upgraded by hand, because they often break peer
  dependency ranges.
- **GitHub Actions:** all updates, grouped. The actions in CI are pinned to commit SHAs.
- **Security fixes** arrive as soon as an advisory is published, major versions included.

**Known hold: TypeScript 7.** `typescript-eslint` 8 accepts TypeScript `>=4.8.4 <6.1.0`, so with
TypeScript 7 `npm ci` stops with a peer dependency error (ERESOLVE). The project stays on
TypeScript 6 until `typescript-eslint` supports 7; then both are upgraded together by hand.

### Phase 0 checks

Scripts that test the riskiest parts on your own files from the terminal. They print results
only and write nothing to disk; transcript and answer text is sent to the Claude API.

| Check | Command | Gate |
| --- | --- | --- |
| Question extraction | `npm run spike:extract -- --source <transcript.md> --expected <questions.txt>` | Finds at least 90% of the questions you listed |
| Scorer agreement | `npm run spike:score -- --graded <graded-answers.json> --repeat 2 [--methodology demo]` | Within ±1 of your grades on at least 80% of answers |
| Transcription | `npm run spike:whisper -- --audio <answer.m4a> --model <ggml-small.en.bin>` | Faster than real time (needs the whisper.cpp CLI) |

Formats are in `fixtures/spike/`. The in-app agreement check (Insights, Grading) does the same as
the scorer script with your saved grades.

## Not built yet

A screen to change your passphrase (the vault supports it), a one-step setup script with in-app
speech model downloads, calendar export, and offer comparison. Suggestions are welcome as issues.

## License

[MIT with the Commons Clause](LICENSE). You may use, change and share CallbackIQ, including
inside a company. You may not sell it, or a changed copy of it, or charge for hosting or support
whose value comes mostly from the app. Versions up to 1.39.0 were released under plain MIT and
stay under it.
