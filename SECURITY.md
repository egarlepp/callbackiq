# Security

CallbackIQ stores interview transcripts, CVs and recordings, so it encrypts
everything at rest. This document describes the design and its limits.

## Key hierarchy

```
passphrase ──Argon2id (64 MiB, 3 passes)──► passphrase key ─┐
                                                            ├─ wraps (AES-256-GCM) ─► master key (random 256-bit)
recovery key (160-bit, shown once) ──HKDF──► recovery key ──┘
master key ──HKDF "callbackiq/db/v1"────► SQLCipher database key
master key ──HKDF "callbackiq/files/v1"─► file-encryption key
```

- The master key is random and never derived from the passphrase, so changing
  the passphrase or the recovery key only re-wraps it. Data is not re-encrypted.
- Keys exist only in memory while unlocked. The app locks after 30 minutes idle
  (configurable) and on restart; locking wipes the key buffers and closes the database.
- The recovery key is shown once at setup and never stored. It is the only way
  back in if you forget your passphrase.
- **Changing them** (Settings, Passphrase) needs the vault unlocked *and* the current
  passphrase or the recovery key typed again, so an unlocked screen alone is not enough.
  The credential must unwrap the same master key the open session uses. Only
  `keyfile.json` is rewritten (atomically); the new passphrase or recovery key is tried
  right after, and the previous key file is written back if that fails. Changes run one
  at a time. Backups made earlier keep the key file they were made with, so they still
  open with the old passphrase and the old recovery key.

## What is encrypted

| Data | Protection |
| --- | --- |
| Database (`data/callbackiq.db`, its WAL file) | SQLCipher, full-file encryption with the derived key |
| Uploaded files and recordings (`data/files/*.enc`) | Chunked AES-256-GCM; chunk order and truncation are authenticated |
| Practice recordings | Encrypted the moment they arrive, before transcription. A discarded or skipped take's audio is deleted |
| Original file names and types | Stored only inside the encrypted database |
| `data/keyfile.json` | Contains only wrapped keys, salts and a one-way key check |
| Claude API key, calendar feed links and kept calendar invites (`data/settings/*.json`) | AES-256-GCM under a subkey of the file-encryption key; unreadable while locked |
| Cheat sheets, interviewer profiles, debriefs, thank-you notes, company research | Rows in the encrypted database. An imported cheat sheet's original file is kept as an encrypted file and shown in a sandboxed frame with scripts off |
| Profile photo | Checked by its first bytes (PNG, JPEG or WebP, 20 MB at most), then turned upright, cropped square and scaled to 512 px locally with sharp; the stored copy has no metadata (no GPS, camera or date). Stored as an encrypted file, served decrypted only to the app's own pages with no caching. Never sent to the AI |
| Search index | A table inside the encrypted database that repeats the text of your records, so search is quick. It never leaves your computer and is emptied before each backup; the next search builds it again. What you type in the search box is not stored |
| AI usage log | Rows in the encrypted database. Counts only (feature, model, tokens, searches, duration, estimated cost), never prompts or replies |
| Speech run log | Rows in the encrypted database. What the run was for, the model, audio length, duration and a short error, never audio or transcript text |
| Backups (`*.ciqbackup`, Settings > Backup and export) | A tar of the files above exactly as stored, so still encrypted; the database is a `VACUUM INTO` snapshot under the same SQLCipher key. Opens only with the passphrase in use when it was made, or the recovery key. A plain-JSON header and manifest list the app version, date, entry names, sizes and SHA-256 hashes |

## Backup and restore

- **Consistent snapshot.** The database is copied with `VACUUM INTO`, which reads
  one transaction-consistent snapshot (WAL included) while the app keeps running.
  Files are append-only (written to a temp name, then renamed), so copying them
  after the snapshot cannot miss anything the snapshot refers to.
- **Restore checks before it changes anything.** The upload is unpacked into
  `data/tmp/restore-<id>/` against an allow-list of names (no paths outside it),
  and every entry is checked against the manifest's size and SHA-256. Then the
  passphrase or recovery key must unwrap the backup's master key, the database
  must open with the derived key and pass `quick_check`, and a backup from a
  newer app version (unknown migrations) is refused. Older backups are migrated
  in staging first. The work its key file asks for to unlock is capped (1 GiB of
  memory, 20 passes), so a backup cannot stall the restore.
