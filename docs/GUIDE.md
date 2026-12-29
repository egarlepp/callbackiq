# CallbackIQ setup and usage guide

This guide takes you from a fresh computer to a full practice routine: install, first run, the
recommended working order, and what each feature costs and sends. You do not need to code: Part 1 is
a few commands to copy, for Windows, Mac or Linux. The app is in English only for now.

CallbackIQ has been tested on **Windows and Linux** (Ubuntu 24.04). It has not been tested on a Mac
yet; it should work there, because every part it needs is published for Apple silicon and Intel Macs.
If you try it, please [say how it went](https://github.com/egarlepp/callbackiq/issues/new/choose).

The app also has a short, live version of the working order at **Guide** (`/guide`), which ticks
off each step from your own data. This file is the full reference.

> **Status.** Every feature below is built and covered by automated tests, using synthetic data
> and a stand-in for the Claude API. Scoring with the real Claude API and transcribing recordings
> on the computer have also been checked by hand on a user's PC. Your model and microphone may
> differ, so Part 2 includes a short check to run on your own setup.

**Contents**

1. [Install](#part-1-install)
2. [First run and checks](#part-2-first-run-and-checks)
3. [The working order](#part-3-the-working-order)
4. [Keeping it running](#part-4-keeping-it-running)
5. [Costs and privacy](#part-5-costs-and-privacy)
6. [Troubleshooting](#part-6-troubleshooting)

---

## Part 1. Install

### 1.1 Prerequisites

Type the commands into a terminal: **PowerShell** on Windows, **Terminal** on a Mac or Linux.

| Tool | Why | Windows | Mac | Linux (Ubuntu, Debian) | Check |
| --- | --- | --- | --- | --- | --- |
| Node.js 22 or newer | Runs the app | `winget install OpenJS.NodeJS.LTS` | `brew install node` | See below | `node -v` |
| Git | Download and update the app | `winget install Git.Git` | `brew install git` | `sudo apt install git` | `git --version` |
| ffmpeg | Converts recordings for local transcription | `winget install Gyan.FFmpeg` | `brew install ffmpeg` | `sudo apt install ffmpeg` | `ffmpeg -version` |
| Chrome or Edge | The app runs in your browser; microphone and read-aloud | Edge is already installed | [Chrome](https://www.google.com/chrome/) | [Chrome](https://www.google.com/chrome/) | |
| Handy (optional) | A separate dictation app. If you already use it, CallbackIQ reuses its speech models; without it, CallbackIQ downloads one itself (see [2.3](#23-choose-a-speech-model)) | [Handy releases](https://github.com/cjpais/Handy/releases) | Same page | Same page | Handy, Settings, Models |
| gitleaks (optional) | Lets the pre-commit hook scan for secrets if you change code | [gitleaks install options](https://github.com/gitleaks/gitleaks#installing) | Same page | Same page | `gitleaks version` |

**On a Mac**, the `brew` commands need [Homebrew](https://brew.sh), a free installer for tools like
these; its home page has one command to copy. If Homebrew has no ready-made Node.js for your Mac
(older Intel models), use the installer from [nodejs.org](https://nodejs.org/en/download) instead.

**On Linux**, the Node.js that comes with Ubuntu or Debian is often older than 22. These commands
install the current long-term version from [NodeSource](https://github.com/nodesource/distributions):

```bash
sudo apt install -y curl
curl -fsSL https://deb.nodesource.com/setup_lts.x -o nodesource_setup.sh
sudo -E bash nodesource_setup.sh
sudo apt install -y nodejs
```

On another distribution, use its own package manager, and check that `node -v` says 22 or higher.

Close and reopen the terminal after installing, so it finds the new programs.

For the AI features you also need one AI service. Any of these works, and [2.2](#22-connect-an-ai-service)
connects it:

- **Claude**, with an API key from the [Claude Console](https://console.anthropic.com/settings/keys).
- **Another online service**, such as OpenAI, Google Gemini, xAI Grok, Groq or OpenRouter, with an API
  key from its website.
- **A model on this computer**, with [Ollama](https://ollama.com/) or [LM Studio](https://lmstudio.ai/):
  no key and no cost per use, but it needs a capable computer and can't run company research or
  generated cheat sheets, which search the web.

A chat subscription is usually not an API key. A Claude Pro or Max subscription isn't one either, but some plans include monthly API credits
you can claim into a Console organization; check claude.ai, Settings, Billing.

### 1.2 Download and install

Pick a folder for the app. The examples use `C:\Apps` on Windows and `Apps` in your home folder on a
Mac or Linux; any folder works. First make the folder and go to it.

Windows:

```powershell
mkdir C:\Apps
cd C:\Apps
```

Mac or Linux:

```bash
mkdir -p ~/Apps
cd ~/Apps
```

Then, on every system:

```bash
git clone https://github.com/egarlepp/callbackiq.git
cd callbackiq
npm run setup
```

`npm run setup` does the install and checks it in one step:

1. `npm ci` installs the exact versions the app was tested with (from `package-lock.json`). It
   downloads prebuilt binaries for the encrypted database, the password hashing and the speech
   engine, so nothing needs compiling. It also turns on the repository's pre-commit hook.
2. It then checks this computer and prints one line per check:

| Check | `[FAIL]` stops setup when | `[warn]` means |
| --- | --- | --- |
| Node.js | Older than 22 | |
| Git | | Not on PATH; `npm run setup:update` needs it |
| ffmpeg | | Not found; recordings can't be transcribed locally yet |
| Native packages | The encrypted database, hashing, image or speech engine doesn't load | |
| Data folder | It can't be written | |
| Speech model | | None found yet; see 2.3 |
| Voice separation | | Its engine doesn't load |
| Port | | 3000 is already in use, usually by CallbackIQ itself |

Every `[warn]` and `[FAIL]` line has the fix for your system under it, such as
`winget install Gyan.FFmpeg` on Windows or `brew install ffmpeg` on a Mac. Fix it and run `npm run setup` again; it is safe to repeat.
`npm run setup:check` runs only the checks, without installing.

Optional settings go in `.env.local` (copy `.env.example`; every line is optional):

```powershell
Copy-Item .env.example .env.local   # Windows
```

```bash
cp .env.example .env.local          # Mac or Linux
```

| Setting | Default | Use it to |
| --- | --- | --- |
| `CALLBACKIQ_DATA_DIR` | `./data` | Keep your encrypted data somewhere else, for example a synced folder |
| `CALLBACKIQ_IDLE_LOCK_MINUTES` | `30` | Change the auto-lock (1 to 1440 minutes) |
| `CLAUDE_MODEL` | `claude-opus-5-5` | Set the model (the Settings page is easier) |
| `ANTHROPIC_API_KEY` | none | Supply the key from a file instead of the vault (the Settings key wins) |
| `SPEECH_MODEL_DIRS` | none | Extra folders with speech models, separated by `;` on Windows and `:` on a Mac or Linux |
| `FFMPEG_PATH` | `ffmpeg` | Point at ffmpeg if it is not on your PATH |

### 1.3 Start the app

```bash
npm run dev
```

(`npm run setup -- --start` does 1.2 and this step together.)

Open <http://127.0.0.1:3000> in Chrome or Edge. The app only listens on this computer; nothing
on your network can reach it. Leave the terminal window open while you use the app; press
`Ctrl+C` there to stop it.

**Install checklist**

- [ ] `npm run setup` ends with "Ready" (warnings are fine for now)
- [ ] <http://127.0.0.1:3000> shows the CallbackIQ setup screen

---

## Part 2. First run and checks

### 2.1 Create the vault

The first screen asks for a passphrase (at least 12 characters), then shows a **recovery key** once.

- Save the recovery key somewhere outside this computer, such as a password manager. It is never shown
  again and never stored in plain text.
- On later starts the app asks for the passphrase. **Use the recovery key instead** on the unlock
  screen gets you in if you forget it.
- If you lose both, your data cannot be recovered. That is the point of the encryption.
- The app locks after 30 minutes without activity, and whenever the server restarts. **Lock** in
  the header locks it straight away. Locking closes the database and wipes the keys from memory.

To change the passphrase, open **Settings, Passphrase**. Enter the current passphrase (or the
recovery key if you forgot it), then the new one twice. The app stays unlocked, the recovery key
stays the same, and the new passphrase is tried before the change is kept. **Make a new recovery
key** on the same page replaces the recovery key and shows the new one once. Backups made before
either change still open with the passphrase and recovery key they were made with, so download a
fresh backup afterwards.

### 2.2 Connect an AI service

Open the menu under your photo at the top right, then **Settings**, **AI models and usage**. Then set up
the AI you chose. You can add more than one.

**Claude**

1. Under **Claude connection**, paste your Claude API key and choose a model. **Claude Fable 5.2** is the most capable and costs the most;
   **Claude Opus 5.5** gives the best feedback for the price; **Sonnet 5.5** is faster and cheaper;
   **Haiku 5.5** is for quick drafts.
2. Save. The app checks the key with Claude before storing it (the check costs nothing), then keeps
   it encrypted in the vault.

**Another online service, or a model on this computer**

1. For a model on this computer, start Ollama or LM Studio first and download a model there.
2. Under **Other AI services**, open **Add a connection** and add it (details below).
3. Under **Model for each task**, pick it as the default. Until you do, tasks still go to Claude.

The page has two tabs, **Models** and **Usage**. Every card folds from its title bar, and the app
remembers which ones you closed. **What is sent, and when** lists exactly what each task sends. More
about the other cards on **Models**:

- **Other AI services.** **Add a connection** offers these
  services: Ollama or LM Studio on this computer, OpenAI, OpenRouter, Groq, Google Gemini, xAI, or any
  other server with an OpenAI-style API. Paste its key if it needs one and press **Add connection**.
  The app asks the service for its model list (free) and only saves a connection that answers. Each
  service then shows folded to its name and the models it offers; open it to tick the models to
  offer, type a model name and press **Save models**, refresh its model list or remove it.
- **Pick a model for each task.** Under **Model for each task**, set the default and, where you want
  something else, a model per task: for example Fable 5.2 for cheat sheets, Opus 5.5 for scoring and
  a local model for speaker labels. Company research, **Fill details** and cheat sheet research
  search the web, so they take Claude or an online service, never a model on this computer. A service
  uses its own web search and bills it at its own prices, which the app's cost estimates leave out. On
  Groq only the `openai/gpt-oss` models can search; on a server of your own it works only if the server
  has an OpenAI-style web search, and the app says so when it doesn't. When your default is a local
  model, these tasks stay on Claude. Compare the results and the costs on the **Usage** tab.

For a local model, give it a large context window: Ollama's default is small, and a long transcript
would be cut off. Set `OLLAMA_CONTEXT_LENGTH=32768` (or more) before starting Ollama. If a model
answers in the wrong shape twice, the task shows an error; pick a larger model for that task.

With an online service, set a monthly spend limit on its website before you start, so a mistake
cannot run up a bill. For Claude that is in the [Claude Console](https://console.anthropic.com/settings/limits).

### 2.3 Choose a speech model

Go to **Settings**, **Speech model**. The page lists the model files already on this computer:

- models Handy downloaded (its models folder and the shared Hugging Face cache),
- anything in `data\models\`, and folders in `SPEECH_MODEL_DIRS`.

No model yet, or no Handy? In the **Models and where each is used** table on the same page, models
not on this computer are listed under their family; press Download beside Parakeet Unified English
(the recommended pick, about 700 MB). The bar shows progress, Cancel stops it, and the file is
checked against a pinned SHA-256 before it is kept in `data\models\`. A model Handy already has is
listed as found and is not downloaded again.

Leave it on **Automatic** unless you have a reason not to. Automatic picks, in order: the smallest
Parakeet model, a Whisper "small" model, any Whisper, Qwen3-ASR, then anything else it found.

| Model family | Good for | Delivery figures |
| --- | --- | --- |
| Parakeet (preferred) | Fast, accurate English on a CPU | Pace, fillers and long pauses |
| Whisper | Widely used, many sizes | Pace and fillers; pauses only between sentences |
| Qwen3-ASR | Accurate; also run in English here | Pace and fillers; no pause figures |

**A model for each use.** The steps across the top of the page (Get a model, Choose for each
use, Check it works, Review runs) turn green when done and amber when there is something to do;
hover over one to see what. Under **Models and where each is used**, each model is a row and the
columns are **Default** plus one for spoken practice answers, recorded interviews (Import) and the
times for a pasted transcript. Pick the default, then, if you like, give a use its own model, for
example a fast Parakeet for practice and a larger, slower model for hour-long recordings; "Same as
default" follows the Default column. Press **Save choices** once for all of it. Only one model
stays loaded at a time, so moving between uses that have different models reloads it, which takes
a few seconds.

**Compare models.** To find out which model hears you best, choose one of your own recordings
under **Compare models**, tick up to four models and press **Compare**. Each model transcribes the
same clip (the first 1, 2 or 5 minutes), one after another, and the page shows their transcripts
side by side with the load and transcribe time, the speed (above 1x is faster than real time),
how many fillers each kept and what timings it gives. Paste what was actually said in that clip
to get each model's **word error rate**: the share of words it got wrong, left out or added, so
lower is better. The clip is decoded in the vault's private temp folder and deleted when the run
ends; nothing about the run is saved except one line per model in **Speech runs**. **Stop** halts
after the model that is running.

**Speech runs.** Every time a speech model turns audio into text (a practice answer, an imported
recording, times for a pasted transcript, a comparison or the test), the run is logged: when, what
it was for, which model ran, how much audio it heard, how long it took (loading the model included)
and whether it finished. The **Speech runs** card at the bottom of the page totals them by model
with a speed figure, filters by month and use, and lists every run, 10 to a page to start (25, 50 or 100 under the list). Only those facts
are kept, never the audio or the words.

No model at all still works: the transcript then comes from the browser's live captions, which
Chrome sends to Google (Edge sends it to Microsoft). Filler words are not counted in that mode.
You can always correct the transcript before it is scored.

Check transcription works on this computer with any short recording of your own voice (a phone voice
memo is fine). From the app folder:

```powershell
npm run speech:smoke -- --audio C:\path\to\test-answer.m4a   # Windows
npm run speech:smoke -- --audio ~/path/to/test-answer.m4a     # Mac or Linux
```

It lists every model it found, then transcribes the file with the automatic choice and prints the
text and timing. Add `--model <path>` to try a specific model.

### 2.4 Optional: rehearse with sample data first

The repository ships a fictional candidate (Sam Rivera) and a fictional company (Fernbrook
Logistics) in `fixtures/`. To try every screen without mixing sample data into your real vault,
run a second, separate copy with its own data folder and port:

```powershell
# Windows
$env:CALLBACKIQ_DATA_DIR = ".\data-sample"; npm run dev -- -p 3001
```

```bash
# Mac or Linux
CALLBACKIQ_DATA_DIR=./data-sample npm run dev -- -p 3001
```

Open <http://127.0.0.1:3001>, create a throwaway vault, and import
`fixtures/transcripts/fernbrook-hiring-manager.md`, `fixtures/cv.md`,
`fixtures/job-description.md` and `fixtures/answers-playbook.md`. These calls use your AI
service, so with an online one they cost a little. Delete the `data-sample` folder when you are done; it is git-ignored.

### 2.5 First live check

Run this once before you rely on any score, to confirm your own AI service, speech model and
microphone work together (about 10 minutes, and a few cents with an online service):

1. Import one short transcript and run **Extract questions**. Questions should appear for review.
2. On **Practice out loud**, answer one question aloud. The transcript should appear within a few
   seconds and read like what you said.
3. Score it. You should get a 0 to 100 score, Good, Bad and Ugly feedback, and a suggested answer.
4. If any step fails, note the error text in the app and in the terminal window, and see
   [Troubleshooting](#part-6-troubleshooting).

### 2.6 Optional: connect your calendar

CallbackIQ can read the Google or Outlook calendar your interview invites land in, list the
events that look like interviews, and let you add each one to a job in two clicks. It reads a
**private calendar link** (an ICS feed): there is no sign-in inside the app, and it can only read,
never change, your calendar. Do this once per calendar.

**Google Calendar** (on a computer; the phone app does not have this setting)

1. Open Google Calendar. At the top right, click the gear icon, then **Settings**.
2. On the left, under **Settings for my calendars**, click the calendar your invites land in.
3. Click **Integrate calendar**.
4. Under **Secret address in iCal format**, copy the link (it ends in `basic.ics`). Use the
   *secret* address, not the public one.
5. In CallbackIQ, open **Settings, Calendars**, paste it, name it (for example Gmail), and click
   **Connect calendar**.

On a work or school Google account, if there is no secret address, your administrator has turned
it off.

**Outlook** (Outlook.com, or Microsoft 365 for work)

1. Open Outlook on the web (outlook.com, or outlook.office.com for a work account) and go to
   Calendar. Do this on the web even if you normally use the Outlook app; it is the same calendar.
2. Click the gear icon for **Settings**, then **Calendar**, then **Shared calendars**.
3. Under **Publish a calendar**, pick your calendar and choose **Can view all details**.
4. Click **Publish**. Copy the **ICS** link, not the HTML one.
5. Paste it in **Settings, Calendars** in CallbackIQ, name it (for example Outlook), and click
   **Connect calendar**.

In the older Outlook on the web, the same setting is under **Shared calendars, Calendar
publishing**.

**Using it.** **Jobs, Calendar invites** (or the **Pick from my calendar** icon at the top of Home)
lists events that look like interviews, coming up and from the past four weeks (under
**Earlier**, so you can add an interview that already happened): their titles mention an interview, screen,
panel and similar, they were sent through a hiring tool such as Greenhouse or Lever, or they match
a job you already have. **Show other events** lists the rest. For each one, CallbackIQ
suggests a job from the company name, a known interviewer or an invitee's email domain, but nothing
is added until you choose the job (or **New job**) and click **Add to job**. The time is shown and
stored in your local time, with the event's own time zone alongside when it differs. Invitees
pre-fill the interviewers (without you), and a Zoom, Teams, Meet or Webex link becomes a **Join
meeting** link on the interview.

**A round's structure, in your order.** Open a round's **Round structure** drawer to see how it
runs, what it is judged on, deliverables, prep, questions to expect and what is still unclear. On a
round still ahead, every line and agenda part has a handle at its left: drag it to another place,
drag a requirement onto another section (or its title) to move it there, or use the keyboard
(Space picks the line up, the arrow keys move it, Enter drops it, Escape puts it back). Each move
is saved for that round only. A list in your own order says so, with **Back to the suggested
order**; reading a document again keeps your order for the lines that stay.

**Boxes on a round.** A round shows up to three sections as boxes under its agenda. **Roles,
Rounds** sets which: a default for every kind, a choice per kind (with **Copy to all** kinds of
the same group), and whether every round shows boxes or only rounds that have something of their
own (a document read by the AI, an agenda, lines you changed). A round's own choice, made in its
drawer, still wins.

**Booking a planned round from an invite.** On a job's page, open a round under **Rounds** that is
not booked yet and click **Book it**. **Pick from my calendar** lists invites not yet on any job,
with the ones that look like this job first (a known person, the company's email domain or its
name). Pick one: the round takes the invite's date and time, and its invitees fill in the
interviewers, with their role when they are already one of the company's people. Edit them if
needed and click **Book from this invite**. The invite is then followed like one added from
Calendar invites. If no calendar is connected, Book it links to **Settings, Calendars**; you can
always type the date and time instead.

**Possible interviews on Home.** Days on the Home calendar with an invite that looks like an
interview, or matches one of your jobs, and is not on a job yet get a dotted circle. Hover the day
to see the invites; the line under the calendar opens Calendar invites to add one to a job.
Calendars are read when you unlock, when you open Home and they were last read more than 10 minutes
ago, and when you click the Refresh button on the Home calendar. The invites that look like
interviews are kept (encrypted) between reads, so they show as soon as you unlock.

**When an invite changes.** If an interview you added moves, its date and time follow the invite and it is flagged ("Moved from
... to ...") on the job's page, on Calendar invites and under the Home calendar until you click
**Got it**. If it is cancelled, or disappears from the calendar before it happens, it is flagged
but kept: delete it on the job's page if it is not happening, or click **Stop following the
invite**. You can still add and edit interviews by hand; removing a calendar keeps the interviews
you added from it.

**Good to know**

- **Changes can lag.** Google and Microsoft update these links on their own schedule, so a
  just-booked or moved interview can take a while, sometimes hours, to appear. Add it by hand if
  you can't wait.
- **Pick "Can view all details" in Outlook.** "Can view when I'm busy" (availability only) or
  titles-only publishing hides the details needed to spot interviews and suggest the job.
- **Work accounts may block publishing.** If Outlook offers only busy times, or no Publish option,
  your organization limits it. Use a personal Outlook.com or Gmail calendar for interview invites,
  or ask IT.
- **Outlook feeds may not list people.** Microsoft's published calendar links currently leave out
  who is invited (others have reported this since mid-2026), so interviewers are not filled in for
  Outlook events; type them in the Interviewers box. Google feeds do list invitees; when one is
  given only as an address, the name is made from it (jane.doe@… becomes Jane Doe).
- **Recurring meetings are skipped.** Interviews are one-off events; series such as stand-ups are
  left out.
- **The link works like a password.** Anyone who has it can read that whole calendar. CallbackIQ
  stores it encrypted in the vault (like the API key), accepts only `https://` (or `webcal://`)
  links, and fetches it straight from your computer. If it leaks, reset it: in Google, click **Reset**
  next to the secret address on the same **Integrate calendar** page; in Outlook, **Unpublish**
  and publish again. Then remove the calendar in CallbackIQ and connect the new link.
- **Privacy.** Events that look like interviews or meetings about one of your jobs are kept,
  encrypted, between reads so Home can show them after you unlock; each read replaces them, and
  removing a calendar forgets them. Every other event is held in memory only and dropped at the
  next read or when the app locks. For events you add, CallbackIQ keeps the interview (name, date, time,
  interviewers), the event's title, time and meeting link, so it can spot changes. Nothing from
  your calendar is sent to the AI.

**First-run checklist**

- [ ] Vault created and recovery key stored off this computer
- [ ] An AI service connected in Settings and, if it bills you, a spend limit set with it
- [ ] Speech model page shows a model in use, and `npm run speech:smoke` prints a sensible transcript
- [ ] First live check passed: extraction, one spoken answer, one score
- [ ] Optional: calendar connected in Settings, Calendars, and an interview added from Calendar invites

---

## Part 3. The working order

The header groups pages in the order you work: **Jobs** (jobs and their job descriptions,
companies, calendar invites, roles), **Interviews** (before the call: cheat sheets and questions to ask; after it:
import a transcript, thank-you notes, lessons learned), **Questions** (the bank, categories,
patterns, **My best answers** and **Stories**), **Calibrate** (the story map, **Next round**, and **Scoring**: rubrics, review
scores and the scorer check, as three tabs), then **Practice** (drill, practice out loud, mock
interviews and **Progress**). Your photo at the top right opens a
menu with **Profile**, **Settings** and **Guide**. The **Setup and progress** row on Home and
the **Guide** page show what is still missing.

The navy bar under the header starts with the menu the page is in (for example **Interviews ›
Imports** or **Questions › My best answers**), then the page's own steps (**Jobs › Fernbrook
Logistics**). In a practice or mock interview it ends with where you are (question 3 of 8).

Everything starts from the job: add it first, and the rest of the work for that job collects on
its page.

**Search everywhere.** Press **Ctrl+K** (**Cmd+K** on a Mac), or the search button in the header, on
any page. One box looks through people, jobs and companies, questions, stories and facts, interviews
and their notes, transcripts, cheat sheets and imported files.

- Every word you type has to match. Other forms count too (*team* finds *teams*), and so does the start
  of a word. It matches words, not meaning: *salary* doesn't find *pay*.
- Each result shows the words around the match. The buttons on top narrow the list to one kind.
- The arrow keys move, **Enter** opens a result, **Ctrl+Enter** opens it in a new tab, **Esc** closes.
- A transcript result opens **Who said what** on the part where it was said. If the speakers aren't
  labeled yet, it opens the transcript's page.
- A recording is found by its transcript. A scan or image with no text in it can't be found by its content.

It runs on your computer without the AI, and only while the app is unlocked. The first search after a
backup takes a moment longer, because the index is built again.

**The AI works in the background.** Buttons that send the AI off to work (research briefs, cheat
sheets, extraction, scoring a practice answer, debrief fill-in, thank-you notes and the like)
return at once. On the page you started from, a card in the bottom right corner says the AI is
working. On every page, a pill in the header names what is running. When a run ends the pill
turns green (or red if it failed); click it to open the result and it goes away. With several
runs the pill counts them and opens a list. You can use the rest of the app meanwhile. Locking the
app stops a run that is still going; start it again after you unlock. A mock interview's
follow-up shows in the pill too, but the interview waits for it; only the Settings connection
test runs without a pill.

### Step 1. Add the job, then its interviews

**Jobs, Jobs, Add a job**. Choose the company from your list (or pick **Add a new company** at
the bottom and type its name), enter the role title, and optionally the company link,
the role link (the job posting), the work arrangement (Onsite, Remote or Hybrid), pay, pipeline
stage, **About the job** (your summary) and **What's in it for me** (why you want it). Optionally
add the job description and the cover letter you sent (paste, or `.txt`, `.md`, `.docx`, `.pdf`).
On the job's page, open **Artifacts**, click **CV sent for this job** and pick it from your CVs on
Profile, or upload it there, so you reread the right one before each interview. The prep checklist has a step for it
("Pick the CV you sent for this job", a week before the interview) that ticks itself once a CV is
picked.

Then add the interviews on the job's page as they are booked, or use **Add an interview** under the
calendar on Home, which asks which job it is for. Once a calendar is connected you can also pick the
invite on **Jobs, Calendar invites** (see [2.6](#26-optional-connect-your-calendar)).

Everywhere you add content (Import for transcripts, notes and recordings, Add a job description
on Jobs) there is a **Job** picker with an **Add job** button beside it. Adding
a job there opens a small window and keeps everything you already entered on the page. Picking the
job also sets its company.

- **Home** puts your week first. **This week**, on the left of the banner, lists interviews in
  the next seven days across all jobs with how much prep is done. **Upcoming interviews**
  lists what is booked after that, however far off: the day, the week it falls in, whether the round
  is Active or Paused, and **Open round**. Click a day on the calendar beside it to see that
  week (Sunday to Saturday) instead; **Back to this week** returns. The four icon buttons at the top
  right (hover for their names) start practicing, import a transcript, add an interview and pick
  one from your connected calendar. **Readiness, Pipeline and Momentum** sit folded in one line
  under the banner: **Show** opens them and they stay open on every visit until you click **Hide**.
- **Prepare. Practice. Prove.** Home's loop works across all your jobs. **Prepare** lists each
  job's next prep step, soonest interview first. **Practice** has the likely questions for your next
  round, each with a mic to answer it out loud, and a drill of all of them. **Prove** holds what is
  owed (debriefs, thank-you notes, late prep) and your last scored answer. **Your jobs** shows a
  ring per P for each job and its one next step, and each job's page has its own loop with the
  round's stage (Before the round, Day of, After the round). **Setup and
  progress**, a row in the banner above Readiness, Pipeline and Momentum, shows how far along you
  are and the next step, with **Do it** to open it. It goes away once every Set up and Prepare step
  is done.
- **The loop elsewhere.** Menu icons are tinted green (Prepare), blue (Practice) or amber (Prove).
  An interview's tabs carry theirs: Before the call is Prepare, Live is Practice, After the call is Prove.
  **Progress** opens with **By the loop**, and the in-app Guide groups its working steps the same way.
- **Questions** shows each question's place in the loop: **Prepared** (a verified best answer),
  **Practiced** (said out loud or reviewed) and **Proven** (scored 80 or better).
- **Company icon and color.** When you add a job (or later, under **Edit details** on its page),
  pick an icon for the space the company is in (software, healthcare, finance and more) and a
  color. They show in This week, Upcoming interviews, the calendar, Your jobs and the job page.
- The interview shows on the **calendar** at the top right of Home; hover a date to see what is on
  it, and click it to see that week beside the calendar.
- Each job is a **job project**: its page lists every interview round (add later rounds such as
  hiring manager, panel and onsite to the same job, and reschedule them there), its documents,
  and links to what you have done for it: questions asked for that role, transcripts, Job Fit,
  company research and mock interviews.
- **Stage** (Saved, Applied, Screen, Onsite, Offer, Closed) and **outcome** (Accepted, Declined, Not
  selected, Withdrew) keep **Jobs, Jobs** as a history of every job you interviewed for. **Job
  Pipeline** shows two cards, **Open jobs** and **Closed jobs**: Closed starts folded with its
  companies listed beside the title, and each card remembers how you left it. The icon button at the
  right of the tabs shows every job in one list instead (hover it to see which way it is showing).
  With jobs apart, the number cards and tab counts count open jobs only.
- **Saved jobs.** Add a job you have not applied to yet with the stage **Saved**. It sits in its own
  group, **Saved, not applied yet**, on Job Pipeline and Job Fit and last in Home's Your jobs, and
  does not count in your pipeline numbers. Press **I applied** on its page when you send your
  application; adding an interview moves it on to Applied by itself.
- **Check your CV.** On a saved job press **Check my CV** (on any job, the CV check icon at the
  right of its pills). Pick one of your CVs and press **Send to the AI and check**. You get what the
  posting asks for sorted into what to change before you send it, gaps to be ready for and what is
  already covered, with the posting's and your CV's own words beside each, plus words the posting
  uses that your CV does not. Suggested changes come only from your CV and your verified facts.
  Each CV keeps its last result for the job, so you can compare two; replacing the job description
  marks a result as out of date. **This sends that CV's text to your AI service**, with
  email addresses, phone numbers and links removed; the rest, your name included, goes as written.
- Pay, the job description, the cover letter and the CV are encrypted on this computer. Pay, the cover
  letter and What's in it for me are never sent. The CV is sent only when you press the button on Check your CV. About the job is included in the job's
  **What the AI sees** brief, and you can turn it off there. Any other file (an offer letter, a recruiter email) can be added on the
  job's page too.
- **The job's page.** Under the title, the job's rounds run as a thin line of chips, each with its
  kind's icon; the chip of the round you are on now is marked, finished rounds are gray with a green
  check, and clicking a chip opens that round. Under them, **Prepare**, **Practice** and **Prove** are
  three cards carrying the job's numbers (next interview, prep done, questions asked, practice
  score, rounds done, debriefs written). Icon buttons at the right of the job's pills open what is
  linked to it: Job Fit, its questions, transcripts, research, mock interviews and best answers.
  The rest of the page is in tabs, and the tab you are on stays in the address:
  - **Overview**: **Status** (stage, outcome, pay) and **Linked to this job** on the left, **What
    the AI sees** in the middle (**Show more** opens all of it), and the **Job calendar** on the
    right.
  - **Prep by round**: one round at a time across the full width, framed green while you prepare,
    blue on the day and amber once it is done. An upcoming round shows its prep steps as a board
    with a column per day (finished days fold to a strip, and **Do now** names the next step), its
    people, files and the questions to drill; a finished one its debrief, what they asked and the
    thank-you notes.
  - **Offer**: shows once the job is at the Offer stage or has an offer written down. See
    [Offers](#offers).
  - **Interviews**: a table, one row per interview, newest first, with its transcript, debrief and
    thank-you notes. Give each interviewer a role (Recruiter, Hiring manager, Cross-functional
    leader, Peer, Direct report, or type your own, which is then offered on every job).
  - **Artifacts**: everything kept with the job in one list on the left (Documents, Links,
    Transcripts and notes, Cheat sheets), each line tagged with its file type (PDF, MD, HTML, DOCX…)
    and its round. Click one to read it on the right, with its download, round and people
    beside it. **Replace** puts a newer version in the old one's place, with the same name and round,
    and deletes the old file (a link has **Edit**); **Delete** says what goes before you confirm. A
    cheat sheet keeps the version before, so **Undo last change** brings it back. Replacing a
    transcript keeps the questions already in your bank; extract the new one to read the rest.
    Replacing the job description leaves Job Fit as it was until you analyze again. A CV taken off the
    job stays on your Profile. Items from the company's interview pack are marked Company. **Add** in the title bar,
    or the plus beside a group, adds a file, a link, an import or a cheat sheet you already have.
    **Links** keeps web pages with a title, a note and a round, next to the job posting and company
    website from the job's details; a site that refuses to be shown inside another app opens in a new tab.
  - **Lessons**: how your lessons learned went in this job's own rounds (see
    [Lessons on a job](#step-7-write-your-best-answers)).
  - **About**: three tabs. **Job Fit** shows the job description laid out in Markdown, with **Your
    summary** and **What's in it for me** in folding boxes; **This job** has the arrangement, region
    and links; **This company** has the details research found (HQ, website, summary, founded,
    employees, ownership, CEO), four linked number cards (jobs, interviews, people, questions
    asked), the research brief in sections you open one at a time (the sections **Dig deeper**
    added are marked Added), the people on file and the other jobs there. Each section has two
    switches, **The AI sees** and **Cheat sheets**: turn one off to keep that section out of this
    job's What the AI sees brief, or out of what this job's cheat sheets are built from. Both start
    on, and the choice is this job's only. People the research brief names who are not on file yet are listed with
    **Add to People**.

  **Home** lists every open job with its next and last interview.
- <a id="offers"></a>**Offers.** When a job makes you an offer, open **Jobs, Offers** and press **Add an
  offer**, or open the job's **Offer** tab, which every job has. Saving it moves
  the job to the Offer stage. Write down what you know:
  base, bonus, sign-on, equity, retirement match, health cost, days off, place, start date and when
  they need an answer.
  - **Deadlines** draws each answer-by date beside the interviews you still have at other jobs. When
    an offer runs out before one of those, it says how much time to ask for, and **Ask for more
    time** opens a ready-made note to change, copy and send yourself.
  - **Compare** puts up to three offers and **your pay today** side by side. The year-one total is
    base, bonus at target, sign-on, retirement match and the equity you choose to count, less your
    health cost. It is before tax, with no cost-of-living adjustment. An offer in another currency
    uses the rate you type in. Open **What matters to you** to rate each job 1 to 5 and slide how
    much each thing counts: that gives the fit score. **Money** and **Terms** hold the line-by-line
    detail, with a trophy on the best of each. The page remembers what you folded.
  - **What you'll ask for**, on the job's Offer tab: press the plus beside a term to write your ask
    and your reason, and back it with a verified fact from your Profile. Mark it Asked, Agreed or
    Refused as you go; what they agree to counts in every total, and a later answer-by date moves
    the deadline.
  - **Your numbers** keeps your target base and the lowest you would take.
  - **Home** lists **Offers to answer** with the days left. The deadline turns red a week before.
    Once you answer, set the job's outcome and it comes off Home and the Offers page.
  - **Practice negotiating** rehearses the conversation out loud. Pick the call (ask for more, they say
    no, ask for more time, turn it down well) and how the recruiter behaves. You reply up to five
    times, with your asks beside you, and can end the call at any point.
    - **On your own** reads out ready-made recruiter lines. Nothing leaves this computer. Afterwards
      you go through a short checklist.
    - **With the AI as recruiter** it answers what you actually say, then writes a debrief: six
      checks with your own words beside them, what to keep, what to fix and a line to say instead,
      which you can save to your asks. You tick what it may have and agree **every time**. Your
      lowest and target numbers, what other offers pay and your pay today are never sent.
    - Either way you see the first and lowest base you asked for, held against your lowest number on this
      computer, and your longest answer. The figures are picked out of the transcript, so one said in
      an unusual way can be missed.
    - Replies are recorded, turned into text by your speech model and not kept as audio. With no
      speech model you type them; Chrome's live captions are not used here, because they go to Google.
  - Apart from what you tick for a practice, nothing about an offer is sent to the AI. Search
    everywhere finds your updates and reasons, not the amounts, and leaves practices out. Backups
    include offers and practices; the questions and answers export does not.
- **Rounds: the hiring process.** The round chips show every step it takes to get the job, from
  the first call to the offer, booked or not: **Done**, **Scheduled**, **To schedule**, **Paused**
  or **Skipped**. Finished rounds shrink and fade; hover over one to see when it started (the day
  the round before it was held) and when it was completed. Under **Prep by round** a timeline runs
  below the rounds, solid up to where you are now, with a symbol on it for each round: a check for
  completed, play for the active one, pause for one on hold. The button
  beside a round's name shows whether it is **Active** or **Paused**: click it to put the round on
  hold when the process stalls, and again to resume it. A booked interview keeps its date but no
  longer counts as coming up, and booking a paused round resumes it. To put the **whole job** on
  hold, use the same button at the top of the job page, or the small play or pause button beside the
  stage in the job tables: play means active, pause means paused, and hovering says which and since
  when. The job then shows **Paused** and for how many days, its interviews still to come are on
  hold, and Home stops suggesting work for it. Under **Prep by round** each round shows who it is with, when, what that kind of
  round usually tests, how many bank questions are tagged for it, its prep, and links to its
  interview page, cheat sheet and debrief. To sketch the process before you know dates or people,
  use the **+** at the end of the row of rounds: type each round's name and press Enter, one after
  another; suggestions come from a catalog of 41 kinds in five groups (Screens, Interviews, Panels
  and groups, Show your work, Closing; **SE favorites** shows demos, discovery role plays,
  presentations and 30/60/90 plans), and a name not in the catalog is kept as typed. **Add several
  at once** takes one round per line; the **Common** chips and **Browse all 41 kinds** add a kind in
  one click; **Add a round with all the details** opens the full form. Only the name is needed:
  who, when, format and notes go under **Edit this round** whenever you learn them, and **Mark as
  done** moves you past a round with no date or people (**Not done after all** undoes it). **Who**
  lists the people at the job's company (pick several for a panel); a name that is not there can be
  added to the company as a new person from the same box, or kept as just a name on that round. A round
  you have not booked has **Book it** (date, time, interviewers), which adds it to Interviews with its own
  interview page; an interview added any other way gets a round of its own. **Ask the AI to read
  the process** reads the job's transcripts, notes, your debriefs' next steps and any email you
  paste, and lists the rounds they mention, each with the words it came from; a round no document
  mentions is marked as the AI's guess and left unticked. Nothing is added until you press **Add
  what is ticked**. The same catalog is the **Asked in** list on questions.
- **The job's audit trail.** The **Job calendar** shows interviews, meetings you add, each stage or
  outcome change, and what you did on the job: prep steps ticked, transcripts attached, best answers
  drafted, interviews added, edited or moved by a calendar invite. **Full audit** lists all of it
  with filters, and **Export CSV** downloads it. The calendar's legend is a filter: pick Interview,
  Meeting, Stage change, Outcome or Activity to see the last three of that kind this month, and
  **Full audit** opens with the same filter, each type with the legend's icon. Only meetings can be removed. The trail names what
  happened, never the content: no notes, answers, pay or cover letter text. Activity from before
  v0.21.0 is not in it.
- **Transcripts on each interview.** Open **Attach a transcript** under an interview to add its
  transcript or your notes. It is filed with that interview's job, date and interviewers; run
  **Extract questions** and review them as for any import. The interview then lists each question,
  who asked it and their role, your answer and its best answer. **Draft best answers** writes a
  draft for each one from your verified facts only (check and verify them in the Library), and
  **Suggest prep questions** proposes what the next round may ask; tick the ones to add to your bank.
  Interviews are numbered in date order and collapsed: click the number to open one, and click a
  column header to sort. **Transcript and questions** starts collapsed too; click it to open. In **Write your debrief**,
  **Fill in from the transcript** has the AI read the transcript and fill in *What they asked and
  what you discussed* as a short synopsis (one line per topic) plus any next steps they mentioned.
  It stays a draft until you check it and press **Save debrief**.
- **Prep steps for each round.** Each booked round has its own **Prep steps** under **Prep by
  round**, built for that kind of round (a case study and a recruiter screen do not share a list) or
  from what the round's documents ask for once the AI has read them. Every round also has the
  cheat sheet, the logistics check, the debrief and the thank-you notes. The steps are a board with
  a column per day counting back from the interview and today marked. The **Do now** line above it
  names the step to do first, with **Mark done** and what comes next. A finished day folds into a
  thin strip; click it to open it again. The **Show** pills pick out one kind of step: Kind,
  Document, Yours or Every round. A round not booked yet has no board until it has a date.
  - A step whose date has passed shows as **Do now**; it only turns **Overdue** once the interview is
    less than 24 hours away, since invites often arrive a day or two ahead. Debrief and thank-you
    notes are overdue once their own date passes.
  - Steps the app can see (a cheat sheet for the interview, a practice answer, a debrief) tick
    themselves; tick the rest by hand. Job-wide steps (your CV, the job description, the company
    brief) count once, on the job's first booked round.
  - **Edit steps** lets you reword a step, change its day, move it, take it off, bring it back or
    add your own. **Reset to the typical steps** undoes that and keeps your ticks. **Use these for
    every round of that kind** saves the days, the order and the steps you added or took off for
    every job; **Roles**, Rounds shows what is saved for a kind and can clear it.
- **What the AI sees.** Each job has a brief that is sent with that job's AI calls and no other
  job's: the role and next interview, the job description's competencies, the company research,
  your debriefs (newest first, including what went well), **Interviews: what they asked**, **Who
  you meet next** (the next round's people and what you know about them), About the job and your
  own notes for the AI. The company research is the newest brief with what Dig deeper added to it;
  **Sections of the brief** under that row (or the switches on the This company tab) choose which
  of its sections go in. Every line is marked with where it came from (job, job description, web
  research, you). The limit is 8,000 characters (about 2,000 tokens) with up to five sections on,
  and grows by 1,000 for each section on beyond five, up to 16,000. A bar at the top shows how much
  of the limit each section takes.
  - Each section has a **weight**: Off, Low, Normal or High. When the brief is over its limit, Low
    sections are trimmed first, then Normal; High is trimmed last. Debriefs start on High.
  - Debriefs, the questions interviewers asked and company research can be sent as a **digest**
    (a short version the AI writes when you save them, or when you press **Write digests**) or in
    **Full** (the text tidied as Markdown with nothing reworded, no AI). Digests can be edited, and
    show when their source has changed since.

  It shapes relevance and emphasis only: suggested answers still cite your verified facts and
  nothing else, so nothing in the brief becomes a claim about you.
- If the same role at the same company already exists, from an earlier import or job description,
  the interview is added to it rather than starting a second job.

### Step 2. Import your interviews

**Interviews, Import.** Pick **Transcript**, **Notes** or **Recording** at the top. For text, paste it or
upload `.txt`, `.md`, `.docx` or `.pdf`: transcripts, your own notes after an interview, or rough bullet
points. Then pick the job and, under **Interview**, which of its interviews this is from, or **+ Add an
interview** to add a new one with its name and date. The interviewers fill in from the interview you
picked; edit them or add someone. The buttons beside **Title** pick its title: the sparkle uses the
suggestion (the company and the interview's name), the file icon uses the file's name, and the pencil
lets you type your own. The box always shows the title that will be saved. Anyone listed joins that interview's panel and the company's people,
and questions are tagged with them. With no interview picked, the names only help extraction.

- The file is encrypted on disk as soon as it arrives. Nothing is sent anywhere yet.
- **Extract questions** sends the text to the AI, which returns each question, who asked it, and
  your answer.
- **Also make** (only when the import is tied to an interview): tick a debrief summary draft,
  thank-you note drafts, prep questions for the next interview, or best answer drafts. You can tick
  them on the Import page or on the Extract step; each is one more AI call. The debrief and
  thank-you drafts are made right after extraction. Prep questions and best answers wait until you
  save the review. The source's page shows how each went, and the drafts are on the interview's page.
- **Review** before anything reaches your bank: untick anything you were not asked and fix wording.
  A question worded like one you already have shows up to three look-alikes, with how alike each
  is: merge it into one of them or keep it as a new question.
- **Suggest categories** (above the questions) asks the AI to tick the categories from your list
  that fit each question, the same way extraction does. Use it on a review extracted before you had
  categories, or after you add some. It adds to what you picked and keeps your edits and ticks.
  Add a question has the same button for the question you are typing.
- **Combine a follow-up** with the question it followed (the box beside **Keep**, which lists the
  question it followed first): when they asked for more on your answer, the two are saved as one
  question. Your answers join in order, each follow-up's question in brackets before your reply, so
  grading and practice see the whole exchange. Edit the main question's wording to cover both.
- **Recorded interviews** (Recording on Import): upload a whole interview recording (`.m4a`, `.mp3`,
  `.wav`, `.webm`, `.ogg`, `.flac`). It is encrypted, transcribed on this computer, split into paragraphs
  at long pauses, then goes through the same extraction and review. Only import recordings everyone
  in them agreed to; the form asks you to confirm.
  - **Who said what from the recording.** The import also measures how loud each word is, on this
    computer. When you record a call on your own computer, your microphone is much louder than the other
    side, so loudness tells your voice from theirs word by word, even mid-sentence, without the AI.
    With an AI service, the AI names who is who (and which interviewer, on a panel). Lines the audio
    can't settle are marked **Check** on the transcript instead of being guessed. A recording made
    by the meeting service (Zoom, Teams) has both sides at the same level, so it falls back to
    the AI reading the text. For a recording imported before this, use **Tell speakers apart from
    the recording** on its page (it needs the times first: **Get times from the recording**).
  - **Telling voices apart.** Loudness misses your quiet replies (your mic level drops while the
    other person talks) and doesn't work on a meeting service's recording. Voice separation tells
    the two voices apart by how they sound: download the voice models once in **Settings, Speech,
    Voice separation** (about 46 MB), then press **Tell voices apart** on a recorded interview. It
    runs on this computer, about ten minutes for an hour of audio, then labels the speakers again with
    voice and loudness together. Where the voice says one person and the loudness the other, the
    lines are marked **Check** so you can play them. It needs the words' times (**Get times from the
    recording** first, for an older import).
  - **No AI service?** The louder voice is taken to be you, which holds when you recorded the call
    on your own computer. Use **To check** to play the lines the recording couldn't settle. If you
    already have a cleaned-up transcript that names each turn, import that instead (next point).
- **A transcript that already names each turn** (`Name: words` lines, with or without a time, or a
  time and a name above each turn, as Teams and other meeting tools export them): its page offers
  **Use the names in the transcript**. It needs no AI service and sends nothing anywhere; the names
  and times come out of the words, lines above the first turn go to a **Notes** speaker, and **Undo
  speaker labels** puts the text back as imported.
  - **Checking marked lines.** Click **To check** on the speaker pills to see only the marked lines.
    Each has **Play** (a few seconds of the recording, decoded on this computer), **Keep**, a button for
    each other speaker, and **Split** for a line where both of you talk (click the word where the
    other person starts). **Save speakers** to keep your choices.
  - **Word fixes.** When you fix a misheard name (click the words, or Find and replace) and save, it
    goes on **Settings, Word fixes**, and later recordings get the right words. A fix stays with that
    company; a fix for every company waits for a second transcript or your approval. Whisper models
    are also told the company, the interviewers and your fixed words up front. **Fix words from your
    list** on a labeled transcript applies the list to one you imported before.
- **Questions, Imported sources** lists everything imported and any source still waiting for review.

### Step 3. Build your profile

**Profile** (your photo at the top right). Upload your CV (`.docx`, `.pdf`, `.md`, `.txt`), then use
**Import from LinkedIn**.

- **Extract facts** sends the CV text to the AI, which returns facts such as
  "Cut invoice disputes by 28% in two quarters."
- **Import from LinkedIn** takes either file LinkedIn gives you:
  - **Data export ZIP** (recommended). On linkedin.com: Me, Settings & Privacy, Data privacy,
    Get a copy of your data (some accounts show Download your data). Pick the specific data
    option, tick the profile items, and request the archive; LinkedIn emails a link, usually
    within minutes. The ZIP is read on this computer and only its profile files are opened
    (profile, positions, education, skills, certifications, languages, honors, projects,
    volunteering, recommendations received). Messages, connections and ads data are skipped and
    never stored. Roles, degrees, certificates and skills become one fact each. Job descriptions
    and your About section are split into facts by the AI if you tick the box, or line by line
    on this computer if you don't.
  - **Profile PDF.** In a browser: Me, View Profile, More, Save to PDF. Its text goes to the AI
    (email addresses, phone numbers and links are removed first). It has no recommendations.
  - Everything arrives **unverified** and marked with where it came from. Facts already in your
    profile word for word are skipped, so importing again does not double them.
  - **Recommendations** are kept as quotes with the author's name ("Jordan Avery, VP Operations
    at Halcyon Freight wrote ..."), never as claims in your own voice. Hidden ones are skipped.
- **GitHub and portfolio.** Add your GitHub user name and a portfolio address with **Edit profile**
  (it opens inside the Profile card). Then, in **Import from GitHub and portfolio**, press **Read
  GitHub** or **Read portfolio**. GitHub is read through its public API with no sign-in (your
  profile, the repositories you own, the READMEs of the top four by stars); the portfolio is the one
  page you saved, links on it are not followed. The text is saved under Imports and sent to the AI,
  which pulls out facts. They arrive unverified, like a CV's. Pages drawn only by JavaScript have
  little text to read.
- **Similar facts.** Every import that adds facts (CV, LinkedIn, playbook proof points) compares
  each one with the facts you have, on this computer. One that looks like a fact you have is
  added but shown next to it under **Similar facts to decide**: **Keep mine** drops the new one,
  **Use the new wording** rewrites yours (it keeps its verified mark; answers that cite it are
  flagged for a re-read), **Keep both** clears the flag. Until you choose, the new fact can't be
  verified, alone or in bulk. **Check for similar facts** looks through facts saved before, so
  repeats from earlier imports can be cleaned up the same way; answers citing a fact you drop
  move to the one you keep. That check matches shared words on this computer. **Ask AI too**
  also finds the same claim worded differently ("Built the team from scratch" and "Hired the first
  fourteen engineers"): it sends the type and text of your facts to the AI in one request,
  and each repeat waits under Similar facts with the AI's reason. Nothing changes until you decide.
- **Add a fact yourself** shows facts you already have that look like what you are typing, before
  you add it: add it anyway, or put your new wording on the fact you have.
- **Verify** each fact, or tick several (or a whole group) and use **Verify selected** once you
  have read them. **Delete selected** removes the ones you don't want, such as old skills. Edit
  any fact that is not quite right first.
- Suggested answers may only cite verified facts. Anything else is marked as a gap, so the more you
  verify, the more useful the feedback.
- **Your CVs.** Keep one CV or several (say one for enterprise roles and one for leadership
  roles): give each a name when you upload it, or **Rename** it later. Each CV shows its file,
  its facts and the jobs you sent it for, with **Download**, **Rename**, **Replace with a newer
  version** and **Delete**. Uploading the exact same file twice is refused.
- **Replacing a CV** keeps its name, moves the jobs that used it to the new file and deletes the
  old file. You choose what happens to the old CV's facts: keep the verified ones and delete the
  unverified ones (the default), keep them all, or delete them all. Tick **Extract facts from the
  new CV now** to send the new text to the AI at once; facts you already have word for word are
  skipped and look-alikes wait under Similar facts.
- **Delete** on any import (CV, LinkedIn, playbook) asks the same question about its facts before
  deleting. Deleting a playbook keeps the questions, answers and lessons it added in your bank.
  Answers that cite a deleted fact are flagged for review.

### Step 4. Tidy the question bank

**Questions.** Every question in your bank in one table, a page at a time (10 rows to start, or 25, 50 or
100; pick under the table). Each row shows your best score and whether the question is new, due for
review or practiced; **Practice** next to a question starts a session on just that one. A
question's type decides which rubric scores it, so set it carefully during review in Step 2.

- **Lists on the left.** Ready-made lists with counts: Never practiced, Due for review, No answer
  yet, Asked 2+ times, Needs my detail, Ready and Added this week, then every type, category and
  company. Click one to filter the table (it keeps your other filters); click it again to turn it
  off. **All questions** clears every filter.
- **Filters.** Search, Category, Company and Status sit on the bar; **More filters** holds type,
  theme, round, region, prep, asked by, job, answers and the rest. Each filter that is on shows as
  a chip above the table; click a chip to remove it, or **Clear all**.
- **A question's panel.** Click a question to open it on the right: its answers, other wordings,
  categories, theme, rounds and regions (with **Save**), where it was asked, and **Practice**. The
  arrows step to the previous or next question on the page; the cross closes it.
- **Group.** Turn on **Group** to put the list in groups, by category to start; pick another
  grouping (type, theme, company, job, round, asked by, region, status, prep) beside it. A question
  sits in the group of its first value, so a question in two categories shows once. Each group
  heading shows its size, how much of it you have practiced and **Only this group**.
- **Saved views.** **Save this view** (bottom left) keeps the filters, sort, grouping and rows per
  page under a name. Saving with a name you already use replaces that view; the bin deletes it
  (the questions stay).

The table shows the **Company** and **Job** each question was asked for (the job links to its
page) and the **Round**: the interview on the job page it came from, numbered as in that job's
Interviews table. Round is only known when the transcript was attached to an interview; a
question merged across several interviews lists each one. **Asked in** (the chips under a
question) is different: the kinds of round you or a playbook tagged it with.

**Categories.** Each question can be in one or more of your own categories: what part of the job
it tests, such as Hiring, Coaching, Enablement or Demo capability. This is separate from the type
(behavioral, situational…), which says how it is asked and scored, and from a playbook theme.
A new vault starts with a short list; **Questions, Categories** is where you add, rename, recolor,
describe, merge, archive or delete them. When the AI extracts questions it ticks the categories
it thinks fit (marked with a spark) and, when none fits, suggests a new name that joins your
list only if you click **Add**. Set them per question in its panel (click the question), under **Categories, theme, rounds and
regions**, when adding a question, or in bulk; the **Categories** column and filter show them.
Each category also shows which of your roles test it.

**Roles.** **Jobs, Roles** (a tab beside Categories) lists the kinds of job you go for. Add a role
from a listed one (Sales Engineer, Network Engineer, Teacher…) or your own name, with a level and an
optional industry; it starts with the categories that role and level usually test. Each role's
page has:

- **Categories this role is tested on:** each one **Core** (every interview tests it) or
  **Sometimes**, in your order (arrows move them), with its number of questions, how often they
  were asked in your interviews and at how many companies, **coverage** (the share with a verified
  best answer) and **Practice**, which starts one question from that category, never practiced
  first. Add any category, or **Add the usual ones for this role**.
- **Gaps for this role:** core categories with no questions yet, or under half answered.
- **Role setup** and **Cheat sheet structure:** the role's level, hands-on share, industry and
  specification, and the sections its jobs put on their cheat sheets. **Edit setup** and **Edit
  structure** open the same six steps a job has (see Structure by role below).
- **Jobs using this role:** link a job to the role, or stop using it. A job that uses a role lists
  the role's categories first when you review its transcripts.

**Tag many at once.** Tick questions (or **Select page**, then **Select all N that match** for
every question the filters show, on every page), press
**Tag selected**, then add, remove or replace categories, set a theme, add, remove or replace **Asked in** rounds, and optionally
change the type. **Where it was asked** sets the job (pick a company first to narrow the list),
the round (that job's interviews) and who asked, from a list showing each interviewer's title and
part in the process, or someone new with their title. **Add** keeps what each question already
has; **Replace** makes this the only place it was asked and removes earlier links to transcripts
(the transcripts stay). You can tag a company without a job, or add a new company from the
**Company** list. **Region** (Global, NAM with East/Central/West and their north and south halves, LATAM, EMEA, APAC, or your own; filtering on NAM or NAM East also finds the regions under it) and **Prep status**
(To do, Working on it, Ready, Skip) can be set the same way. Prep is yours to set; **Status** is
still worked out from your practice. You confirm before anything is saved.

**AI categories.** Press **AI categories** above the table to have the AI set categories instead
of ticking them by hand. Pick the ticked questions, every question in the list with no category
yet, or the whole list. The AI reads each question and the start of your own newest answer to it
and adds up to three categories from your list. It never takes a category off, and by default it
skips questions that already have one. When nothing on your list fits, it names a new category in
the notice; tick **let the AI add a new category** to have it added to your list instead. It runs
in the background, saving as it goes. Filter **Category** by *none yet* to see what is left.

**Answers.** The **Answers** column says what each question has: how many answers you gave
(from interview transcripts and practice), whether you have a best answer (draft or verified) and
whether the AI wrote an AI answer, with its gap count. **Answers** under a question opens them all in a full-width row below it;
**Show answers** at the top opens them for every question on the page.

**AI answers.** Tick questions (or none, to use the whole list) and press **AI answers**. Pick the
ticked questions or every question in the list, Classic STAR or Outcome first, and whether to skip questions
that already have an AI answer. The panel shows how many answers it will write, the expected cost
at list price (from your recent answer runs once there are some, otherwise a typical answer) and
roughly how long it takes, before anything is sent. The AI writes each answer in your voice from
your **verified facts**, your own newest answer to the question and the question's job brief.
Unverified facts, including those just extracted from your CV, are never used: verify them on
Profile first. Every claim cites a fact or is outlined as a gap for you to fill. The run happens
in the background, three questions at a time, and each answer is saved as it lands; locking the
app stops it, and running it again with Skip ticked finishes the rest. **Save to My best answers**
copies an AI answer into the library as a draft to edit and verify there; it never replaces a
verified best answer.

**Questions, Patterns** groups the questions from your real interviews by the interviewer's part
  in the process (Recruiter, Hiring manager...) or by the kind of round, and shows each group's
  question types, categories and most-asked questions. Each group says how much it rests on:
  **One interview**, **One company**, **Early signal**, or **Pattern** once it has 4 interviews at
  two or more companies. **Asked at more than one company** lists the questions two or more
  companies asked, with who asked them and in which rounds. Worked out on this computer; nothing is sent.

**Calibrate, Next round** puts the interviews that led to another step beside the ones that didn't,
and compares your scores, how you answered, the lessons you followed and the stories you told.
Every line shows both averages, how many interviews each rests on and a dot per interview (a number where several share a spot).

- **How an interview is read.** Passed: a later interview followed on the same job, or the job
  reached an offer. Not passed: the last day of interviews on a job that didn't select you. The rest
  wait. The table at the foot of the page says how each one was read; pick **Passed**,
  **Not passed** or **Don't count it** where that is wrong, such as interviews that were booked together.
- **How much to trust a line.** With fewer than 3 interviews on either side it says **Too few to
  say**. Above that, the app counts every way the interviews could have been split:
  **Early sign** means luck alone would split them this cleanly at most 1 time in 5, **Worth a look**
  at most 1 time in 20. Comparing many things makes some lucky hits certain, so the page says how many to expect.
- **Compare one kind of round** once you have enough of them: a recruiter screen is short and often
  passed, which can make short answers look better than they are.

Worked out on this computer; nothing is sent.

**Sorting.** Click any column header in a list table, here or elsewhere in the app, to sort by
it; click again to reverse and a third time to go back to the page's own order. The sort is kept
in the page address, so a reload or the Filter button keeps it. On the Question bank the sort
covers every page and takes you back to page 1.

### Step 5. Target a job

**Jobs** has two tabs. **Job Pipeline** is the table of your jobs, with a **Job description ·
readiness** column; click a job's readiness to open it in **Job Fit**. **Job Fit** lists every job
on the left with its readiness and shows the picked one on the right. A job with no job description
gets an add form right there (paste, or `.txt`, `.md`, `.docx`, `.pdf`); **Add a job description**
at the top of Jobs does the same with a job picker. A job description added with the job is
already there. Then **Analyze with AI**.

- Adding a job description organizes it as Markdown on your computer, with no AI and no change to its
  wording: a `.md` file is kept as written, a Word file keeps its headings, bullets, numbered lists,
  bold and links, a PDF gets headings from larger or bold lines and bullets from bullet marks, and
  pasted or `.txt` text gets headings, bullets and bold lead-ins. The posting shows formatted, and
  **Download .md** always gives a Markdown file (Word and PDF uploads also keep an **Original**
  link). A job description added before v1.31.0 has an **Organize as Markdown** button.

- The AI reads it, with your bank's question wording (not your answers), and returns the
  competencies it tests, how relevant each bank question is, and up to ten predicted questions you
  have not been asked yet. Those join your bank, marked as predicted.
- **Readiness** per competency is a third for having questions that test it, a third for the share
  of those you have practiced, and a third for a verified best answer to one of them. The job's
  readiness weights them Core 3, Important 2, Nice to have 1 (2 for ones you added).
- Every card on Job Fit folds: click its title to close it, again to open it. The app remembers
  closed cards in this browser. Competency names show with each word capitalized.
- Switch between three views with the icons at the top right (hover one to see its name; the app
  remembers your pick): **Readiness** (the numbers, competencies with no questions yet, then a card
  per competency), **Side by side** (the posting with the phrase the AI used as evidence for each
  competency marked; click a phrase or a competency to see its questions) and **Matrix** (every
  question against every competency; an empty column is a gap).
- **Job description & competencies** has three tabs: **Posting** (the job description),
  **Competencies** and **Replace**. Competencies show as Markdown: a heading per weight (Core,
  Important, Nice to have, or Yours for ones you add) with the posting's words quoted under each
  name. **Edit as Markdown** opens the text with a live preview; move a competency under another
  heading to change its weight. Analyzing again replaces your edits.
- **Questions for this job** works like the Question bank: search, filters (competency, relevance,
  practiced, best answer), quick lists (never practiced, no best answer, predicted), **Group** by
  competency, the eye to open every best answer on the page, and pages of 10, 25, 50 or 100. The Matrix
  shows the same page. Tick up to ten questions and **Practice ticked** to practice just those.
- **Practice for this job**, in the left column, draws only questions rated for that job, and
  scores with its competencies in mind.

### Step 6. Set up the company and research it

**Jobs, Companies** lists every company, with its jobs, how many people you have there, and the
date of its last research brief. Click a company to open its page:

- **Jobs**: every role at the company (a company can have several), with its stage and next
  interview. **Add a job here** opens Add a job with the company already chosen.
- **People**: everyone you meet there, grouped by their role in the hiring process (recruiter
  first). Add a person with their title, team, role in the process, LinkedIn link and notes. Open
  a person to edit them, read their LinkedIn **Save to PDF** into a short summary (the PDF is not
  kept), see the interviews they were in, and open the questions they asked. If the same person
  was added twice under slightly different names, use **Same person as** and **Merge into them**:
  their interviews and questions move to the one you keep. Interviewers you name on a job or that a
  transcript finds are added here too, and the company's people are suggested by name when you add
  interviewers to a job.
- **About** *company name*: what they do, HQ, website, space (the icon: General, Legal, Healthcare and
  about 35 more; type in **Find a space** to narrow them), color, founded, size, ownership and
  funding, CEO, and your notes, two to a row. A research brief fills in any of these that are empty;
  **Fill details** looks up only these details (a short web search, handy for a brief written before
  the brief gathered them); **Edit** changes any of them. When research finds a value that differs
  from yours, the card lists it: tick the ones to use and press **Use ticked details**. Yours are
  never replaced otherwise.
- **Interview pack**: the general guide a company gives every candidate. See below.
- **Research brief**: ask the AI for a brief (and optionally pick the role it is for).

Click a card's title to open or close it; each stays how you left it. Interview pack and Research
brief start closed.

Adding a company or a person you already have under a similar name (case, punctuation and endings
such as Inc. are ignored) points to the existing one first, so nothing is added twice.

For the interview pack:

- **Add content** takes documents (several at once), links (one per line) and pasted text, such as a
  recruiter's email. Files are encrypted in the vault.
- Click an item to open it in the section. PDFs, pictures and web pages show as they are; Word, HTML
  and text files show as text. Any other file is kept to download.
- Links are read from your computer when you add them, and a link to a PDF is saved as a copy. Some
  sites do not let other apps show their pages: you then see the text saved from the page, and
  **Open in a new tab** shows the page itself. **Read again** fetches a link afresh. A page behind a
  sign-in cannot be read; paste its text instead.
- **AI Assessment** sends the pack's text to the AI and lists the interview stages, what they look
  for, how to prepare, practical details, company facts and questions you could ask. Tick **Show the
  words each line comes from** to see the source; a line whose words are not in the pack is marked
  **Check this**. Scanned PDFs and pictures have no text, so they are skipped. **Out of date** means
  the pack changed since.
- The pack also shows under Artifacts on every job at the company, where **Replace** and **Delete** change it for all of them, its links under Links, and the **Interview pack** column
  on the Companies table opens it.

For the research brief:

- Claude, or the online model you picked for **Company research** in Settings, searches the web (up to 5 searches)
  and writes a brief with every source listed. An answer that names no source is not saved.
- **Dig deeper** (the button beside **Write a fresh brief**) opens the extra research: tick up to four topics (such as Competitors, Layoffs and restructuring, Sales and
  go-to-market) and type a phrase to search for. **Write a fresh brief** includes them as extra
  sections; **Add to this brief** researches only them and adds them to the current brief as
  sections marked Added. **Added research** lists each addition, with **Remove**.
- Hover over **Write a fresh brief**, **Fill details** or any other button that runs AI in the app to
  see when it last ran.
- **Search this brief** keeps only the sections that mention what you type, open, with the words
  marked.
- Only the company name, role title and the topics and phrase you picked are sent; nothing from your
  transcripts, CV or answers.
- Check anything important against its sources. Your own notes on the company are stored encrypted
  and never sent.

#### Cheat sheet for each interview

**Job page, Artifacts, Build beside the interview under Cheat sheets** (or Build cheat sheet beside an upcoming interview).
Each sheet is stored with its interview, listed on its job, and gathered on **Interviews, Cheat
sheets**, which also lists upcoming interviews that don't have one yet. Use **Show by** there to list
sheets by date (Upcoming, then Past meetings), by Company, by Role (job) or by Round (kind of round,
such as Recruiter screen). Once a job is closed, or its offer is answered, its sheets move with it to
**Closed jobs** at the bottom of the page. To keep a sheet you already
have (an earlier meeting, or one you built), use **Attach a sheet you already have** on either page and
tie it to the job, the company, one of the job's rounds (even one with no interview booked yet) or one of
its interviews (an interview's sheet shows under that interview's round too; a sheet tied to a job can be
moved onto one of its interviews later). When a sheet has an update, use **Replace** beside it under the job's
Artifacts, or **Replace with a newer version** on the sheet's own page; **Undo last change** goes back. Under a job's Artifacts, an interview with no sheet yet offers
**Attach** beside **Build**, which opens the form with that interview picked. A sheet attached to a
round counts for that round's interview too. Picking a round or an
interview fills in a name and, when it has one, the meeting date; what you typed yourself stays. An
interview's own sheet always uses the interview's date. Click a round in **Rounds** to see its artifacts: cheat sheets
and the transcripts from its interview; the file itself is kept, encrypted,
under Original file (HTML with scripts switched off there; **Open in a browser tab** runs them). One page per interview: your
20-second intro, company snapshot and news, what they sell, terms, who you're meeting and how to
read them, knockout risks, a check of what you said in earlier rounds, expected questions,
questions to ask, industry basics and a first-90-days plan. It prints on one landscape page (Print or save as PDF).

- **Who you're meeting:** on each interviewer's LinkedIn profile choose More, then Save to PDF, and
  upload it. Email, phone and links are removed before the AI reads it. Only a short work-history
  summary is kept, never the PDF. A PDF under another name is refused.
- **Three ways to make the sheet, picked each time:**
  - *Generate:* the AI searches the web (up to 12 searches) for the company, the interviewers (by
    name and public role) and what their team owns, plus the role's posted pay range and the
    company's public hiring process, then writes the sheet from your verified facts. Company research
    is reused for 7 days; a round with a new interviewer adds a short search (up to 4) on that
    person and their team. When the company has a research brief, **Research on file first, search
    only for gaps** (the default) takes the company lines from the brief's sections, including what
    Dig deeper added, and searches only for the interviewers and their team, for added sections the
    brief does not cover, and for recent news when the brief is more than 7 days old. **Fresh web
    search for everything** ignores the brief. Sections switched off under **Cheat sheets** on the
    job's This company tab are left out.
  - *Prompt pack for claude.ai:* copy the prompt into claude.ai, then paste the reply (or upload the
    HTML or PDF it made) back. This also imports cheat sheets you made before.
  - *From what's in the app:* no web search; uses the company research already saved.
- **A sheet too long for one page** (a study guide, say) opens as the file you attached, and its page
  gives two ways to use it. **Open in a browser tab** shows the whole file with its buttons and
  quizzes working. **Shorten to one page** has the AI pick and tighten the most useful lines from the
  file's text into a sheet you can edit and print. Before it runs, the page says what is lost, what
  is sent and a rough cost. The result is labeled as shortened by AI, the file is kept, and **Undo
  last change** brings the file view back. A line with a figure the file does not have is dropped;
  check the rest against the file before you rely on it.
- **Structure by role:** a job's sheets can be written for the kind of job it is, instead of
  assuming a sales leadership role. On the job page, under Cheat sheets, open **Set the structure
  by role** (or the link above a sheet). Six numbered steps, closed until you open one:
  1. **Role:** pick one of your roles from the Roles page (the job then follows it), a listed role
     (Sales Engineer, Network Engineer, Security Engineer, Forward Deployed Engineer, Professional
     Services Consultant, Teacher and more), or enter your own.
  2. **Industry** (optional): adds that industry's terms, its rules and who the customer is.
  3. **Level:** Individual contributor, Player coach, Manager of people or Executive, each with
     example titles, and a **hands-on share** you can set for any level. The share decides how many
     story cards are about your own work and how many about leading, and whether technical
     sections start on.
  4. **Specification** (optional): what the work is, what interviews test, what good looks like and
     what to leave out, in your words. This is what the AI builds the structure from.
  5. **Sections:** a tick and an editable line for each part: what stories are called, proof
     numbers, knockout risks, the band for hiring-manager rounds, the band for technical rounds,
     Your point of view for executive rounds, Topics and depth, Fundamentals to refresh, Compliance,
     Industry terms, Their tech stack, what "meet the team" means, and one section of your own.
  6. **Review and save:** save it for this job only, or **Save as a role** on the Roles page, which
     this job then follows. Saving under the name of a role you have replaces that role's structure.
  - **A job that follows a role** uses the role's structure and changes when you edit the role.
    Changing any step on the job gives it its own version, which the role no longer changes;
    **Follow the role again** at the top drops that version. Deleting a role leaves each of its
    jobs a copy of the structure.
  - Two update buttons appear when you change the role or industry, and in steps 4 and 5:
    **Update, keep my edits and ticks** rewrites only the lines you have not edited and leaves
    every tick alone; **Update, overwrite everything** replaces all of it. With an AI service
    the proposal is the AI's and runs in the background; without one the app's own list for the
    role is used. **Undo the last update** puts the old structure back.
  - Sheets follow the profile only after you save step 6, and an update needs a fresh save. Sheets
    already built stay as they are until you build them again. What is decided in code from the
    saved profile, never by the AI at build time: which sections are on or off, the band's kind
    and heading, and the story split. The rules for figures, sources and verified facts do not
    change with a profile.
  - Two new sections can also be ticked on any sheet under Add sections: **Topics and depth** and
    **Fundamentals to refresh**.
- **Add sections:** on Generate and on From what's in the app, tick what this sheet should also
  have: **Industry terms**, **Company language** (their product names, phrases and values wording),
  **Compliance and regulation**, **Their customers**, **Their tech stack**, **Numbers to know**
  (their public figures next to your verified ones) and **Competitors**. **Your own section** takes
  a title and a line on what you want in it, such as "Partner ecosystem: their main resellers and
  how they sell with them". The choice is kept with the sheet, so building again offers the same
  ticks, and a section you add stays even on an interviewer sheet that would leave it off.
  - With Generate, research is asked to cover what you added (two more searches per section, up to
    six). When saved research is reused and never covered a section, a short search (up to six)
    runs for the missing ones only.
  - A section research finds nothing for is left off, and the page says "Nothing found for" with
    its name, instead of being filled with guesses. The same rules apply as elsewhere: a company
    figure needs a source, and a "Yours" line in Numbers to know needs a verified fact.
  - Your own section's title and request go to the AI as you typed them, so keep pay and contact
    details out. Its lines follow the company rules but have no checks of their own.
  - Each added section makes the page longer. The sheet warns when it runs past one printed page.
  - The prompt pack asks for the sections already added to the sheet.
- **Two pages, picked by the round:** a first screen gets the **company sheet** (snapshot, news,
  what they sell, terms, industry basics). From the hiring manager on, the sheet becomes an
  **interviewer sheet**, like one built by hand: the title carries the interviewer's name, **Who
  they are** in labeled rows (Now, Before, Education) from their LinkedIn PDF, **How to read them**,
  **What their team likely owns** (from job posts and team pages, marked as inferred), up to five
  **story cards** told for this interviewer, and only a short company block (four snapshot lines,
  four news items). The round's kind in **Rounds** decides; a "Round 2 of 5" tag is added for you.
- **Story cards** use your verified facts and best answers only. A story the round needs that no
  fact gives prints as a card to fill in ("prepare a story: ..."). Expected questions then point at
  "Story 2" instead of repeating it.
- **One page:** the AI is held to about 1,150 words, each page has its own line limits, and columns
  are evened out. If a sheet still runs long, the list above it says so.
- **No company research:** a sheet is never printed with silently empty company sections. If the
  search finds nothing, or From what's in the app has nothing saved, the page says **No company
  research. Run Generate, or add a research brief.** with a button to run the research. The rest of
  the sheet still spreads over three columns.
- **How to read them:** up to three lines on what each interviewer's background suggests they will
  test and what they are likely not expert in, from their LinkedIn PDF plus the research. Tagged
  "inferred" unless a source backs it. Needs at least one uploaded profile. Common ground and this
  read use professional overlap only, never politics, religion, family, health or age.
- **Web findings about an interviewer:** a line that rests on a web finding their LinkedIn PDF does
  not back (an earlier employer, a school or a title must match) is tagged "unconfirmed": it may be
  about someone with the same name.
- **Check what you said:** figures or claims from this job's earlier interviews (their transcripts
  and your debriefs) that conflict with a verified fact ("The transcript has 43%; the verified
  figure is 44%"), and claims no verified fact supports. Speech-to-text can mishear a number, so
  check the recording before you correct yourself. Elsewhere on the sheet the verified figure is
  always the one printed.
- **First 90 days:** for a hiring-manager round or later, a band with days 1-30, 31-60, 61-90 and
  the metrics you would report. For a case study or another show-your-work round it becomes
  **Likely prompt and structure**. First screens and offer steps get neither. The app decides from
  the round's kind in **Rounds**.
- **Expected questions** name the verified story each answer uses. A core competency with no
  fitting story prints as "fill in: prepare a story: ..." instead of leaning on a weaker one.
- **The intro** is at most 55 words and two numbers, so it can be said in 20 seconds. A generated
  intro is cut at a sentence end; one you wrote or imported is never cut, only flagged.
- **Lines to check:** after each build one small AI check, plus checks the app runs itself,
  list above the sheet any figure about you that no cited fact gives (also when reworded, such as
  "nearly 50%"), personal topics used as common ground, and an intro that runs long. Nothing is
  rewritten for you.
- **Second logistics line:** how the round is held and for how long, the company's office, and the
  posted pay range when research found one on the company's own job post. It comes from the app's
  records and is never sent to the AI. Your own pay notes never appear.
- **Marks:** a gray "fill in" tag is a claim about you with no verified fact behind it. On imported
  sheets, "not from a verified fact" and "no source" mark lines to check. Generated sheets leave out
  company figures that have no source. Small numbers point to the sources in the footer.
- **Save parts into the app:** expected questions into your bank, answer outlines into the Library
  as drafts, questions to ask into the interview's notes, sourced company lines into the company's notes.
  An expected question worded like one in your bank lists the look-alikes: file it under one of them
  or add it as a new question.

#### Questions to ask them

**Interviews, Questions to ask** keeps the questions you ask the interviewer, apart from the
Question bank. Tag each one by when in the process to ask it (Recruiter screen, Final round and
so on), who to ask (a role such as Hiring manager, or a title such as VP Sales), the company or
any company, and the kind of job, and add a note on what you are listening for. Filter, sort, and
tag or delete many at once.

The switch at the top right picks how the page looks, and the page remembers your choice:

- **Table**: every question with its theme, tags, how often you asked it and when you last did.
  Cards across the top filter by theme. It shows 10 rows a page to start (25, 50 or 100 under the
  table). **Edit tags and notes** and **What they said** open
  under the row. Tick questions to tag them, delete them, or **Add to an interview**.
- **By stage**: colored stage cards across the top. Every job's interviews sit under the stage
  they belong to, matched by the round kind on the job's hiring process or by the interview's
  name, so "Avery Lin - Hiring manager interview" lands under Hiring manager round together
  with the questions imported for it. A stage first shows all its questions, grouped by who to
  ask. The list on the left names its interviews, coming up and past: pick one to see the
  questions that fit it (the ones written for it first) and its list beside them. **Add to list**
  puts a question on it, and the arrows and the cross reorder or remove one. **Themes not on the
  list yet** shows what the list leaves out. The pencil beside the stage name renames the stage
  on every question in it; interviews of the same kind still land there.
- **Lists**: ready-made lists on the left (Never asked, Asked, Useful answers, On upcoming
  interviews, each theme, company and source), a compact table in pages, and a panel for the
  question you click, with what they said, the interview lists it is on and look-alikes.

Star an answer as **Useful** (in What they said) to mark one worth reusing in your own answers.

- **Start with 18 starter questions** gives you general questions that suit any job; edit,
  retag or delete them freely.
- **Import from cheat sheets** lists the questions to ask on your saved sheets, with look-alikes
  of ones you have pointed out first, grouped by cheat sheet; tick the ones to keep (**Tick all** /
  **Untick all** work on the whole list or one sheet) and **Import ticked questions**.
- Questions on an interview that are not in the library can be saved to it from the interview
  page, tagged with the company, the interview and the interviewers' roles.
- Everything here runs on this computer; nothing is sent to the AI.

### Step 7. Write your best answers

**Library.** On a scored answer, **Save as my best answer** puts the suggested answer in your
library as a draft (one per question per methodology).

- Open an answer to see **What's missing**: each sentence that still needs proof, numbered to match
  the amber ones in your answer. If the sentence is true, press **This is true, save it**: it goes on
  your Profile as a verified fact. Correct it in the box first if something is off, and your answer
  changes with it. You can also use a fact already on your Profile, add an example as the proof, or
  **Drop the sentence**. No AI is used.
- **Edit** shows each sentence with its proof under it. Click one to change its words, then answer one
  question on the right: confirm it is true, tick the fact that proves it, type other proof, or say it is a linking
  sentence that claims nothing.
- **Clean up my answer** has the AI tighten your answer in your own wording. **Write the best answer**
  has it start fresh from your verified facts, with your latest answer for wording and the job's brief
  as background. Both open a comparison that says where each line came from. Nothing is replaced until
  you press **Use this version**, which saves a draft. The AI never fills in a missing number or
  example: it stays marked as missing.
- An answer can be marked **verified** only when no claim is a gap.
- If you later edit, unverify or delete a fact, every answer citing it is flagged
  **Needs re-check**.
- **Seed from a document** imports answers you already wrote (an interview playbook, for example),
  keeps your wording, links claims to verified facts, and adds them as drafts after you review them.
- A playbook saved as a single **.html page** (sections of questions, each with a model answer and,
  optionally, an outcome-first version) is read on this computer instead, with no AI call. Each
  question keeps its theme, the rounds it came up in and its coaching notes. The answer becomes a
  Classic draft and the outcome-first version an Outcome first draft. Nothing is linked to a fact yet, so every
  claim is a gap until you link one. Importing a newer copy matches the questions you already have.
  A question worded like one in your bank, but not the same, lists the look-alikes: file the answer
  under one of them or add it as a new question.
  The **Question bank** can then be filtered by **Theme**, **Asked in**, **Needs my detail** and
  **Tailor per company**, and Practice can be started for one theme or round.
- The playbook's other panels are offered on the same review screen: **proof points** become
  unverified facts on your Profile, **answer upgrades** attach to their question (shown in Practice,
  Drill and on the answer page), and **lessons learned** go to Interviews, Lessons learned and show on
  every job page. Each item can be left out on its own, and anything like what you already have is
  pointed out first: a proof point like one of your facts (word-for-word repeats are skipped, look-alikes
  wait under Similar facts on your Profile), a lesson like one of yours (keep yours, use the new one
  instead, or keep both), and an upgrade that would replace the one a question has. After saving, **Link my facts** asks the AI which verified facts back each imported
  sentence. It never changes the wording.
- **Lessons followed.** On **Interviews, Lessons learned** open a lesson and give it a check: what
  counts as kept, what counts as missed, which answers it applies to, and whether it is judged in each
  answer or across the whole call. A lesson that is a belief ("Short demos beat long ones")
  is a reminder and is never scored. Tick **Score calls against this lesson** to turn it on; **Draft
  checks** writes a first version for lessons without one and saves it switched off. Then, on a past
  interview's **After the call** tab, **Check this call against your lessons** reads your own answers
  from the labeled transcript (their lengths are measured, not guessed) and shows, per lesson, how
  many answers kept it, where it was missed with the time and your words, and the best example. The
  **Lessons followed** card is the average of the lessons that came up, each counting the same. It is
  separate from practice scores, it is not calibrated against your own grading, and a quote appears
  only when the transcript really says it. The Lessons learned page lists every checked call.
- **Counted lessons.** Set a lesson's check to **Counted by the app, no AI** to have it counted
  instead of judged: filler words a minute, words before the answer starts, seconds an answer runs,
  hedges in one answer, or figures in a longer answer (100 words or more), each with a number you pick.
  It needs no key and no button: every labeled call shows it at once, past calls included, and
  changing the number or your words in **Settings, Words counted** rescores them all. Because it joins
  the average, adding one changes the **Lessons followed** percentage on calls you already have.
  Filler words are rated against an even speaking pace of 150 words a minute. When an interview has
  two transcripts, the one that kept "um" and "uh" is counted; when the only one left them out, a low
  count is shown but not credited as kept.
- **Possible lessons.** The right column of **Lessons learned** shows what your own calls suggest you
  add, with no AI: counts that go past their limit, rubric parts that average under 3 of 5 on answers
  already scored (your own score wins where you changed the AI's), and do-better points from your
  debriefs. A count or a score must show in two calls; one seen once waits under **Seen in one call
  only**. Open a row for each call's number and where it showed. **Add** makes it a lesson: a counted
  one starts at once with the number shown, one for the AI to judge arrives with scoring off. **Same
  as** marks it as covered by a lesson you have. **X** dismisses it, and a count or score comes back
  only when it gets a quarter worse. A debrief point dismissed here is kept for its job only, as on
  the job's Lessons tab. **Look deeper with AI** is optional: the AI reads your own answers from up to
  six recent labeled calls for habits counting can't find. Each finding must point at a real answer,
  and running it again replaces the ones you haven't decided on.
- **Lessons on a job.** A job's **Lessons** tab opens with four cards: lessons followed in this job,
  the trend from the first checked round to the latest, the lesson missed most, and debrief points
  waiting to become lessons. **Focus for the next round** picks up to three lessons you missed in
  this job's calls, with what happened, why it matters for that kind of round, a **Drill** button
  and **Add to prep**. **Lessons by round** (folded at first) shows each lesson kept, partly kept or
  missed in each round, with the quote on hover. **Check N rounds** checks every done round with a
  labeled transcript in one go, and skips a round already checked unless its transcript or your
  lessons changed. Do-better points from your debriefs wait in their own list: add one as a
  lesson, mark it the same as one you have, or keep it for this job only. A practice session
  started from a lesson shows that lesson at the top while you answer.
- **Settings, Practice timer** sets when the recording clock turns amber and red (60 and 90 seconds
  by default). **Random question** on the Question bank practices one question from the current list.

**Practice, Drill** is a flashcard drill: see the question, answer aloud, reveal your best answer,
rate yourself. Misses come back in ten minutes; answers you know are spaced further apart. It can be
limited to one targeted role.

### Step 8. Check your story coverage

- A **story** is one real event from your work: the situation, your task, what you did and the result,
  ideally with a number. An answer is your reply to one question; one story can be told to many
  questions. Short or opinion answers are fine as answers, but they are not stories.
- **Questions, Stories** is where you keep them. Write one with **New story**, start one from an
  achievement on your Profile with **Draft from an achievement**, or press **Draft from my answers**:
  The AI reads your best answers that tell no story yet and are at least 60 words long and proposes
  stories, or says an answer tells a story you already have. Nothing is saved until you press Save, and
  your answers don't change. Each story shows how finished it is: Complete, a part missing, No number
  in the result, or Only a title so far. Link the answers that tell each story under the editor.
- **Calibrate, Story map** lays your stories against a role's competencies. A story proves a
  competency when you tagged it, or when an answer that tells it answers a question tied to that
  competency. Pick a competency to see its stories and questions on the right. It shows competencies
  with no story, those with only one, and stories carrying too much on their own. Answers that tell no
  story are not on the map. Worked out on this computer; nothing is sent.
- Fill the gaps here before you practice: a competency with no story is the one to write next.

### Step 9. Calibrate the scorer

**Calibrate, Scoring** has three tabs in order: **Rubrics**, **Review scores** and **Check the
scorer**. Scores read **Uncalibrated** until
the check passes. Nothing is blocked by it. The rubrics themselves (dimensions, weights, targets)
are described in [rubrics/README.md](../rubrics/README.md).

**Review scores (the quick part)**

1. Answers from imported interviews wait unscored. Press **Score all**: the card shows how many,
   the estimated cost and time first. The AI scores each with the newest Classic rubric for its
   question type, a few at a time, in the background; you can leave the page.
2. Open **Review the next answer**. Each dimension shows the AI's score and reason in a dashed box,
   with your score preset to the AI's. Change any you disagree with and add a short note on why.
   **Agree with all and next** (or the A key) keeps the AI's scores; **Save and next** (S) saves
   your changes. The metric cards count what is waiting, agreed and changed.
3. Each answer shows its **Delivery facts** beside the rubric, and the list has columns for
   fillers, length, lead-in, hedges, I vs we and numbers, with filters such as **Fillers over
   target** and **No numbers**. Imported answers are counted as written, since transcripts often
   leave out um and uh.
4. **Clean up this answer** (on an answer's page) asks the AI to rebuild it from your own key
   points in the shape of Classic (STAR) or Outcome first, at a spoken length. Every sentence is
   marked: your point reworded, from a verified fact, added by the AI, or a gap you must fill (a
   missing number is never guessed). The app checks each mark itself: words said to be yours must
   be in your answer, and any number must be in your answer or a cited fact. **Save as my best
   answer** keeps it as a Draft best answer until verified facts back each sentence. Your answer
   and its score never change.

**Check the scorer (the blind part)**

1. Leave about 5 answers of each question type you care about unreviewed: once you have seen
   the AI's score you can't judge it fairly, so reviewed answers drop out of this list.
2. Grade those answers from 1 to 5 on each rubric dimension (at least 2 dimensions per answer),
   without seeing the AI's score. Classic and Outcome first are graded separately (switch at the top of the
   page). **Grade the next answer** picks from the type with the fewest blind grades. After you
   save, the page shows your grade beside the AI's; a regrade made after that no longer counts.
3. **Run the agreement check** once you have at least 10 blind grades. The app scores the same
   answers and counts an answer as agreeing when every gated dimension you graded is within one
   point of you. Classic rubrics gate on every dimension; Outcome first rubrics leave delivery (and a few
   other dimensions) out of the gate.
4. **Each question type passes on its own**: it needs at least 5 graded answers of that type and
   agreement on at least 80% of them. A pass on behavioral answers says nothing about technical
   ones, so a type with too few grades stays Uncalibrated even when the run as a whole passes.
5. Read the result with its range: with 10 answers, 80% could really be anywhere from about 55% to
   93%. The page also shows the share of exact matches per dimension and a table of which types
   are calibrated.
6. A pass holds for that methodology, rubric version and model. If you change the model in
   Settings, or a new rubric version ships, run it again. Grades made under a rubric that is no
   longer installed are left out and counted, rather than stopping the run.

**Rubrics (change how a type is scored)**

1. The **Rubrics** tab lists the twelve rubrics (six question types, Classic and Outcome first). Open one
   to see its weights, the 1/3/5 anchors, the targets, which dimensions are in the check and
   whether it is calibrated. The last column shows how often you changed the AI's score on each
   dimension, with your notes: a dimension you keep changing is the one to reword.
2. **Make my version** opens a copy you can edit: names, weights (whole percent, adding up to
   100), anchors, red flags, targets, and **In the check** per dimension. For example, on a Classic
   rubric you can take Delivery out of the check, since imported answers have no recording.
   Dimensions can't be added or removed.
3. **Save** keeps it in your vault as v101 (then v102, and so on). New scores of that type use it;
   it starts Uncalibrated, so grade a few answers blind and run the check again. A version nothing
   was scored, graded or reviewed under can be deleted.

**A good weekly rhythm**

- [ ] After each real interview: import notes or the recording the same day, review the questions
- [ ] When a new role comes up: target the job description, read the company brief
- [ ] Most days: 15 minutes of Practice out loud or Drill on the targeted role
- [ ] Before the interview: one mock interview, then fix the weakest story on the Story map

---

### Step 10. Practice out loud

**Practice, Practice out loud.** Choose a methodology and, optionally, a category, company, role
or interviewer.

| Methodology | A strong answer | Use it for |
| --- | --- | --- |
| Classic (STAR, default) | Situation, Task, Action, Result, with the Action carrying most of it | Structured behavioral rounds |
| Outcome first (was "Demo of you") | The result with a number first, how you got there, one proof point, at most one check-in, a close tied to their role. Built on the idea that an interview is a demo of working with you; unlike STAR, the result comes first | Showing what working with you is like |

- The app reads each question aloud. Press **Space** (or **Record answer**) to start and again to
  stop; after two minutes it tells you to start wrapping up. You can also upload a recording.
- The recording is encrypted, transcribed on this computer, and shown for you to fix before scoring.
- You get a 0 to 100 score against the rubric, **Delivery facts** (fillers with a count per word,
  length, pace, lead-in, hedges, I vs we, numbers, long pauses, counted on this computer), Good, Bad and
  Ugly feedback, and a suggested answer built only from your verified facts. **Highlight counted
  words** marks them in your answer. "Kind of" and "sort of" count as hedges, not fillers; change
  either list in **Settings, Words counted**.
- Retry, skip, or move on. Questions you have not practiced, scored low on, or that are due for
  review come up more often.

### Step 11. Run a mock interview

**Practice, Mock interview.** A full interview of 5 to 8 questions (6 by default) in a realistic
order: a motivation opener, core questions across the role's competencies, a curveball, and a
closing question.

- **Interviewer** sets how hard you are pushed:
  - *Questions only*: no follow-ups.
  - *Standard*: may ask one short follow-up on an answer, up to 3 per interview.
  - *Probing*: pushes back on vague claims, missing numbers and "we did", up to twice on one answer.
  - *Tough*: pushes back like Probing and cuts in, at most 2 or 3 times per interview: when an answer
    is off track or slow to get to the point (the AI decides, once per answer), or when you run 15
    seconds past the time for it (no AI call).
- **Keep the conversation moving** (on for Probing and Tough) starts recording when the question has
  been asked and sends your answer as soon as it is transcribed, with no review step. Turn it off to
  check each transcript first. If too little was heard, it stops so you can fix it.
- An answer the interviewer cut off is not scored, because it never got to its result. One cut off for
  running over is. The debrief adds **Under pressure**: how you handled the pushback.
- To keep the pace, the interview waits at most 12 seconds for a follow-up, then moves on. The debrief
  tells you if that happened; a faster model for mock follow-ups in Settings, AI models helps.
- **A natural voice.** Settings, Speech, **Interviewer voice** downloads a free voice (129 MB) that runs
  on this computer and reads the questions here and in practice. Without it, the browser's voice does.
- Scoring happens once, at the end, followed by a debrief: how it would land, three fixes, what to
  keep doing, and which competencies the interview showed.
- It needs at least three questions in your bank (for the chosen role, if you pick one).

**Rehearse one round.** A full mock of one round of a job, from **Run a full mock of this round**
in the round's drawer (Questions to expect) or the **Rehearse one round** table on Mock interview.

- It follows the round's agenda in order. Each part asks its questions to expect, with the part's
  minutes shared out as the clock for each answer. A part with no questions (a case presentation,
  the introductions) is one spoken turn on its own clock. Questions in no part go to the main part.
- It always ends on your questions for them. The opening of a part and your questions are read by
  the debrief but not scored against a question rubric.
- The debrief judges the round's **What they judge** lines instead of the job's competencies, and
  shows the time you spoke in each part against its minutes.
- The round needs questions to expect or an agenda. Its questions are added to your question bank
  first, marked as expected, as the drill does.

### Step 12. Watch your progress

- **Practice, Progress** shows weekly score, pace, fillers, long pauses and answer length, with the
  rubric's targets shaded. Below them, **Delivery facts** shows fillers per minute by week for
  practice (measured) and interviews (as written), your most used fillers, and your answer habits
  in your first answers against your latest.

### The interview page: before, during and after the call

Each interview has its own page: **Interview page** in the job's Interviews table, on its cheat
sheet, or click the interview on Home. It has three tabs.

- **Before the call**, in three columns:
  - **Left**: the cheat sheet with how many of the job's competencies you have a verified answer for,
    and the **run of show**, which splits the call into parts with what to land in each (suggested
    from the interview's name, **Edit the plan** to change it).
  - **Middle**: the next prep step to do, your prep steps by day with the call in its place, and the
    likely questions (from earlier interviews for this job, the cheat sheet and the job
    description). Switch between **Cards**, which turn over to your best answer, and **List**. With
    several people on the interview, filter by person: a question one of them asked you before for
    this job is marked as theirs, and the rest show as anyone's.
    Make the list your own under **Matching the likely questions**, below.
  - **Right**: who you're meeting and your questions to ask. Click a person to see more, or **Full
    profiles** for everything kept on them in a side panel: background, what they likely care about,
    common ground with you and what they shared. The AI fills these in when it reads their LinkedIn
    PDF; for a PDF read before v1.81.0 click **Read with AI**. What they care about is its reading.
    Common ground must rest on a verified fact of yours; hover over a line to see the words from
    their profile. **Your library** opens a panel with the
    questions that fit this interview, ranked by company, interview, who you are meeting and the
    job, each with the reason it fits; tick them to add them to the interview's list.
- **Live**: a timer that follows the run of show, your 20-second intro, proof points, knockout
  risks, a story finder over the likely questions, questions to tick off, and notes that save as
  you type. **Open live view** opens it in its own window for a second screen. Keys: Space starts or
  pauses the timer, / finds a story, N jumps to notes.
- **After the call**: your live notes, the debrief and thank-you notes, and the transcript. Tick
  the questions you asked and note what they said; the answers show in the Questions to ask
  library, and a question already asked at this job is marked when you prepare the next round.
- **Read as dossier** shows the same interview as one long read, interviewer first, ready to print.
  The one-page cheat sheet is still the thing to print for the call itself.

#### Matching the likely questions

On the **Before the call** tab, until the interview is over:

- **Match with AI** (later **Match again**) weighs the people you're meeting (role, title, LinkedIn
  summary, what they've shared), the run of show, the round's requirements, the job description and
  questions really asked before. It suggests questions to add, move to someone else or take off,
  each with a reason. **Accept** or **Skip** each one, or all of them; the list stays as it is until
  you do. It runs only when you click it.
- A matched question shows **Why** that person would ask it and **When** in the call. A question that
  fits several people, or where little is known, goes to **Anyone** (**Either** with two people).
- Open a question to change who it is **Asked by**, **Edit** its wording or **Take off** (put it back
  with **Undo** or under **Taken off**). **Add a question** writes your own, and can leave who asks it
  to the next match. What you set is marked **Yours** and the AI never changes it; **Let the AI set
  it** hands it back.
- Edits are kept with the interview. **From earlier interviews** offers questions this person asked
  you before, ones the same kind of interviewer asked in the same kind of round, and ones you saved;
  add or skip each. **Save for this role** keeps a question for that interviewer role and kind of
  round at any company, and **Stop suggesting** drops it. A question that names a company is only
  suggested for that company.
- Who you're meeting then shows what each person will likely look at and care about. That is the
  AI's reading of what the app holds, not something they said.

### Step 13. Debrief after each interview

**Jobs, Jobs**, then the job. Once an interview's date arrives, **Write your debrief** opens
under it: how it went, what they asked and what you discussed, what went well, what to do better,
and next steps.

- **Fill in from the transcript** (once a transcript or notes are attached) has the AI write what
  they asked grouped by topic, a heading with a few points under it, plus what went well and what
  to do better, each tied to a moment in the call. Empty boxes take the AI's text as a draft; a box
  you already wrote keeps your words and shows the AI's version beside it to use, add below yours,
  or dismiss. Nothing is kept until you **Save debrief**.
- Tick **Also import what they asked as interview notes** to send the topics to Sources, tagged
  with the company, role and interviewers, ready to extract questions into your bank.
- **Thank-you notes** sit under each interview. **Draft with AI** writes one short note per
  interviewer from your debrief and the job's brief; **Write my own** adds blank ones. The AI only
  refers to topics in your notes and leaves [placeholders] for anything it does not know. Copy each
  into your own mail and **Mark as sent**; the app sends nothing. Drafting again rewrites only notes
  not yet marked sent.
- **Interviews, Thank-you notes** lists every note in one sortable table: company, job, interview
  number and date, who it is for with their title, subject and status.
- Debriefs feed the job's brief, so the next round's suggested answers and mock interviews take
  them into account.

## Part 4. Keeping it running

### Starting it each day

Open a terminal and go to the app's folder (`cd C:\Apps\callbackiq` on Windows, `cd ~/Apps/callbackiq`
on a Mac or Linux), then:

```bash
npm run dev
```

Then open <http://127.0.0.1:3000> and unlock.

### Updating

Stop the app (`Ctrl+C`), then:

```bash
npm run setup:update -- --start
```

It runs `git pull --ff-only`, `npm ci` and the checks, then starts the app. It stops first if the
app is still running, and stops if `git pull` can't fast-forward (for example because you changed
files in the folder). By hand it is `git pull`, `npm ci`, `npm run dev`; run `npm ci` every time,
it reinstalls exactly what the new version needs. Database changes
(migrations) apply automatically the next time you unlock. If you are several versions behind,
download a backup first (below). The version badge next to the app name in the header opens
**What's new**, which lists what each of the last 10 versions added.

### Backing up

**Automatic backups.** Everything you add lives on this computer, so set this up once. Open **Settings >
Backup and export**, type a folder under **Automatic backups**, choose how often (every day, every 3
days or every week) and how many copies to keep (7, 14 or 30), and press **Turn on and back up now**.
The first copy is made right then, so a folder that doesn't work shows straight away.

- **Pick a folder somewhere else**: a USB or second drive, a network folder, or one that OneDrive,
  Google Drive, Dropbox or iCloud syncs (the app offers the ones it finds). A copy on the same drive as
  your data is lost with it if the drive fails, so the app warns you when it is. Two partitions of one
  disk look like two drives to the app, so check that yourself. The app's own folder and data folder are refused.
- **When it runs.** Copies are made while the app is open and unlocked, shortly after you unlock on a
  day one is due. Nothing is copied on days you don't open the app, and that day's later work is in the next copy.
- **What it keeps.** Each copy is read back and checked before older ones are removed. Only copies this
  app made are ever removed. If you change the folder or turn this off, the copies already there stay.
- **If it fails**, for example because the USB drive isn't plugged in, the card says why and the app
  tries again by itself. The app never creates a missing folder on its own.

**Reminders.** A line at the top of Home tells you when there is no backup, when your last download is a
week old, or when automatic backups have stopped working and your newest copy is getting old. **Remind
me in a week** hides it.

**By hand.** On the same page, press **Download backup**. You get one
`.ciqbackup` file with everything: the whole database (every table, so new features are covered
without a change to the backup), every stored file (documents, recordings, job files, CVs, your
profile photo), your AI keys and services, calendar links and kept or hidden calendar events, and
your theme and colors. It stays encrypted, so it is safe to copy to a USB drive or
cloud storage. It opens only with the passphrase you use now, or your recovery key; if you change
your passphrase later, older backups still need the old one. Speech and voice-separation models
are not included: install them again on the new computer and pick them in Settings, Speech model.

Automatic copies are the same kind of file, so everything below works with them too.

**Moving to another computer.** Install CallbackIQ there, start it, and on the setup screen choose
**Restore from a backup**. Pick the file, enter the backup's passphrase or recovery key, and the
app unlocks with your data. A backup from an older app version is updated as it is restored; one
from a newer version asks you to update the app first.

**Restoring over existing data** is in the same Settings section. You type REPLACE to confirm, and
the data that was there is moved to `data\pre-restore-<date>\` rather than deleted.

**Questions and answers outside the app.** The same page exports your question bank as Markdown,
CSV or JSON: each question with its type, your categories, theme, regions, other wordings, the
questions asked together with it, the jobs and people who asked it, your best answers, and (each
ticked by default) the AI's draft answers, practice answers, your questions to ask with what
interviewers said back, lessons learned and stories. CSV with any of those last three ticked
downloads as a ZIP of CSV files. That file is not encrypted, so keep it somewhere private.

**Upkeep checklist**

- [ ] Pull updates with `git pull` and `npm ci`, then restart
- [ ] Turn on automatic backups to another drive or a synced folder, or download a backup weekly while you are interviewing
- [ ] Keep the recovery key somewhere you will still have if this computer dies

### How much space it uses, and where it is

Open **Settings > Storage**. It shows the total size of your data folder, split into the database,
documents, pictures, interview recordings, practice recordings and speech models, and the space
left on the drive. **Where it is** gives the full path of the app folder and of the data folder in
use (the one set with `CALLBACKIQ_DATA_DIR`, or `data` in the app folder), with a **Copy path**
button for each. Speech models kept in other folders, such as Handy's, are listed separately and
not counted. **The app itself** is the size of the installed packages, build cache and code.

---

## Part 5. Costs and privacy

### What it costs

The app is free. The only running cost is the AI you use. With Claude, that is billed to your Console
organization at [Anthropic's API prices](https://www.anthropic.com/pricing#api). A task you give to
another online service is billed by that service, and one you give to a model on this computer costs
nothing per use. The table assumes Claude.

| Action | Sends to the AI | Relative cost |
| --- | --- | --- |
| Extract questions | The transcript or notes text | Medium, once per source |
| Extract facts | Your CV or LinkedIn profile PDF text | Medium, once per document |
| Import a LinkedIn ZIP, with the AI box ticked | Your job descriptions and About section only | Small, once per import |
| Score a practice answer, with a suggested answer | Question, your transcript, delivery figures, verified facts | Small, every answer: your main cost |
| Analyze a job description | The job description and your bank's question wording | Medium, once per role |
| Seed the library from a document | The document, verified facts, question wording (a playbook .html page sends nothing) | Medium, once |
| Link my facts (after a playbook import) | The imported answers' sentences and your verified facts | Small, about one request per 8 answers |
| Ask AI too (Similar facts on Profile) | The type and text of your profile facts | Small, one request |
| Mock interview | Each answer to decide on a follow-up (a Tough interviewer adds one short call per answer to decide whether to cut in), then everything for the debrief | Larger, per interview |
| Company brief | Company name and role title; up to 5 web searches | About $0.05 for searches plus tokens |
| Check your CV against a posting | The CV's text with email, phone and links removed (your name and employers stay), the job's title, company and description, and your verified facts | Small to medium, per CV and job |
| Interview pack, AI Assessment | The company's name and the pack's text | Small to medium, once per pack |
| Cheat sheet, Generate | Company name, role title, round name, each interviewer's name, title and current public role and any sections you added (with your own section's title and request) for up to 12 web searches, up to 6 more for added sections; then the job's brief, the interview and its stage, interviewer profiles, verified facts, verified best answers, what you said in this job's earlier interviews (pay talk removed) and the research; then the finished lines about you for a small check | About $1.20 to $1.70 the first time, about $0.40 when research is reused, about $0.60 when only a new interviewer is searched |
| Cheat sheet structure, Update (job or role page) | The role, industry, level and hands-on share you chose, your specification, the current structure lines, the job's title and competencies (on a role, its name) | Small, one request |
| Cheat sheet, From what's in the app | The same, without web searches | About $0.35 to $0.45 |
| Read GitHub or Read portfolio (Profile) | The text read from your public GitHub profile or portfolio page | Small to medium, once per import |
| Interviewer LinkedIn PDF | The profile text with email, phone and links removed | A few cents |
| Read with AI (Who you're meeting, and after each LinkedIn PDF) | The person's saved summary, role and what they shared about work, and your verified facts | Small, per person |
| Match with AI (likely questions on an interview) | The job description, the round and its plan, each interviewer's role, title and LinkedIn summary, and questions really asked before; not your answers | Small to medium, per match |
| Find personal details with AI (on an interview) | The transcript or notes, with the round's, company's and people's names | Small to medium, per interview |
| Prompt pack | Nothing from the app: you paste it into claude.ai yourself | No API cost |
| Agreement check | The answers you graded, scored again | Medium, each run |
| Thank-you drafts | The job's brief, the interview name and date, interviewer names, your debrief notes | Small, per interview |
| Debrief, Fill in from the transcript | The interview's name, its interviewers and its transcript or notes | Small to medium, per interview |
| Practice negotiating, with the AI as recruiter | The job title and company, the call you picked and what you say; the offer's terms, your asks and that you have another offer only if you tick them. On your own sends nothing | Small, up to five replies and a debrief |
| Who said what, naming the speakers | The transcript, with the company, job title, round and the panel's names, roles and titles | Small to medium, per transcript |
| Adapt from documents (a round's requirements) | The round's details and your notes on it, and the documents attached to that round | Small to medium, per round |
| Rounds, Ask the AI to read the process | The job's rounds, its transcripts and notes, your debriefs' next steps and any text you paste | Small to medium, per read |
| Suggest prep questions | The job's brief, the round's name, interviewers' roles and the questions asked (not your answers) | Small, per interview |
| Draft best answers (on an interview) | Each question, your answer and your verified facts | Small, per question |
| Cheat sheet import of a PDF or plain text | The sheet's text, to sort it into sections | A few cents |
| Shorten a long cheat sheet to one page | The text of the sheet's file and its link addresses; no scripts or pictures | About $0.10 to $0.40 by length; the page shows an estimate first |
| Clean up with AI | One question, your answer, your key points and verified facts | Small, per answer |
| Clean up my answer (on a best answer) | The question, that answer and your verified facts | Small, per press |
| Write the best answer (on a best answer) | The question, your newest answer to it, your verified facts and the job's brief | Small, per press |
| AI answers (Question bank) | The ticked questions and your verified facts | Small, per question |
| Draft stories | Your best answers that have no story yet | Small to medium, per run |
| Check a call against your lessons | Your lessons and the call's transcript | Small to medium, per call |
| Look deeper with AI (Possible lessons) | Your own answers from up to six recent labeled calls, and your lessons' headlines | Medium, per run |
| Write digests (What the AI sees) | One long debrief, question list or research brief of one job per digest | Small, per digest |
| Dig deeper, or Fill details, on a company | The company's name and the topic; web searches | Searches plus tokens |

These are the main ones. [SECURITY.md](../SECURITY.md#what-is-sent-to-the-ai) has the complete list,
with exactly what each one sends.

When a practice session, mock interview or thank-you draft is for a job, that job's brief (see
Step 1, "What the AI sees") goes with it. Scoring itself never gets the brief, so scores stay
comparable across jobs and with your agreement check.

To spend less, switch to Sonnet 5.5 in Settings for everyday practice.

The **Usage** tab of **Settings, AI models and usage** shows this month's and all-time estimated cost, the average per run,
tokens, and a **By feature** table of what the money went on. Every run is listed with its time,
feature, job, model, tokens, web searches, duration and estimated cost; filter by month and
feature, and **Export CSV**. Set an optional monthly warning amount and the page tells you at 80%
and when the month's estimate reaches it; nothing is blocked. The log keeps counts only, never
what you or the AI wrote. Costs are estimates at Anthropic's list prices when each run happened;
plan credits or discounts change what you are billed, so your actual bill is on the
[Console usage page](https://console.anthropic.com/usage).

### What leaves your PC

- **Stays on your computer, encrypted:** the database, every uploaded file and recording, your notes,
  briefs, cheat sheets, job details (pay, cover letters, interview dates), the AI usage log,
  your AI service keys and calendar links. Audio is never sent anywhere when a local speech model is set up.
- **Sent to the AI, only when you press the button for it:** the text a feature needs; the main ones are in the table above.
  For Claude, Anthropic handles it under its API data-retention policy. [SECURITY.md](../SECURITY.md#what-is-sent-to-the-ai)
  lists every AI call and marks which are optional.
- **Sent to another AI service, only if you add one:** the text of the tasks you give to it, under
  that service's own terms. A model on this computer (Ollama, LM Studio) keeps that text here.
- **Prompt packs** for cheat sheets are not sent by the app: you paste them into claude.ai, where
  your claude.ai account's terms apply.
- **Questions and answers export** (Settings, Backup and export) writes a file that is **not
  encrypted**. Keep it somewhere private and delete it when you no longer need it.
- **Web searches** for company research and cheat sheets run on the side of the AI service that does the
  task (Anthropic for Claude); its search provider sees the queries.
- **Calendar feeds** (only if you connect one): your computer downloads each calendar from Google or
  Microsoft when you unlock and when you click Refresh. Nothing from a calendar goes to the AI.
- **Browser captions** (only when no local speech model is set up): Chrome sends the audio to
  Google, Edge to Microsoft.

See [SECURITY.md](../SECURITY.md) for the encryption design and its known limits.

---

## Part 6. Troubleshooting

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| `npm ci` tries to compile and fails | No prebuilt binary for your Node version | Install the current long-term Node.js (see [1.1](#11-prerequisites)), then run `npm ci` again |
| `npm ci` fails with EPERM or EBUSY | The app (or an editor) still has files open | Stop the app with `Ctrl+C`, close other terminals in the folder, run `npm ci` again |
| Errors right after `git pull` | Dependencies not updated | Stop the app, run `npm ci`, start it again |
| Port 3000 is in use | Another copy is running | Stop it, or run `npm run dev -- -p 3001` |
| The browser shows "Only requests addressed to this computer are served." | The app was opened by another name or a network address | Open <http://127.0.0.1:3000> on the computer that runs the app |
| `npm run setup` shows `[FAIL] Native packages` | A download was cut off, or antivirus held a file | Run `npm run setup` again; if it still fails, delete `node_modules` and retry |
| `npm run setup:update` says the app is running | Port 3000 is in use | Stop the app with `Ctrl+C`, then run it again |
| Back at the unlock screen | Auto-lock after idle time, or the server restarted | Unlock again; adjust `CALLBACKIQ_IDLE_LOCK_MINUTES` |
| A page asks you to connect an AI service | No AI service is connected, or none is picked for your tasks | Under Settings, AI models and usage, add a Claude key, or add another service and pick it under **Model for each task** |
| Key check fails | Key revoked, no credits, or a typo | Check the key and billing on the AI service's website (for Claude, the Claude Console) |
| Speech page finds no models | Handy has not downloaded one, or a custom folder | Settings, Speech model, Download beside Parakeet Unified English, or download Parakeet in Handy |
| Transcription fails with an ffmpeg error | ffmpeg not on PATH | Install ffmpeg (see [1.1](#11-prerequisites)) and reopen the terminal, or set `FFMPEG_PATH` |
| "Microphone access was refused" | Browser permission | Click the lock icon in the address bar, allow the microphone, reload. On a Mac, also turn on your browser under System Settings, Privacy & Security, Microphone |
| Transcript is blank or nonsense | Wrong input device or a quiet recording | Check your computer's default microphone; run `npm run speech:smoke` on a known recording |
| Mock interview will not start | Fewer than three questions for that choice | Import more, or pick "Any role" |
| Calendar shows "refused the link" or "does not exist" | The link was reset or unpublished, or your organization blocks publishing | Copy the link again (Settings, Calendars has the steps), remove the old calendar and connect the new link |
| Calendar connected but no interviews listed | Outlook published with busy times only, the invite has not reached the feed yet, or it does not look like an interview | Republish with **Can view all details**; wait and click Refresh; or click **Show other events** |
| Scores say Uncalibrated | No agreement check has passed for this question type under this methodology, rubric version and model (a type needs 5 blind grades of its own) | Optional: see Step 9 |
