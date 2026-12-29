# CallbackIQ

CallbackIQ helps you get ready for job interviews, and learn from the ones you have done. It is
free, it runs on your own computer, and what you put in it is encrypted.

- **Before an interview:** keep every job, round and interviewer in one place, get a prep plan that
  counts down to the call, and make a one-page cheat sheet.
- **Practice:** answer real questions out loud and get a score, the reasons behind it, and a
  suggested answer that only uses facts you have verified about yourself.
- **After an interview:** import the transcript or your notes, see what you were asked and how you
  answered, write the debrief and thank-you notes, and carry the lessons into the next round.

| Good to know | |
| --- | --- |
| **Who it is for** | One person looking for a job, on a desktop or laptop computer. There is no account and nothing to sign up for |
| **What it costs** | The app is free. For the AI features you [connect the AI you want](#choosing-the-ai): Claude, another online service such as OpenAI or Google Gemini, or a model on your own computer. Online services bill you by use; a model on your computer costs nothing per use. The app estimates the cost of each Claude run |
| **Which computers** | Windows, Mac and Linux. It has been tested on **Windows and Linux**. The Mac steps are here too, but nobody has tested them on a Mac yet; see [Setup](#setup) |
| **What you need to install it** | You copy a few commands into a terminal once. The [guide](docs/GUIDE.md#part-1-install) goes step by step and assumes no coding |
| **Language** | English only for now: the screens, the scoring and the speech-to-text |
| **Your privacy** | Everything is stored encrypted on your computer. Text goes to an AI service only when you press a button that needs one; see [what leaves your computer](#what-leaves-your-computer) |

**Start here:** [see the screens](#what-it-looks-like), [set it up](#setup), or read the
[full guide](docs/GUIDE.md). Have an idea or found a problem? See [Ideas and help](#ideas-and-help).

## What it looks like

All screenshots use fictional sample data: the candidate, companies, interviewers, questions and
scores are invented.

![Home: this week's interviews across every job, the calendar, the Setup and progress row, and Your jobs with each job's Prepare, Practice and Prove rings and next step](docs/screenshots/01-home.png)

![A job page: the rounds as chips, Prepare, Practice and Prove cards with the job's numbers, then the Overview tab with status, What the AI sees with its share bar, and the job calendar](docs/screenshots/02-job-page.png)

![Prep by round: one round's deliverables, then its prep steps on a board with a column per day, today marked and the next step on a Do now line](docs/screenshots/10-prep-board.png)

![An interview page before the call: the next prep step, the days around the call, the likely questions, the run of show and who is on the panel](docs/screenshots/04-interview-page.png)

![Practice feedback: a 0-100 rubric score marked uncalibrated, delivery facts counted from the words, and a score and reason per rubric line](docs/screenshots/05-practice-feedback.png)

![Story map: a job's competencies, each with the stories that prove it, and one with no story yet](docs/screenshots/11-story-map.png)

![Offers: two offers and today's pay side by side, the days left to answer each, and the year-one totals](docs/screenshots/13-offers.png)

More screens: [Job Pipeline](docs/screenshots/08-job-pipeline.png) with open and closed jobs,
[Job Fit](docs/screenshots/09-job-fit.png), [the Question bank](docs/screenshots/03-question-bank.png),
[Who said what](docs/screenshots/07-who-said-what.png) on a transcript,
[Roles](docs/screenshots/06-roles.png), and [AI models and usage](docs/screenshots/12-ai-models.png).

## What it does

| Area | What you get |
| --- | --- |
| **Search everywhere** | One box, opened with **Ctrl+K** or from the header on any page. It finds people, jobs, questions, stories, facts, interview notes, transcripts and documents, and a result in a speaker-labeled transcript opens on the part where it was said. It runs on your computer, without the AI |
| **Jobs** | **Job Pipeline** (open, saved and closed jobs apart, closed ones folded away) and **Job Fit** (how ready you are for each job description, competency by competency, with Readiness, Side by side and Matrix views). **Offers** compares what each offer is worth with your pay today, tracks when to answer, plans what to ask for, and lets you practice the pay conversation out loud, on your own or with the AI as recruiter. Nothing about an offer goes to the AI unless you tick it for one practice. **Check your CV** compares a CV with a posting before you apply: what to change, the gaps, and what it already covers. Pause a job or a single round and its prep and reminders wait until you resume. Each company gets an icon and color |
| **Job page** | The center of everything. The job's rounds as a line of chips (each opens its round's structure: what they judge and the agenda, in an order you can drag), **Prepare**, **Practice** and **Prove** cards with the job's numbers, then tabs: **Overview** (status, what the AI sees, the job calendar and audit trail), **Prep by round** (one round at a time, with prep steps for that kind of round on a board with a column per day; change the steps for one round or for every round of that kind), **Interviews**, **Artifacts** (documents, links, transcripts and cheat sheets in one list, each read beside it), **Lessons** (how your lessons went in this job's rounds and what to focus on next) and **About** (the job description, your notes and the company) |
| **What the AI sees** | A per-job brief sent with that job's AI calls and no other job's. Read it, weigh each section Off to High, send long sections as a short digest or in full, and see where the room goes |
| **Home and calendar** | **This week** across all jobs, **Upcoming interviews** after it, a calendar, and the Prepare, Practice and Prove loop for every job. Optional read-only calendar sync from a Google or Outlook private ICS link, with **Calendar invites** turning invites into interviews |
| **Roles** | The kinds of job you go for, each with the question categories it is tested on (core or sometimes), how many of those questions you have a verified answer for, its gaps, practice by category, one cheat sheet structure every job of the role follows (a job can keep its own), and the boxes each kind of round shows on its card |
| **Companies** | A page per company: its jobs (a company can have several), the people you meet there grouped by their role in the hiring process (with LinkedIn **Save to PDF** summaries and merging of duplicates), your notes, its **Interview pack** (the general guide it gives candidates: PDFs, links and text that open in the page, show on each of its jobs, and that the AI can pull the highlights from), and a research brief with sources from a web search by an online AI service, with **Dig deeper** topics added as their own sections. On each job you choose which sections the AI sees and which feed its cheat sheets. Pick the company from your list when adding a job |
| **Interview page** | One page per interview: **Before** (the next step and prep by day, a run of show, likely questions as cards or a list, matched by the AI to the person who would ask each one, with a reason you accept or skip, and yours to edit, add to and save for that kind of interviewer, full profiles of who you're meeting, questions to ask), **Live** (timer, intro, proof points, story finder, notes; pops out to a second screen, and you build its layout yourself from the app's blocks or your own) and **After** (debrief, thank-you notes, what was really asked beside what you expected, what they said to your questions, and how the call ran against its plan). **Read as dossier** prints the whole interview as one document |
| **Cheat sheets** | A one-page, printable sheet per interview, made three ways: by the AI with web research, a prompt pack you run in claude.ai yourself, or from data already in the app. Generate starts from the company research on file and searches the web only for the gaps. Import sheets you already have, or attach one from the round that is missing it. A long one, such as a study guide, is kept whole: open it in its own browser tab, or have the AI shorten it to one page. Interviewer background from their LinkedIn **Save to PDF** |
| **Imports** | One page with **Import new** and **Imported** tabs, each import listing the steps left on it. Transcripts and notes (.txt, .md, .docx, .pdf or pasted) and whole recorded interviews. The AI extracts each question, who asked it and your answer; you review before anything joins your bank. An interview playbook saved as one HTML page is read locally, with its themes, rounds, proof points, answer upgrades and lessons learned |
| **Transcripts** | **Who said what** for every transcript: speakers told apart by the recording itself (your microphone is louder) and named by the AI, times from the recording, a queue of lines the recording couldn't settle that you check by ear, fixes to misheard words, find and replace, and copy or export. Word fixes you make are remembered, so the next recording spells those names your way |
| **Profile** | Your home in the app, opened from your photo at the top right: name, headline, regions, an optional photo (encrypted, never sent to the AI), proof points from your playbook, career and imports. Facts from your CV and LinkedIn (data export ZIP read locally, or the profile PDF). Everything arrives unverified; you verify each fact. Look-alikes of facts you have are flagged for you to decide, with an optional **Ask AI too** check for repeats worded differently |
| **Question bank** | Your own categories (Hiring, Coaching, Demo capability…) suggested by the AI on import; filters by type, category, company, role, interviewer, theme and round; Company, Job and Round columns; bulk tagging; sortable tables across the app; **Patterns** (what each kind of interviewer and each kind of round asks across every company, worked out locally) |
| **Practice** | Spoken practice under two methodologies, **Classic (STAR)** and **Outcome first** (result first, then how, one proof point, a close). Local transcription, a 0-100 rubric score, delivery figures (pace, fillers, pauses), Good/Bad/Ugly feedback and a suggested answer that cites only verified facts. Adjustable timer, random question, mock interviews with a debrief and an interviewer you set from friendly to tough (pushback, cutting in, a natural voice that runs on your computer), a full mock of one round (its agenda in order, a clock per part, a debrief on what that round judges), a flashcard drill, and weekly progress trends |
| **My best answers** | Your verified best answers, one per question per methodology, each claim tied to a fact. Each answer lists what is still missing and lets you fix it in place, or have the AI tighten or rewrite it for you to compare. Answers citing a changed fact are flagged for a re-check |
| **After the call** | Debrief fill-in from the transcript, thank-you note drafts (you send them from your own mail; the app sends nothing), and a **Questions to ask** library that records what they said back |
| **Lessons learned** | Lessons from your playbook and debriefs, each with a check a real call is scored against, judged by the AI with your own words quoted or simply counted by the app. **Possible lessons** suggests new ones from patterns across your calls, scores and debriefs, with an optional deeper look by AI |
| **Stories** | One real event each, written as STAR by hand or drafted by the AI from your answers, and used in any number of answers. **Story map** (under Calibrate) shows which stories cover each competency of a job |
| **Calibrate** | The story map, **Next round** (your scores, answer style and stories in the interviews that led to another step beside the ones that didn't, with the counts and how much luck could explain), and **Scoring**: the rubrics, reviewing the AI's scores, and an optional scorer agreement check that calibrates each question type on its own, as three tabs in order |
| **Settings** | Your AI services (Claude, other online services, models on your computer), passphrase and recovery key changes, **AI models and usage** (a model per task, other services or local models, estimated cost per run), speech models (download one in a click, or use Handy's) with a log of every run, calendar feeds, theme colors, and backup |
| **Your data** | Automatic encrypted backups to a folder you pick (a USB drive, or one a cloud service syncs), with a reminder on Home when they are missing or failing, restore that carries your theme too, and a plain questions-and-answers export |

The header groups pages in the order you work: Jobs, Interviews, Questions, Calibrate and Practice,
with Profile, Settings and Guide under your photo. The bar under the header always shows the menu
a page is in, then its own steps.

The full walkthrough is in **[docs/GUIDE.md](docs/GUIDE.md)**. The app has a short, live version
under **Guide** (the book icon in the header), and the version badge in the header opens **What's new**.

### Two ways to answer

| Methodology | Shape of a strong answer | Best for |
| --- | --- | --- |
| **Classic (STAR)**, the default | Situation, Task, Action, Result, with the Action carrying most of the answer | Structured behavioral rounds and interviewers who score against STAR |
| **Outcome first** (was "Demo of you") | The result with a number first, then how you got there, one proof point, at most one check-in when an answer would run long, and a close tied to their role. Unlike STAR, the result comes first | Treating the interview as a live demo of what working with you is like, and closing with intent |

The Outcome first methodology (`demo` in the code and rubric files) follows the ideas in Mike McDowell's article *The Job Interview Is the Demo
of YOU* (LinkedIn, November 2026).

### How answers are scored

Twelve rubrics in `rubrics/`: six question types (behavioral, situational, technical, motivation,
curveball, closing), each under both methodologies (`behavioral.v1.json` is Classic,
`behavioral_demo.v1.json` is Demo). The AI scores each rubric dimension from 1 to 5 against
written anchors; the 0-100 score is the weighted sum, and each dimension lands in Good (4-5), Bad
(2-3) or Ugly (1). Each rubric also sets the answer length, pace and filler targets. Grades, scores
and calibration runs record which methodology and rubric version produced them, so they are never
mixed.

Answers from imported interviews wait unscored until you press **Score all** on **Calibrate,
Scoring, Review scores**: the AI scores each with the newest Classic rubric for its type, in the background,
and shows the estimated cost first. You then go through the scores and agree, or change a score
and say why; your changes are kept beside the AI's and point at rubric dimensions that need work.

Scores read **Uncalibrated** until the optional agreement check (Calibrate, Scoring, Check the scorer) passes
for that question type: at least 5 answers of the type that you graded **blind** (before seeing
the AI's score), with the AI within one point of you on at least 80% of them (10 blind grades to
run the check at all). Answers you reviewed, and grades made after seeing the AI's score, are
left out of the check. A pass holds for
that methodology, rubric version and model.

**Calibrate, Scoring, Rubrics** shows every rubric in the app, with where you changed the AI's scores most.
**Make my version** copies a rubric into your vault so you can change its weights, anchors,
targets and which dimensions count in the check; your version (v101 and up) scores new answers
from then on and starts uncalibrated. The weights, targets, gate rules and how to change a rubric
are in **[rubrics/README.md](rubrics/README.md)**.

### Delivery facts

Every answer also gets **Delivery facts**, counted in code on this computer from its words
(`src/lib/text/delivery-facts.ts`): filler words with a count per word, length, pace, the lead-in
before the answer starts, hedges ("I think", "maybe", "kind of"), "I" vs "we", numbers and long
pauses. **Highlight counted words** marks them in the answer. Practice recordings are measured;
imported interview transcripts are counted **as written**, because Teams, Zoom and Otter often
leave out um and uh, and their length is estimated at 150 words a minute. The counts go to
the AI's scorer with each answer, from the default word lists, so editing your own lists
(**Settings, Words counted**) never changes a score. Review scores can filter and sort by them, and
Progress shows them over time.

### Clean up with AI

On a scored answer, **Clean up with AI** rebuilds it from your own key points in the shape of
Classic (STAR) or Outcome first. Every sentence is marked as your point, a verified fact, something
the AI added, or a gap for you to fill, and the marks are checked in code
(`src/lib/ai/clean-answer.ts`): a quote must be in your answer, and a number must be in your answer
or a cited verified fact. Saving it makes a Draft best answer; your answer and score stay as they are.

### Choosing the AI

You need one of these three, and you can mix them: under **Settings, AI models and usage**, pick one for
every task or for a single task. Claude is the default, and the prompts were written around it.

| Option | Examples | Good to know |
| --- | --- | --- |
| **Claude** | Opus, Sonnet, Haiku and Fable models, with a key from the [Claude Console](https://console.anthropic.com/settings/keys) | The default, and what the prompts were written for. Searches the web for company research, **Fill details** and cheat sheets made with Generate |
| **A model on your computer** | [Ollama](https://ollama.com/), [LM Studio](https://lmstudio.ai/) | No cost per use, and the text for those tasks stays on your computer. Needs a capable computer; smaller models score and write less reliably. Can't search the web, so company research needs one of the other two |
| **Another online service** | OpenAI, Google Gemini, xAI Grok, Groq, OpenRouter, or any service with an OpenAI-style API | The text for those tasks goes to that service, under its terms. Can also run company research with the service's own web search (on Groq, only the `openai/gpt-oss` models have one; a server of your own needs an OpenAI-style web search) |

You can use the app without any AI service: tracking jobs, prep plans, notes, attached cheat
sheets, stories, drills and delivery facts all work without one.

## How it is built

| Part | Choice |
| --- | --- |
| App | Next.js + TypeScript + Tailwind, served on `127.0.0.1:3000` only |
| Database | SQLite (SQLCipher) via Drizzle, WAL mode, `busy_timeout` 5 s; migrations apply on unlock |
| Encryption | Passphrase (Argon2id) on startup plus a one-time recovery key; files are AES-256-GCM |
| AI | Claude API (`claude-opus-5-5` by default; Fable 5.2, Sonnet 5.5 and Haiku 5.5 selectable), structured outputs. Optional: other OpenAI-compatible services or local models (Ollama, LM Studio), with a model picked per task |
| Speech | Browser speech reads questions aloud; a local model you pick (Parakeet, Whisper or Qwen3-ASR via [transcribe.cpp](https://github.com/handy-computer/transcribe.cpp)) makes the transcript that is scored |

See [SECURITY.md](SECURITY.md) for the key hierarchy, every AI call and what it sends, and
the known limits.

## Setup

Requirements: Node 22+, Git, [ffmpeg](https://ffmpeg.org/) for local transcription, and Chrome or
Edge. For the AI features, one AI service [of your choice](#choosing-the-ai): Claude, another online
service, or a model on your computer.
New to this? The [guide](docs/GUIDE.md#part-1-install) goes through it one step at a time.

| System | Status |
| --- | --- |
| **Windows** | Tested |
| **Linux** | Tested on Ubuntu 24.04; other distributions need their own install commands |
| **Mac** | Not tested yet. Every part the app needs is published for both Apple silicon and Intel Macs, so it should work. If you try it, please [say how it went](https://github.com/egarlepp/callbackiq/issues/new/choose) |

**1. Install Node.js, Git and ffmpeg.** Use the block for your computer.

Windows, in PowerShell:

```powershell
winget install OpenJS.NodeJS.LTS
winget install Git.Git
winget install Gyan.FFmpeg
```

Mac, in Terminal, with [Homebrew](https://brew.sh) installed:

```bash
brew install node git ffmpeg
```

Linux (Ubuntu or Debian), in a terminal. Ubuntu's own Node.js package is often too old, so the
middle lines get the current long-term version from [NodeSource](https://github.com/nodesource/distributions):

```bash
sudo apt update && sudo apt install -y curl git ffmpeg
curl -fsSL https://deb.nodesource.com/setup_lts.x -o nodesource_setup.sh
sudo -E bash nodesource_setup.sh
sudo apt install -y nodejs
```

You can also use the Node.js installer from [nodejs.org](https://nodejs.org/en/download) on any of them.

**2. Close the terminal and open a new one**, then download and start the app. These commands are
the same on every system:

```bash
git clone https://github.com/egarlepp/callbackiq.git
cd callbackiq
npm run setup -- --start   # installs, checks this computer, then starts http://127.0.0.1:3000
```

**3. Open <http://127.0.0.1:3000>** in Chrome or Edge. Keep the terminal open while you use the app.
On a Mac, also let the browser use the microphone when macOS asks (System Settings, Privacy &
Security, Microphone).

`npm run setup` runs `npm ci` (the exact locked versions; it also enables the pre-commit hook),
then checks Node, Git, ffmpeg, that the encrypted database and speech engine load, the data
folder, speech models and port 3000. Each problem comes with the command that fixes it; only
`[FAIL]` lines stop setup. Without `--start` it stops after the checks; start the app later with
`npm run dev` (reachable from this computer only). `npm run setup:check` runs the checks alone.

`.env.local` is optional (copy `.env.example`; every line is optional). AI keys are easier
to add in the app under **Settings**, where they are stored encrypted.

**Updating.** Stop the app (`Ctrl+C`), then:

```bash
npm run setup:update -- --start   # git pull --ff-only, npm ci, the checks, then start
```

It refuses to run while the app is still open, because `npm ci` can't replace files the running
app holds. The manual steps still work: `git pull`, `npm ci`, `npm run dev`.

Database migrations run automatically the next time you unlock. Back up first (Settings, Backup
and export) if you are several versions behind.

### First run

1. **Create the vault.** Choose a passphrase of at least 12 characters and store the recovery key
   it shows once, somewhere off this computer. The app locks after 30 minutes idle
   (`CALLBACKIQ_IDLE_LOCK_MINUTES`) and on every restart. On a new computer you can choose
   **Restore from a backup** here instead.
2. **Connect an AI service** under Settings, AI models and usage: Claude, another online
   service, or a model on your computer. With an online service, set a monthly spend limit on its
   own website too.
3. **Pick a speech model** under Settings, Speech (Automatic is fine; see below).
4. **Add a job**, then follow **Guide** (the book icon in the header), which ticks off each step from your own data.
5. **Run the [first live check](docs/GUIDE.md#25-first-live-check)** before relying on scores.

### Local transcription

Spoken answers are transcribed on your computer by transcribe.cpp (MIT), the engine the
[Handy](https://github.com/cjpais/Handy) dictation app uses. Its Node binding ships prebuilt for
macOS, Windows and Linux, so nothing compiles. ffmpeg must be on your PATH (or set `FFMPEG_PATH`).

Under **Settings, Speech** the app lists model files already on this computer: Handy's models
folder (`%APPDATA%\com.pais.handy\models` on Windows, `~/Library/Application Support/com.pais.handy/models`
on a Mac, `~/.config/com.pais.handy/models` on Linux), the shared Hugging Face cache newer Handy
versions use, `data/models/`, and folders in `SPEECH_MODEL_DIRS`. **Automatic** prefers the
smallest Parakeet model, then Whisper "small", any Whisper, Qwen3-ASR, then anything else.

No Handy? The models table on the same page downloads one of five models (Parakeet Unified
English is recommended) into `data/models/`, from the handy-computer models on Hugging Face at a
pinned version, falling back to Handy's mirror. Each file's SHA-256 must match before it is kept,
and a model Handy already has is used where it is.

| Model family | Good for | Delivery figures |
| --- | --- | --- |
| Parakeet | Fast, accurate English on a CPU | Pace, fillers and pauses (word timings) |
| Whisper | Widely used; small to large-v3 | Pace and fillers; pauses only between sentences |
| Qwen3-ASR | Accurate; also run in English here | Pace and fillers; no pause figures |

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

Check a model on your machine:

```bash
npm run speech:smoke -- --audio <answer.m4a>
npm run speech:smoke -- --audio <answer.m4a> --model <path-to-model.gguf>
```

## What leaves your computer

| Stays on this computer, encrypted | Leaves this computer |
| --- | --- |
| The database: jobs, interviews, questions, answers, facts, scores, debriefs, notes, pay, cover letters | Text sent to your **AI service** (Claude unless you pick another), only when you press the button for that feature. A task you give to another online service sends its text there instead; a task you give to a model on your computer sends nothing out. [SECURITY.md](SECURITY.md#what-is-sent-to-the-ai) lists every call and exactly what it sends |
| Every uploaded file and recording | **Web searches** for company briefs and generated cheat sheets run on the side of the AI service you picked (Anthropic by default); the search provider sees the queries (company name and role title; for a cheat sheet also the round and the interviewers' names and public roles) |
| Your AI service keys and calendar links | **Calendar feeds** (optional): your computer downloads them from Google or Microsoft. Nothing from a calendar is sent to the AI |
| Audio, when a local speech model is set up | **Browser captions** (only with no local speech model): Chrome sends audio to Google, Edge to Microsoft |
| The AI usage log (counts and costs only, never content) | **Prompt packs** you copy into claude.ai yourself go under your claude.ai account's terms |

Optional AI calls you can skip entirely: splitting LinkedIn job descriptions into facts (a
checkbox), **Ask AI too** on Similar facts, **Link my facts** after a playbook import,
**Fill in from the transcript** on a debrief, **Draft with AI** for thank-you notes,
**Suggest prep questions**, interviewer profiles, checking calls against your lessons, digests
for What the AI sees (set a section to **Full** to send its tidied text with no AI), and any cheat
sheet built with Generate.

Anthropic handles API text under its API data-retention policy, and any other service you add
handles it under its own; local encryption does not change that.

## Your data

- All app data lives in `data/` (or `CALLBACKIQ_DATA_DIR`), which is git-ignored.
- **Settings, Storage** shows its full path and how much space the database, documents and audio use.
- `data/keyfile.json` holds your master key, wrapped by your passphrase and by your recovery key.
- **Settings, Backup and export** downloads one encrypted `.ciqbackup` file that restores on this
  or another install with the passphrase in use when it was made, or the recovery key.
- **Automatic backups** on the same page saves that file to a folder you pick every day, every 3 days or every week, while the
  app is unlocked. Pick another drive or a synced folder: a copy on the same drive is lost with it.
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
npm run build && npm run test:browser   # clicks through the app, see e2e/README.md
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
only and write nothing to disk; transcript and answer text is sent to the AI.

| Check | Command | Gate |
| --- | --- | --- |
| Question extraction | `npm run spike:extract -- --source <transcript.md> --expected <questions.txt>` | Finds at least 90% of the questions you listed |
| Scorer agreement | `npm run spike:score -- --graded <graded-answers.json> --repeat 2 [--methodology demo]` | Within ±1 of your grades on at least 80% of answers (the in-app check also asks this of each question type, with at least 5 answers each) |
| Transcription | `npm run spike:whisper -- --audio <answer.m4a> --model <ggml-small.en.bin>` | Faster than real time (needs the whisper.cpp CLI) |

Formats are in `fixtures/spike/`. The in-app agreement check (Calibrate, Scoring, Check the scorer) does the same as
the scorer script with your saved grades.

## Ideas and help

CallbackIQ is free for job seekers, and ideas are welcome whether or not you write code.

- **Suggest a feature:** open a [feature request](https://github.com/egarlepp/callbackiq/issues/new?template=feature_request.yml)
  and say what you were trying to do.
- **Report a problem:** open a [bug report](https://github.com/egarlepp/callbackiq/issues/new?template=bug_report.yml).
- **Contribute code or docs:** read [CONTRIBUTING.md](CONTRIBUTING.md), and open an issue first so we
  can agree on the approach.
- **Report a security problem:** use the private route in [SECURITY.md](SECURITY.md), not an issue.

Issues are public: never paste a real transcript, CV, company, interviewer name or key into one.

**Not built yet:** languages other than English and calendar export.

## License

[MIT with the Commons Clause](LICENSE). You may use, change and share CallbackIQ, including
inside a company. You may not sell it, or a changed copy of it, or charge for hosting or support
whose value comes mostly from the app. Versions up to 1.39.0 were released under plain MIT and
stay under it.