- **Replacing data.** An install that already has data must be unlocked, and the
  user types REPLACE. A locked install cannot be replaced from the app. The old
  data is moved to `data/pre-restore-<date>/`, never deleted, and put back if the
  restored data fails to open.
- **After a restore** the install opens with the backup's passphrase and recovery
  key, because the key file comes from the backup.
- Speech models and `data/tmp/` are not backed up.

## Automatic backups

- **Same file, same protection.** An automatic copy is the `.ciqbackup` described above, written to a
  folder the user picks. Everything in it is ciphertext, so a cloud service that syncs the folder sees
  only the header and manifest (app version, date, entry names, sizes and hashes).
- **Old copies keep their old keys.** After a passphrase change, copies made before it still open with
  the old passphrase. If that passphrase leaked, delete those copies yourself.
- **Only while unlocked.** The folder path and results are kept in the encrypted database, so nothing
  runs while the vault is locked, and a copy doesn't count as activity: the auto-lock still happens.
- **Careful with the folder.** It must be a full path outside the app and data folders (links are
  followed before checking). A copy is written under a temporary name, read back against its hashes, then
  renamed. Old copies are removed only after that, and only files this install recorded writing.

## Requests from other sites

- **This computer only.** The app listens on 127.0.0.1 and answers only requests
  addressed to `localhost`, `127.0.0.1` or `::1`. Anything else gets a 403,
  whether it is a page, a file or a saved change (`src/proxy.ts`).
- **No framing by other sites.** Every page is sent with
  `X-Frame-Options: SAMEORIGIN`, so another website cannot show the app inside
  its own page. The app can still frame its own stored sheets and documents.

## Known limits

- **Questions and answers export.** Settings > Backup and export can save your
  questions, where they were asked, library answers and (optionally) practice
  transcripts and scores as Markdown, CSV or JSON. That file is **not
  encrypted**; the app asks for a confirm tick before making it. It never
  includes facts, notes, pay, files or audio. CSV cells that start with `=`,
  `+`, `-` or `@` are prefixed with `'` so spreadsheets do not run them.

- **Temporary plaintext.** ffmpeg and the speech engine need unencrypted audio. It is
  written to `data/tmp/` (owner-only), together with their intermediate WAV and
  JSON files, deleted as soon as the tool finishes (also when it fails), and the
  folder is emptied on every unlock in case of a crash. Measuring each word's
  loudness (to tell your voice from the other side of a call) decodes the audio the
  same way and keeps only one number per word. Word fixes (Settings, Word fixes) are stored in the
  vault; the names they hold, with the company and interviewers' names, are given
  to the local speech model as a hint and go nowhere else. Settings, Speech, Compare
  models works the same way: the uploaded recording and its clip live there only
  for the run, and nothing about the run is stored.
- **Browser audio.** The recording is held in browser memory until it is
  uploaded to the local server at 127.0.0.1. The upload endpoint refuses
  cross-site requests.
- **The AI service.** Text sent to an online AI service is encrypted in transit but
  readable by the company that runs it: by Anthropic, under its API data-retention
  policy, for tasks on Claude, which is the default. Local encryption does not
  change that. Every call is listed under
  [What is sent to the AI](#what-is-sent-to-the-ai). Each happens only when you
  press the button for it. Audio is never sent.
- **Other AI services.** In Settings, AI models and usage you can add other services
  with an OpenAI-style API (OpenAI, OpenRouter, Groq, Gemini, xAI, or a server
  of your own) and models on this computer (Ollama, LM Studio), then pick a
  model for each task. A task sent to one of them sends that service exactly
  what the table below lists, instead of Claude; a model on this
  computer keeps it on this computer. Their keys are sealed with the Claude
  key in `data/settings/claude.json`, are sent only to the address you gave,
  and are never sent over plain http except to this computer (localhost or
  127.0.0.1). The web-search tasks (company brief and its added topics, company details,
  cheat sheet research) run on Claude or on the online service you pick, with that service's own
  web search; a model on this computer can't run them, so a local default leaves them on Claude. Adding a service, or Refresh models, fetches its
  `/models` list, which sends only the key.
- **Web search.** A company brief sends only the company name, the role title
  if you pick one, and any Dig deeper topics you tick and phrase you type. The research step of a generated cheat sheet also
  sends the round's name and each interviewer's name, title and current public
  role, never their contact details. A web finding about an interviewer that
  their uploaded LinkedIn PDF does not back is marked unconfirmed, since it may
  be about a namesake. The AI runs up to 5 (brief) or 12 (cheat sheet, plus up
  to 4 for a new interviewer) web searches on
  the side of the service that runs the task (Anthropic for Claude), so its search provider sees those
  queries. OpenAI, xAI and Gemini are asked not to keep the request (`store: false`); each service's own
  terms still apply. Only pages the service itself reports count as sources: an address a model made up is
  dropped, and an answer without any source is not saved. Nothing from your
  transcripts, answers, CV or profile is sent. The brief and its source links
  are stored encrypted; links are rendered as plain `http(s)` links only.
- **Browser speech recognition.** Live captions in Chrome are processed by
  Google (in Edge, by Microsoft). They are a preview only; the transcript that
  is scored comes from the local speech model. Captions are off by default when
  a local model is set up. Without one, captions become the transcript, so they are on by default; turn
  them off and type the answer instead if you prefer.
- **Calendar feeds.** A private calendar link (Google's secret iCal address,
  Outlook's published ICS link) lets anyone holding it read that calendar, so
  it is stored sealed like the API key and never logged or shown in errors.
  Only `https` links are fetched (`webcal` is read as `https`); every address
  the host resolves to must be public, checked at connect time and again on
  each of at most three redirects; the download is capped at 10 MB and 20
  seconds, and the feed is parsed as untrusted input. Events that look like
  interviews or meetings about one of your jobs (interview words, a hiring
  tool, a known person, the company's email domain or name), from the past
  four weeks to six months ahead, are kept sealed in
  `data/settings/calendar-events.json` (same AES-256-GCM scheme, its own
  subkey) so Home can show them right after unlock; the file is replaced on
  every read, so cancelled or removed invites drop out, and a calendar's
  entries go when you remove it. Every other event stays in memory only and
  is dropped on the next read or on lock. Nothing from a calendar is sent to
  the AI.
- **GitHub and portfolio.** Only when you press Read GitHub or Read portfolio
  on Profile. GitHub is read through its public API with no sign-in (at most 7
  requests); the portfolio is the one page at the address you saved, links on
  it are not followed. Only `http(s)` addresses on ports 80, 443, 8080 or 8443,
  with no user name or password, are fetched; every address the host resolves
  to must be public, checked at connect time (the calendar reader's check) and
  again on each of at most three redirects; 15 seconds and 2 MB at most. The
  page text is treated as untrusted data in the prompt, the snapshot is stored
  encrypted under Imports, and every fact lands unverified.
- **Links on a job.** Saving a link, or changing its address, asks its site once
  whether the page may be shown inside another app, with the same address checks
  as above, 6 seconds and 5 MB at most; nothing from the page is kept. Opening
  a link whose site allows it, or pressing Show page, loads the page from its
  site in a sandboxed frame, with no referrer.
- **Speech-to-text models.** Only when you press Download beside a model under
  Models and where each is used in Settings, Speech model: one model file is downloaded from the
  handy-computer models on Hugging Face (huggingface.co), at a revision pinned
  in `src/lib/speech/downloads.ts`, or from Handy's mirror (blob.handy.computer)
  if that fails. It must match the pinned SHA-256 and size or it is deleted. No
  request carries a token, an account or anything of yours.
- **Interviewer voice.** Only when you press Download interviewer voice in
  Settings, Speech: one archive (about 129 MB) is downloaded from sherpa-onnx's
  GitHub releases into `data/models/interviewer`, and every file must match a
  SHA-256 hash pinned in `src/lib/speech/interviewer-voice.ts` or nothing is
  kept. No request carries anything of yours. Questions are then turned into
  speech on this computer in a separate process, and the audio is never stored.
- **Voice separation models.** Only when you press Download voice models in
  Settings, Speech: two model files (about 46 MB) are downloaded from
  sherpa-onnx's GitHub releases into `data/models/voices`, and each must match
  a SHA-256 hash pinned in `src/lib/speech/voices.ts` or it is deleted. No
  request carries anything of yours. Telling voices apart then runs on this
  computer in a worker thread; the recording is decoded to a temporary file
  that is deleted afterwards, and only one voice number per word is stored,
  encrypted with the transcript.
- **Interviewers' data.** An interviewer's LinkedIn PDF is a third party's
  personal data. Email addresses, phone numbers and links are removed before
  the text is sent; the AI is told to keep work history only; the summary is
  capped and the PDF itself is never stored. A PDF whose name does not match
  the interviewer is refused, and a profile can be removed at any time.
- **Imported HTML.** Playbooks and cheat sheets saved as HTML are parsed for
  their text. The original, like an HTML file added to a job, is shown inside
  the app only in a sandboxed frame with scripts switched off. A cheat sheet's
  HTML file can also be opened, by your click, in a browser tab of its own,
  where its scripts run. That tab is sandboxed without `allow-same-origin` and
  its policy blocks network requests, forms, pop-ups and frames, so the page
  cannot read the app, its storage or cookies, or call it. What is left: the
  page can load Google Fonts, and it can send its own tab to another address,
  which could carry what the file itself holds or what you typed into it. Open
  only files you trust.
- **Prompt packs.** The cheat sheet prompt pack contains your job details and
  verified facts. It is not sent by the app: you paste it into claude.ai, where
  your claude.ai account's terms apply.
- **Memory.** Key buffers are wiped on lock, but JavaScript may keep copies the
  app cannot reach. Anything running as your user while the app is unlocked
  could read its memory.
- **Logs.** The app never logs transcripts, answers, profile facts or keys.

## What is sent to the AI

Every AI call names one of the features in `src/lib/ai/features.ts`, and
the same names appear on the Usage tab of Settings, AI models and usage. When a call is for a job, that
job's short brief (What the AI sees, on the job page, which you can read, weigh
Off/Low/Normal/High by section and set to a digest or the full text) goes with it. Answer scoring never gets the brief.
An offer's terms and what you ask for go to the AI in one case only: a negotiation practice with the AI as
recruiter, where you tick what it may have and agree each time. Your target and lowest numbers, what other
offers pay, your pay today, a job's Pay notes, cover letters, calendar data and the card at the
top of your Profile (photo, name, headline, location, regions, About me and
the GitHub and portfolio links themselves) are never sent.
A CV's text goes to the AI in two cases only, each when you press its button: Extract facts on Profile, and the CV check on a job. It is never part of the job's brief.

| Feature | Sent | Optional? |
| --- | --- | --- |
| Question extraction | The transcript or notes text, and the names and descriptions of your question categories. The AI also returns the questions you asked the interviewers with a short summary of what they said, and up to five questions you could have asked; for a transcript filed under an interview these show on the interview page | Needed to fill the bank from a transcript |
| Answer extraction (seed the library) | The answers document, your verified facts, your bank's question wording. A playbook `.html` page is read locally and sends nothing | Yes |
| Profile facts | CV text, or LinkedIn profile PDF text with contact details removed. For a LinkedIn ZIP, only job descriptions and About, and only if you tick the box | ZIP split is optional |
| Fact linking (Link my facts) | Imported answer sentences and your verified facts | Yes |
| Similar facts check (Ask AI too) | The type and text of your profile facts | Yes |
| Answer scoring (practice, Score all) | The question, your transcript, delivery figures (practice only), counts of fillers, hedges, numbers and I vs we made on this computer from the transcript, what the interviewer said just before (imported answers) | Needed to score; Score all runs only when you press it on Review scores |
| Suggested answer, Draft best answers | The question, your answer, your verified facts (never unverified ones) | Comes with scoring; drafting on an interview is optional |
| Clean up an answer (Clean up with AI) | The question, the answer, what the interviewer said just before (imported answers), the scorer's weak dimensions with its reasons, your verified facts (never unverified ones) and the job brief of the job it was asked for. Every sentence that comes back is checked on this computer: words said to be yours must be in your answer, facts must be verified ones, and a number found in neither becomes a gap | Yes, only when you press Clean up with AI on a scored answer |
| Clean up a best answer (Clean up my answer, on a best answer) | The question, that best answer with what is still missing in it, and your verified facts (never unverified ones). Facts are checked on this computer when it comes back, and a number not found in the facts a sentence cites becomes a gap. Nothing is replaced until you press Use this version | Yes, only when you press Clean up my answer |
| Write a best answer (Write the best answer, on a best answer) | The question, up to 4,000 characters of your newest answer to it (interview, practice, or written by you), your verified facts (never unverified ones) and the job brief of the job it was last asked for. Checked the same way | Yes, only when you press Write the best answer |
| Question bank AI answers | Each picked question, your newest answer to it (interview transcript or practice), your verified facts (never unverified ones) and the job brief of the job it was last asked for | Yes, only when you press Write on the AI answers panel |
| CV check against a posting (Check your CV, on a job) | The text of the CV you pick, with email addresses, phone numbers and web links removed (your name, address and employers are not); the job's title, company and description; your verified facts (never unverified ones, and not recommendations). The page says so beside the button. A requirement must quote the posting and a match must quote the CV; both are looked up in code, and a suggested change with a number found in neither your CV nor the fact it cites is dropped | Yes |
| Job targeting | The job description and your bank's question wording, not your answers | Yes |
| Digests for What the AI sees | One long source of one job (a debrief, the questions asked in that job's interviews, or its company research brief with the sections Dig deeper added, less the sections you switched off for the job and without the sources list), plus the job title, company and round name. Never pay, the cover letter, What's in it for me or other jobs; the digest is saved on the job and you can edit it | Yes; written in the background when you save a debrief or the What the AI sees settings with a section set to Digest, or press Write digests. Set a section to Full to send the tidied full text with no AI |
| Company research | Company name, role title, and any extra topics you ticked and the phrase you typed under Dig deeper; web searches. Nothing else is sent; the brief comes back with the About card details it found (HQ, website, space, what they do, founded, size, ownership, CEO), which fill only empty details | Yes |
| Company details (Fill details on the About card) | Company name only; web searches. The details found (what they do, HQ, website, space, founded, size, ownership, CEO) fill only empty ones; any that differ are listed for you to tick | Yes, only when you press Fill details |
| Company research, added topics (Add to this brief) | Company name, the brief's role title, and the topics you ticked and the phrase you typed; web searches. Nothing else is sent; the new sections come back and are added to the brief | Yes, only when you press Add to this brief |
| Interview pack highlights | The company's name, and the title and text of each item in its interview pack (documents, web pages and pasted text), up to 60,000 characters an item and 150,000 in all. Not the files themselves, your notes on the company, its people, your jobs or anything about you. The AI answers with short lines, each with the words it rests on; a quote that is not really in the pack is dropped and the line is marked to check | Yes, only when you press AI Assessment on a company's Interview pack |
| Mock interview follow-up, interruption and debrief | Each answer and question, and for a second pushback what was said on that topic before it. With a Tough interviewer, also the text of what you have said so far, once per answer, to decide whether to cut in (the audio is turned into text on this computer and not kept). At the end the interview's questions, answers, scores and the role's competencies. For a mock of one round, also the round's name, kind, who it is with (as you typed it), what it tests, its parts and minutes, and its "What they judge" lines in place of the competencies. No profile facts | Yes |
| Negotiation practice: the recruiter and the debrief | The job title and company, which call you picked, and what you say on it (as text; the recording is turned into text on this computer and not kept). Only if you tick them for that practice: the offer's terms, your open asks with your reasons, and that another offer exists (no name, no figures). Not the job's brief and no profile facts | Yes. Agreed to each time, and never needed: practicing on your own sends nothing |
| Prep questions | The job brief, the round's name, interviewers' roles and the questions asked, not your answers | Yes |
| Debrief fill-in | The round's name, its interviewers, its transcript or notes, the questions you prepared to ask in it and the length the call was booked for. Not the job brief | Yes |
| Suggest question categories | The questions on the review screen (or the one you are adding), or the bank questions you pick under AI categories; the first 600 characters of your answer to each when there is one (on the bank, your newest interview answer, else your newest practice answer); and the names and descriptions of your question categories. The AI returns category names only | Yes, only when you press Suggest categories or Categorize on AI categories |
| Your questions from a transcript | The round's name, its interviewers, the questions you prepared to ask in it and its transcript or notes. The AI returns the questions you asked with a short summary of what was said back, and up to five you could have asked | Yes, only when you press Read my questions from the transcript |
| Speaker labels | The transcript (your edited text, once you have fixed any words), split into numbered sentences with the paragraph breaks marked; the company, job title and round name; and the names of the interview's panel (or the names typed at import) with their interview role and job title. The AI answers only with where each turn starts and who is speaking, never the words, so the labeled transcript keeps exactly the transcript's words | Yes |
| Run of show from a transcript | The labeled transcript as numbered parts, each with its start time and the speaker's name; the round's name; and the run of show you planned for the interview (titles, minutes and what to land). The AI answers with where each section starts, a short title, which planned part it was and one sentence on what happened, never the transcript's words | Yes |
| Lessons followed in a call | Your own answers from the labeled transcript (each with its start time, length and word count, and the interviewer's words just before it, up to 600 characters), the round's name, and each lesson you turned scoring on for: its headline, detail and check. Not the rest of the transcript, the speakers' names, your profile facts or the job brief. The model answers with which answers kept or missed each lesson and short quotes; a quote is shown only when your transcript really says it | Yes, only when you press Check this call against your lessons on an interview, or Check N rounds on a job's Lessons tab (the same request once per round still to check; rounds already checked are skipped) |
| Lesson check drafts | The headline and detail of each lesson that has no check yet. Nothing else. Drafted checks are saved switched off until you turn them on | Yes, only when you press Draft checks |
| Possible lessons from your calls | Your own answers from your most recent labeled calls (up to six calls and about two hours of speech: each answer with its length and word count, and the interviewer's words just before it, up to 600 characters), each call's round name, and the headlines of your lessons and of the possible lessons already found or dismissed, so they are not repeated. Not the rest of the transcripts, the speakers', companies' or jobs' names as fields, your profile facts or the job brief. A quote is kept only when your transcript really says it. Filler words, run-ups, answer length, hedges and figures are counted on your computer and need no AI | Yes, only when you press Look deeper with AI on the Lessons learned page |
| Hiring process read | The job's title and company, its rounds (names, kinds, who, done or not), its transcripts and notes, the next steps in your debriefs, and any text you paste. Not pay, the cover letter or What's in it for me | Yes |
| What interviewers shared | The transcript or notes as numbered parts, each with its start time and, when labeled, the speaker's name; the round's name, the company's name and the names of the interview's panel and the company's people. The AI answers with short lines about what each interviewer said about themselves (background, priorities, common ground, follow-ups, personal) and the words that show each; a line whose words are not really in that part, or that came from you, is dropped. It is told never to pull out health, religion, politics or similar topics. Nothing is kept until you tick it, and kept lines stay in the vault on that person | Yes, only when you press Find personal details with AI |
| Stories drafted from your answers | Your best answers that tell no story yet and are at least 60 words long (the newest 60 per run), each with the question it answers; the titles and headlines of your stories; your achievement and metric facts; and the competency names on your jobs. Not your shorter answers, transcripts, pay or other Profile facts. The AI answers with proposed stories (Situation, Task, Action, Result from what the answers say), the facts each proves, and answers that tell a story you already have. Nothing is saved until you press Save, and your answers are not changed | Yes, only when you press Draft stories |
| Round requirements from documents | The job's title and company, the round's name, kind, who it is with, format and length, the requirements the round shows now, your notes on the round, and the text of the documents attached to that round (a case study brief, an invitation, instructions). Not other rounds' documents, your CV, transcripts, pay or the cover letter. The AI answers with lines that replace a typical line, lines to add or take off, each with the words it rests on, plus the round's agenda with minutes, what it tests, its length and format, questions to expect and what the documents leave open; a line whose words are not really in what it read is marked as a suggestion and starts unticked. Nothing changes on the round until you tick and apply it | Yes, only when you press Adapt from documents on a round |
| Likely questions matched to interviewers | The job's title and company; the job description (up to 12,000 characters); the round's name and kind, its run of show, and its agenda, what it tests, how it is judged and questions to expect when the round has them; each interviewer's name, role, title and LinkedIn summary (headline, summary, roles, education), and what they shared about themselves in earlier calls; the interview's likely questions with who each is matched to; questions you took off; and questions really asked before by these people or by interviewers in the same role and kind of round, with the ones you saved for that role. Questions from other companies are sent without the company's name, and one that names the other company is left out. Not your answers, CV, transcripts, pay, notes or Profile facts. The AI answers with questions to add, move to someone else or take off, each with a reason, plus why and when each question may come up and what each person may care about. No question is added, moved or taken off until you accept it, and questions you set yourself are never changed | Yes, only when you press Match with AI (or Match again) on an interview |
| Thank-you note | The job brief, the round, interviewer names, your debrief notes, and the lines on each interviewer's card you marked In thank-you notes (follow-ups start marked; everything else starts unmarked) | Yes |
| GitHub and portfolio facts | The text read from your public GitHub profile (profile, repositories you own, top four READMEs) or the one portfolio page you saved. The prompt marks it as untrusted page content; facts land unverified | Yes |
| What interviewers care about and common ground | The interviewer's name, role, title, company and saved LinkedIn summary (headline, summary, roles, education), what they shared about their work in earlier calls (not lines marked Personal), and your verified facts (the newest 150, without recommendations). The AI answers with short background lines, what they likely care about and what you have in common. Common ground is kept only when it cites one of your verified facts and copies words from their profile | Yes, right after a LinkedIn PDF you upload is read, and when you press Read with AI (or Read again) on an interview |
| Interviewer profile | The interviewer's LinkedIn PDF text with contact details removed | Yes |
| Cheat sheet research and build | For the searches: company name, role title, round name and each interviewer's name, title and current public role, plus the sections you added and, for a section of your own, its title and what you typed you want in it. For the build: the same added sections and request, the job's saved role profile, its own or its role's (role, industry, level, hands-on share, your specification and the structure lines that are on), the job brief, the interview and its place in the hiring steps, interviewer summaries, verified facts, verified best answers, your answers from this job's earlier interview transcripts (sentences about pay removed) and the research, without the posted pay range. With "Research on file first" the company research is the company's research brief (already on this computer, less the sections you switched off for cheat sheets on the job), so the company search is skipped: only the interviewers and their team, added sections the brief does not cover and, when the brief is over 7 days old, recent news are searched | Yes |
| Cheat sheet role structure | The role, industry, level and hands-on share you chose for the job (or the role on the Roles page), the specification you typed for the role, the current structure lines, and the job's title and competencies (on a role: the role's name instead). Not pay, your facts, transcripts, interviewers, the cover letter or anything from another job. The answer is a proposal you review; no sheet follows it until you save it | Yes |
| Cheat sheet check | The finished sheet's lines about you and about the interviewers, with the verified facts each line cites | Yes |
| Cheat sheet import | The text of a sheet that is not already structured (a PDF, for example) | Yes |
| Cheat sheet shortened to one page | The readable text of the sheet's file (up to 200,000 characters) and the titles and addresses of its first 60 links. Its scripts, styles and pictures are removed on your computer first. Not the job, your facts or anything else in the app. The AI answers with a short version; a line with a figure the file does not have is dropped, the result is labeled as shortened by AI, and the file is kept | Yes, only when you press Shorten to one page on a sheet that does not fit the layout |

Not sent at all: questions-to-ask suggestions, the Stories page and story map, progress, look-alike
checks (other than Ask AI too), playbook HTML import, LinkedIn ZIP reading,
backups and exports. These run on your computer.

## Keeping the repository clean

- `data/`, `.env*`, recordings, archives and recovery keys are git-ignored.
- The pre-commit hook (`.githooks/pre-commit`) blocks those paths even when
  forced, and runs gitleaks if installed.
- CI scans the full git history with gitleaks on every push.

## Reporting a vulnerability

Please open a private security advisory on the GitHub repository rather than a
public issue.
