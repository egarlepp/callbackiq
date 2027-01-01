/*
 * The app's version and what each version added. The header badge shows the
 * newest version and opens the last 10 entries (WHATS_NEW_LIMIT). package.json "version" must match the
 * newest entry (a test checks it).
 *
 * To ship a new version: add an entry at the top, newest first, and bump
 * package.json to the same number. The minor stops at 99: after 0.99.x the
 * next feature release is 1.0.0, never 0.100.0 (see nextVersion below). Keep the wording plain: these lines are
 * read in the app, not by developers.
 */

export interface ReleaseFeatureGroup {
  /** A short area name, such as "Practice". */
  area: string;
  items: readonly string[];
}

export interface Release {
  /** Semantic version without the leading "v", such as "0.15.0". */
  version: string;
  /** Release date as YYYY-MM-DD. */
  date: string;
  /** One line on what the version is about. */
  summary: string;
  groups: readonly ReleaseFeatureGroup[];
}

export const RELEASES: readonly Release[] = [
  {
    version: "1.91.2",
    date: "2027-01-01",
    summary: "Security update to a development tool.",
    groups: [
      {
        area: "Security",
        items: ["Updated a library used only to check the code during development. Nothing in the app changes"],
      },
    ],
  },
  {
    version: "1.91.1",
    date: "2026-12-29",
    summary: "A best answer's page starts higher up.",
    groups: [
      {
        area: "My best answers",
        items: ["All best answers now sits beside the labels under the title instead of on its own line"],
      },
    ],
  },
  {
    version: "1.91.0",
    date: "2026-12-29",
    summary: "Confirm a sentence in your best answer with one click.",
    groups: [
      {
        area: "My best answers",
        items: [
          "What's missing has a This is true, save it button on every sentence. It saves your own words as a verified fact, with nothing to retype",
          "Correct the sentence in the box first and your answer changes with it. An example is optional",
          "The same button is on the Edit screen",
        ],
      },
    ],
  },
  {
    version: "1.90.0",
    date: "2026-12-29",
    summary: "Best answers say what is missing, and the AI can tighten or write one for you to compare.",
    groups: [
      {
        area: "My best answers",
        items: [
          "What's missing lists each sentence that needs proof. Type what is true, use a fact from your Profile, or drop the sentence",
          "Clean up my answer tightens your wording, and Write the best answer starts fresh from your verified facts. You see where every line came from and compare before anything is replaced",
          "All best answers, above the title, takes you back to the full list",
        ],
      },
      {
        area: "Editing an answer",
        items: [
          "Click a sentence and answer one question: what proves it? The closest facts are listed first, and a search finds the rest",
          "The same editor opens on a job's questions",
        ],
      },
    ],
  },
  {
    version: "1.89.2",
    date: "2026-12-24",
    summary: "The Guide, the full guide and the README pictures match the app again.",
    groups: [
      {
        area: "Guide",
        items: [
          "New step: Compare offers and negotiate",
          "Tips for automatic backups, searching everything with Ctrl+K, the interviewer you pick for a mock interview, and Next round",
        ],
      },
      {
        area: "Full guide and README",
        items: [
          "The cost table now covers checking your CV, matching likely questions, practicing a negotiation, naming speakers and other newer AI features",
          "New pictures of every screen shown, and one of Offers",
        ],
      },
    ],
  },
  {
    version: "1.89.1",
    date: "2026-12-24",
    summary: "Offers are easy to find.",
    groups: [
      {
        area: "Jobs, Offers",
        items: ["Offers has its own line in the Jobs menu", "Every job shows its Offer tab, before an offer comes too. Saving an offer there still moves the job to the Offer stage"],
      },
    ],
  },
  {
    version: "1.89.0",
    date: "2026-12-24",
    summary: "Practice the pay conversation out loud before you have it.",
    groups: [
      {
        area: "Jobs, Offers",
        items: [
          "Practice negotiating: rehearse asking for more, hearing no, asking for more time, or turning an offer down, with a friendly, firm or hurried recruiter",
          "On your own, ready-made recruiter lines are read out and nothing leaves this computer. Your recordings are turned into text here and not kept",
          "With the AI as recruiter, it reacts to what you say and writes a debrief. You tick what it may have and agree every time",
          "Afterwards: the first and lowest base you asked for, checked here against your lowest number, your longest answer, and six things a good call does",
        ],
      },
      {
        area: "Job page, Offer",
        items: ["Practice the call from the Offer tab. A line you save from a debrief shows under your asks for the real call"],
      },
      {
        area: "Privacy",
        items: ["Your lowest and target numbers, what other offers pay and your pay today are never sent to the AI, in a practice or anywhere else"],
      },
    ],
  },
  {
    version: "1.88.0",
    date: "2026-12-24",
    summary: "Compare offers, answer them in time and plan what to ask for.",
    groups: [
      {
        area: "Jobs, Offers",
        items: [
          "New tab: your offers side by side, with your pay today as the job to beat",
          "Deadlines shows when each offer needs an answer, beside the interviews you still have elsewhere, and warns when one cuts the other short",
          "Each offer gets a year-one total, split into what is certain, paid once, not promised and in equity. You set how much of the equity counts",
          "Rate each offer on what matters to you and get a fit score. The detail stays folded until you open it",
        ],
      },
      {
        area: "Job page, Offer",
        items: [
          "What they offered beside what you'll ask for, your reason, and where each ask stands",
          "Your target and lowest number, a log of what has happened, and a ready-made note asking for more time",
        ],
      },
      {
        area: "Home and calendar",
        items: ["Offers to answer shows the days left and the asks you still have to make. The deadline is on the job's calendar too"],
      },
      {
        area: "Privacy",
        items: ["Offers, asks and your numbers stay in your encrypted database. Nothing here is sent to the AI"],
      },
    ],
  },
  {
    version: "1.87.0",
    date: "2026-12-24",
    summary: "Search everything from one box.",
    groups: [
      {
        area: "Search everywhere",
        items: [
          "Press Ctrl+K (Cmd+K on a Mac), or Search in the header, on any page",
          "It finds people, jobs, companies, questions, stories, facts, interviews, notes, transcripts, cheat sheets and imported files, and shows the words around each match",
          "A transcript result opens on the part where it was said, once its speakers are labeled",
          "Arrow keys move, Enter opens, Ctrl+Enter opens in a new tab. The buttons on top narrow it to one kind",
          "It runs on this computer with no AI, and its index stays inside the encrypted database",
        ],
      },
    ],
  },
  {
    version: "1.86.0",
    date: "2026-12-24",
    summary: "Mock interviews can now push back, cut in and speak in a natural voice.",
    groups: [
      {
        area: "Mock interview",
        items: [
          "Pick your interviewer: Questions only, Standard, Probing (pushes back, up to twice on one answer) or Tough (also cuts in when you ramble or run over)",
          "Keep the conversation moving: recording starts when the question has been asked, and your answer is sent as soon as it is transcribed",
          "The interviewer waits at most 12 seconds before moving on, so a slow AI no longer stalls the interview",
          "The debrief adds Under pressure: how you handled the pushback",
        ],
      },
      {
        area: "Settings, Speech",
        items: [
          "Interviewer voice: download a free natural voice (129 MB) that runs on your computer and reads the questions in mock interviews and practice",
        ],
      },
    ],
  },
  {
    version: "1.85.0",
    date: "2026-12-24",
    summary: "Practice feedback opens by itself every time, and every change is now tested in a real browser.",
    groups: [
      {
        area: "Practice",
        items: ["When your answer is scored, the feedback opens by itself. Before, the page often moved on to the next question instead, and you had to open the feedback from the header"],
      },
      {
        area: "Background work",
        items: ["A page now shows its results even when the work finishes within a second. Before, it could keep showing the old content until you reloaded it"],
      },
      {
        area: "Behind the scenes",
        items: ["Every change to the app is now checked by a browser that opens every page and clicks through setting up, adding a job, importing a transcript and practicing, on made-up data"],
      },
    ],
  },
  {
    version: "1.84.0",
    date: "2026-12-24",
    summary: "Save jobs before you apply, and check your CV against the posting.",
    groups: [
      {
        area: "Jobs",
        items: [
          "New stage, Saved, for a job you have not applied to yet. Saved jobs have their own group and stay out of your pipeline numbers",
          "Press I applied on a saved job when you send your application. Adding an interview moves it on to Applied too",
        ],
      },
      {
        area: "Check your CV",
        items: [
          "Compare a CV with a job's description: what to change before you send it, the gaps to be ready for, and what it already covers",
          "Each line shows the posting's words and your CV's words. Suggested changes use only your CV and your verified facts",
          "Check several CVs for the same job and compare the results",
          "This sends the CV's text to your AI service, only when you press the button. Email, phone and links are removed first; your name and employers are not",
        ],
      },
    ],
  },
  {
    version: "1.83.0",
    date: "2026-12-24",
    summary: "Automatic backups to a folder you pick, and a reminder when you don't have one.",
    groups: [
      {
        area: "Settings, Backup and export",
        items: [
          "Automatic backups: pick a folder once and the app saves an encrypted copy there every day, every 3 days or every week while it is unlocked",
          "Choose another drive or a folder OneDrive, Google Drive, Dropbox or iCloud syncs. The app offers the ones it finds and warns you if the folder is on the same drive as your data",
          "Every copy is checked after it is written, and only the newest 7, 14 or 30 are kept",
          "Restore an automatic copy the same way as one you download",
        ],
      },
      {
        area: "Home",
        items: [
          "A line at the top tells you when you have no backup, when the last one is a week old, or when automatic backups have stopped working and why",
        ],
      },
    ],
  },
  {
    version: "1.82.0",
    date: "2026-12-24",
    summary: "See what the rounds you passed had in common.",
    groups: [
      {
        area: "Calibrate, Next round",
        items: [
          "A new page puts the interviews that led to another step beside the ones that didn't: your scores, answer length, fillers, hedges, figures, lessons followed and the stories you told",
          "Every line shows both averages, how many interviews are behind them, a dot per interview, and how often luck alone would look the same. With fewer than 3 interviews on a side it says there are too few to tell",
          "Compare every round together, or one kind of round at a time",
          "Whether you passed is read from the job: a later interview or an offer means yes. Where that is wrong, set Passed, Not passed or Don't count it",
          "Worked out on your computer; nothing is sent to the AI",
        ],
      },
    ],
  },
  {
    version: "1.81.0",
    date: "2026-12-23",
    summary: "See what each interviewer likely cares about and what you have in common.",
    groups: [
      {
        area: "Who you're meeting",
        items: [
          "Each person now shows Likely to care about and Common ground, on the card and in the full profile",
          "Their background is short bullets instead of a paragraph",
          "The AI fills these in when it reads a LinkedIn PDF. For people you already added, click Read with AI once",
          "Common ground must rest on one of your verified facts and on words in their profile; hover over a line to see them",
        ],
      },
    ],
  },
  {
    version: "1.80.0",
    date: "2026-12-23",
    summary: "Match an interview's likely questions to the people you're meeting, and make them your own.",
    groups: [
      {
        area: "Interview page, likely questions",
        items: [
          "Match with AI works out who would ask what from each person's role, title, profile and what they've shared, the round's plan and the job description. It suggests questions to add, move or take off, each with a reason, and nothing changes until you accept it",
          "Each matched question says why that person would ask it and when in the call it fits",
          "Set who asks a question, change its wording, take it off (with undo) or add your own. Anything you set is marked Yours and the AI leaves it alone",
          "At least three places are kept for questions from the job description, so earlier interviews don't crowd them out",
        ],
      },
      {
        area: "What carries over",
        items: [
          "Meet someone again and the questions from your earlier interviews with them come back as suggestions, the ones they really asked first",
          "Save for this role keeps a question for that kind of interviewer and round, and suggests it at any company. A question that names a company stays with that company",
        ],
      },
      {
        area: "Who you're meeting",
        items: ["After a match, each person shows what they will likely look at in this round and care about, marked as the AI's reading"],
      },
    ],
  },
  {
    version: "1.79.0",
    date: "2026-12-23",
    summary: "Replace or delete anything kept with a job.",
    groups: [
      {
        area: "Job page, Artifacts",
        items: [
          "Everything under Artifacts now has Replace (Edit for a link) and Delete buttons beside it: cheat sheets, job description, documents, links, transcripts and notes, and the company's interview pack",
          "A replacement takes the old one's place, with the same name, round and people, and the old file is deleted",
          "Take a CV off the job, or upload a newer one, without leaving the job",
          "The job description says when Job Fit still shows competencies read from the version before",
        ],
      },
      {
        area: "Cheat sheets",
        items: [
          "Replace a sheet with a newer file or pasted text, from the job or from the sheet's own page",
          "Undo last change is on the job page too, and now brings back the original file along with the text",
        ],
      },
    ],
  },
  {
    version: "1.78.0",
    date: "2026-12-23",
    summary: "The interview page's Before the call tab has a new three-column layout.",
    groups: [
      {
        area: "Interview page",
        items: [
          "Three columns: cheat sheet and run of show on the left, your next step, days and likely questions in the middle, people and questions to ask on the right",
          "Likely questions switch between cards and a list, and the page remembers your choice",
          "Interviews with several people say what the panel will likely ask, and you can filter by person; questions one of them asked you before for this job are marked as theirs",
          "Click a person to see more about them, or open Full profiles for everything kept on them in a side panel",
          "Questions to ask from your library open in a side panel, and one click takes a question off the list",
          "Saving on the Before the call tab of a past interview keeps you on that tab",
          "The dossier names everyone on the interview, not only the first person",
        ],
      },
    ],
  },
  {
    version: "1.77.7",
    date: "2026-12-22",
    summary: "The guide and security page cover long cheat sheets and the latest protections.",
    groups: [
      {
        area: "Docs",
        items: [
          "The Guide page and README explain what to do with a cheat sheet too long for one page",
          "SECURITY.md lists the protections against other websites and the limit on restored backups",
          "Troubleshooting covers the message you see when the app is opened by any address other than this computer's",
        ],
      },
    ],
  },
  {
    version: "1.77.6",
    date: "2026-12-22",
    summary: "Uploads over 10 MB work again.",
    groups: [
      {
        area: "Fixes",
        items: [
          "Restoring a backup, importing a recording and uploading a file work again above 10 MB. Versions 1.77.1 to 1.77.5 cut them short.",
          "Backups made with those versions are complete and can be restored.",
        ],
      },
    ],
  },
  {
    version: "1.77.5",
    date: "2026-12-22",
    summary: "What's new is shorter: it lists the last 10 versions.",
    groups: [
      {
        area: "What's new",
        items: [
          "The What's new card shows the last 10 versions instead of every version ever released, and says so under its title.",
        ],
      },
    ],
  },
  {
    version: "1.77.4",
    date: "2026-12-22",
    summary: "A round with a cheat sheet attached no longer shows as having no sheet.",
    groups: [
      {
        area: "Cheat sheets",
        items: [
          "Attaching a sheet to a round now clears its \"no sheet yet\" row in the job's Artifacts",
          "The Interviews list, the round's panel, the interview page, Home's readiness and the Cheat sheets page count that sheet too, and open it",
          "You can still build one for the interview as well: Build one too, beside the attached sheet",
        ],
      },
    ],
  },
  {
    version: "1.77.2",
    date: "2026-12-22",
    summary: "Small hardening of backups, framing and the build's secret scan.",
    groups: [
      {
        area: "Security",
        items: [
          "A restored backup can no longer ask for an unreasonable amount of work to unlock, which could have stalled a restore.",
          "The app refuses to be embedded in another website's frame, so its buttons cannot be hidden behind a decoy page.",
          "The build's secret scanner is now verified by checksum before it runs.",
        ],
      },
    ],
  },
  {
    version: "1.77.1",
    date: "2026-12-22",
    summary: "The app only answers requests addressed to this computer.",
    groups: [
      {
        area: "Security",
        items: [
          "CallbackIQ now refuses any request that is not addressed to this computer, so another website open in your browser can no longer reach your vault.",
        ],
      },
    ],
  },
  {
    version: "1.77.0",
    date: "2026-12-22",
    summary: "The AI can shorten a long cheat sheet to one page.",
    groups: [
      {
        area: "Cheat sheets",
        items: [
          "A sheet too long for the one-page layout now offers Shorten to one page: the AI picks and tightens the most useful lines into a sheet you can read here, edit and print.",
          "Before it runs, it says what is left out, what is sent and to which AI, and roughly what it costs. Scripts and pictures are never sent.",
          "The result is labeled as shortened by AI, on screen and in print. Your file is kept, and Undo last change brings it back as it was.",
          "A line with a figure your file does not have is dropped, and you are told how many were.",
          "Pick the model for it in Settings, under Cheat sheets.",
        ],
      },
    ],
  },
  {
    version: "1.76.2",
    date: "2026-12-22",
    summary: "Fresh made-up examples in the guide, the code and the tests. Nothing in the app works differently.",
    groups: [
      {
        area: "Behind the scenes",
        items: ["Reworded the sample answers, headings and figures used as examples in the guide, the AI instructions and the tests"],
      },
    ],
  },
  {
    version: "1.76.1",
    date: "2026-12-22",
    summary: "The setup guide no longer says live scoring and transcription are untested.",
    groups: [
      {
        area: "Docs",
        items: [
          "Scoring with a real Claude key and transcribing real recordings have now been checked on a user's PC, so the README and setup guide say so",
          "The first live check in the guide stays, as a quick test of your own AI service, speech model and microphone",
        ],
      },
    ],
  },
  {
    version: "1.76.0",
    date: "2026-12-22",
    summary: "Long cheat sheets attach, and any sheet's file can open in its own browser tab.",
    groups: [
      {
        area: "Cheat sheets",
        items: [
          "A sheet is no longer refused for being long. One that does not fit the one-page layout opens as the file you attached, with nothing left out, and says why.",
          "Open in a browser tab shows a sheet's file in its own tab. The file stays in the app; an HTML file's buttons, filters, flash cards and quizzes work there, cut off from your data, with internet requests blocked. Saved scores are not kept.",
          "Inside the app, a sheet with scripts says they are switched off, why, and what won't work.",
          "A file over 5 MB is still refused, and the message now says its size, the limit and what to do instead.",
        ],
      },
    ],
  },
  {
    version: "1.75.2",
    date: "2026-12-22",
    summary: "The app's wording fits whichever AI you connect, not only Claude.",
    groups: [
      {
        area: "AI",
        items: [
          "Messages that asked for a Claude API key now ask you to connect an AI service: Claude, another online service or a model on your computer",
          "Buttons and labels say AI: What the AI sees, Ask AI too, Draft with AI, Analyze with AI, Label speakers with AI",
          "When an AI request fails in the background and the app no longer knows which service it was, the message no longer blames Claude",
          "Claude is still named where only Claude is meant: its key, its models and its prices in Settings",
        ],
      },
    ],
  },
  {
    version: "1.75.1",
    date: "2026-12-22",
    summary: "The Guide page matches the app as it is today.",
    groups: [
      {
        area: "Guide",
        items: [
          "Connect an AI service replaces Add your Claude API key, here and on Home. Claude, other online services and models on your computer are offered side by side, and the README and written guide do the same.",
          "The speech step says how to download a model in the app, with no Handy needed.",
          "New tips cover the prep steps board, pausing a round or a job, a company's interview pack and a full mock of one round.",
          "It also points to Settings, Storage, and to the install steps for Windows, Mac and Linux.",
        ],
      },
    ],
  },
  {
    version: "1.75.0",
    date: "2026-12-22",
    summary: "See how much space the app uses, and where it is on your computer.",
    groups: [
      {
        area: "Settings",
        items: [
          "Storage is a new Settings section: the total size of your data, split into the database, documents, pictures, interview recordings, practice recordings and speech models.",
          "It shows the full path of the app folder, the data folder, the database and the stored files, each with a Copy button.",
          "Speech models kept outside the data folder, such as Handy's, are listed separately and not counted.",
          "The app's own size is shown too: installed packages, build cache and code, plus the free space left on the drive.",
        ],
      },
    ],
  },
  {
    version: "1.74.1",
    date: "2026-12-22",
    summary: "Setup steps for Mac and Linux, and the one-step setup command now works.",
    groups: [
      {
        area: "Setup",
        items: [
          "The README and guide have install steps for Windows, Mac and Linux. CallbackIQ has been tested on Windows and Linux, but not on a Mac yet.",
          "Fixed: npm run setup, setup:update and setup:check stopped with \"Missing script\". All three now run.",
          "To get this version, stop the app and run git pull, npm ci, npm run dev. After that, npm run setup:update -- --start does it in one step.",
        ],
      },
    ],
  },
  {
    version: "1.74.0",
    date: "2026-12-22",
    summary: "Company research works with every online AI service, not only Claude.",
    groups: [
      {
        area: "Companies",
        items: [
          "Company research, Add to this brief and Fill details can run on OpenAI, Google Gemini, xAI Grok, Groq or OpenRouter, each with its own web search. No Claude key is needed then.",
          "Sources are listed as before. Only pages the service reports having found count, and an answer without any source is not saved.",
          "The page names the service that does the search and says what is sent to it.",
        ],
      },
      {
        area: "Cheat sheets",
        items: ["Generate can research and write with any online service. The research and the writing can use different ones."],
      },
      {
        area: "Settings",
        items: [
          "Under Model for each task, the tasks that search the web now offer your online services. Models on this computer can't search, so they are not listed there.",
          "If your default model is an online service, these tasks now use it too. Pick a Claude model for them to keep them on Claude.",
          "On Groq, only the openai/gpt-oss models can search. On a server of your own, the app tells you if it has no web search.",
        ],
      },
    ],
  },
  {
    version: "1.73.1",
    date: "2026-12-22",
    summary: "The README and guides are up to date, with new screenshots.",
    groups: [
      {
        area: "Docs",
        items: [
          "The README opens with what the app does, who it is for, what it costs and how to suggest an idea, in plain words.",
          "It says which AI you can use: Claude, another online service, or a model on your own computer, and which features need Claude.",
          "The guide covers prep steps for each kind of round, pausing a round or a job, and the rounds timeline. Every screenshot is new and uses made-up sample data.",
        ],
      },
      {
        area: "Settings",
        items: [
          "The Speech model page no longer suggests models for other languages. CallbackIQ transcribes in English only for now.",
        ],
      },
    ],
  },
  {
    version: "1.73.0",
    date: "2026-12-22",
    summary: "Attach a cheat sheet right where a round is missing one.",
    groups: [
      {
        area: "Jobs",
        items: [
          "Under Artifacts, an interview with no cheat sheet yet now offers Attach beside Build, both in the list and on the right. It opens the form with that interview already picked.",
          "In Attach a sheet you already have, picking a round or an interview fills in a name for the sheet and the meeting date, when one is set. A name or date you typed yourself is kept when you pick another. The Cheat sheets page does the same.",
          "The name you give an interview's sheet is now kept and shown in the lists. Before, it was dropped and the interview's name shown instead.",
        ],
      },
    ],
  },
  {
    version: "1.72.0",
    date: "2026-12-22",
    summary: "Prep steps are a board with a column per day.",
    groups: [
      {
        area: "Jobs",
        items: [
          "Under Prep by round, a round's prep steps now use the full width: one column per day counting back from the interview, with today's column marked.",
          "A Do now line above the board names the step to do first, with its button and Mark done, and the step after it.",
          "A day with every step ticked folds into a thin strip with its name written top to bottom. Click it to open it again.",
          "Thin filter pills pick out one kind of step (Kind, Document, Yours, Every round); the others fade.",
          "Edit steps still opens the list where you reword, reorder, take off and add steps.",
        ],
      },
    ],
  },
  {
    version: "1.71.0",
    date: "2026-12-22",
    summary: "Home lists your upcoming interviews, however far off.",
    groups: [
      {
        area: "Home",
        items: [
          "Upcoming interviews replaces Next week at the top of Home. It lists what is booked after this week, even weeks away, with the day, the time and the week each one falls in.",
          "Each interview shows whether it is Active or Paused, and Open round takes you to it.",
          "When you pick another week on the calendar, the list shows everything still to come outside that week.",
        ],
      },
    ],
  },
  {
    version: "1.70.0",
    date: "2026-12-22",
    summary: "Pause a whole job, and see at a glance what is active or paused.",
    groups: [
      {
        area: "Jobs",
        items: [
          "The jobs tables have a button beside the stage that shows where a job stands: play while it is active, pause while it is on hold. Click it to switch, and hover to read which it is and since when.",
          "Pause a whole job from the top of its page. It shows how long it has been paused, its interviews still to come keep their dates but do not count as coming up, and Home stops suggesting work for it.",
          "Under Prep by round, the pause button now sits beside the round's name and shows Active, or Paused with the number of days.",
        ],
      },
    ],
  },
  {
    version: "1.69.1",
    date: "2026-12-22",
    summary: "Finished rounds keep their names on one line.",
    groups: [
      {
        area: "Jobs",
        items: ["Under Prep by round, a finished round's name stays on one line and ends in … when it is too long. Hover over the round to read the full name."],
      },
    ],
  },
  {
    version: "1.69.0",
    date: "2026-12-22",
    summary: "Put a round on hold with Pause, and follow a job's rounds on a timeline.",
    groups: [
      {
        area: "Jobs",
        items: [
          "Pause a round when the process stalls, from the round's own actions under Prep by round. It keeps its place, people, prep and date. Resume takes it off hold; booking it does too.",
          "A paused round shows as Paused wherever a status does: the job page and its interviews, the interview page, Job Pipeline, Job Fit, Home, the calendars, Companies and Roles. A paused interview is not counted as your next one, and does not ask for prep or a debrief.",
          "Under Prep by round a timeline runs below the rounds, from a circle at the start to an arrowhead at the end, solid up to where you are now. Symbols on it mark completed, active, paused, booked and skipped rounds.",
          "Finished rounds shrink and fade, at the top of the job page and under Prep by round. Hover over one to see when it started (the day the round before it was held) and when it was completed.",
        ],
      },
    ],
  },
  {
    version: "1.68.0",
    date: "2026-12-22",
    summary: "Prep steps now fit the round: its kind and its documents decide the list, and you can edit every step.",
    groups: [
      {
        area: "Jobs",
        items: [
          "Under Prep by round, a booked round's Prep steps are built for that round. For this round lists the kind's own prep (a case study and a recruiter screen no longer share a list), or what the round's documents ask for once the AI has read them, each marked Kind, Document or Yours. Every round holds the cheat sheet, the logistics check, the debrief and the thank-you notes.",
          "The practice step drills the round's own questions to expect, and the mock step runs a mock of this round. A short screen starts without the mock and the cheat sheet; a closing round has nothing to drill.",
          "The job-wide steps (your CV, the job description, the company brief) count once, on the job's first booked round. Later rounds only show the ones still open.",
          "Edit steps: reword a step, change its day, move it among the steps due the same day, take it off and bring it back, or add your own. Reset to the typical steps undoes the changes and keeps your ticks.",
          "Use these for every round of that kind saves the days, the order and the steps you added or took off, on every job. Roles, Rounds shows what is saved for a kind and can clear it.",
          "A prep step ticked here is ticked in the round's structure too, and the other way round. Ticks you already made are kept.",
        ],
      },
    ],
  },
  {
    version: "1.67.1",
    date: "2026-12-22",
    summary: "Add a cheat sheet you already have right from a round, and rounds still to schedule look the same everywhere.",
    groups: [
      {
        area: "Jobs",
        items: [
          "Under Prep by round, a booked round with no cheat sheet now offers Add one you have beside Build a cheat sheet. It opens Artifacts with that interview already picked.",
          "Rounds not booked yet have a dashed border under Prep by round, the same as their chip at the top of the job page.",
        ],
      },
    ],
  },
  {
    version: "1.67.0",
    date: "2026-12-22",
    summary: "A job's Artifacts tab is now a list with a reader beside it, shows each file's type, and has a place for links.",
    groups: [
      {
        area: "Jobs",
        items: [
          "Artifacts uses the full width: everything kept with the job is in one list on the left, and what you click opens on the right. PDFs, pictures, web pages, job descriptions, transcripts and cheat sheets open right there.",
          "Each line shows its file type, such as PDF, MD, HTML or DOCX, and the round it belongs to. Items from the company's interview pack are marked Company.",
          "New Links section: keep web pages with a job, with a title, your note and a round. The job posting and the company website from the job's details are listed there too.",
          "One Add button for a file, a link, a transcript or recording, or a cheat sheet you already have.",
          "A file or link you align to a round opens in the reader when you click it on Prep by round.",
        ],
      },
    ],
  },
  {
    version: "1.66.0",
    date: "2026-12-22",
    summary: "Company interview packs: keep the guide a company gives every candidate, open it in the app, and have Claude pull out the highlights.",
    groups: [
      {
        area: "Companies",
        items: [
          "Interview pack: a new section on each company page for its general candidate guide. Add documents, links or pasted text, and click one to open it right there: PDFs, pictures, web pages and text.",
          "Some sites don't let other apps show their pages. For those you see the text saved from the page, with a button to open it in a new tab.",
          "AI Assessment reads the pack and lists the interview stages and what to bring, what they look for, how to prepare, practical details, company facts and questions you could ask. Show the words each line comes from with one tick.",
          "The Companies table has an Interview pack column with a button that opens the pack.",
          "The cards on a company page now open and close, and stay how you left them. Interview pack and Research brief start closed.",
        ],
      },
      {
        area: "Jobs",
        items: ["A company's interview pack shows in the Documents of each of its jobs, on the Artifacts tab, and opens there too."],
      },
    ],
  },
  {
    version: "1.65.1",
    date: "2026-12-22",
    summary: "The section titles inside a round follow your card title bar style, so they stand out.",
    groups: [
      {
        area: "Jobs",
        items: [
          "Under Prep by round, the title rows of a round's sections (Agenda, How it runs, Judged on, Deliverables, Prep steps, Drill, Questions to ask and the rest) now use the card title bar style from Settings, Colors: dark, subtle, light or plain, in your theme color. They were a pale gray row that was hard to see.",
        ],
      },
    ],
  },
  {
    version: "1.65.0",
    date: "2026-12-21",
    summary: "Setup and progress moves to the top of Home.",
    groups: [
      {
        area: "Home",
        items: [
          "Setup and progress is now a row in the banner, above Readiness, Pipeline and Momentum, instead of a card at the bottom of the page. It shows your progress and the next step, with Do it to open it.",
          "It shows whenever a Set up or Prepare step is left, even with your numbers hidden, and goes away once they are all done.",
        ],
      },
    ],
  },
  {
    version: "1.64.0",
    date: "2026-12-21",
    summary: "Possible lessons from your own calls, and lessons the app counts by itself with no AI.",
    groups: [
      {
        area: "Lessons learned",
        items: [
          "Possible lessons: a second column shows patterns from two or more of your calls that aren't lessons yet, from filler words, slow starts, long answers, hedges and answers with no figure, your low-scored rubric parts, and your debriefs. No AI needed.",
          "Open one to see it call by call and where it showed. Add it, mark it the same as a lesson you have, or dismiss it; a dismissed count or score comes back only if it gets clearly worse.",
          "Counted lessons: a lesson can now be checked by counting, such as at most 3 fillers a minute. It is scored on every labeled call at once, including past ones, with no AI. Change the number any time.",
          "Look deeper with AI reads your newest labeled calls for habits counting can't find, such as a question you didn't answer. It runs only when you press it, and shows a quote only when your transcript really says it.",
          "Add a lesson is now a link at the top of Your lessons, and Lessons followed across your calls sits under them.",
        ],
      },
    ],
  },
  {
    version: "1.63.0",
    date: "2026-12-21",
    summary: "A tidier review page: score and delivery together, your answer beside your scores, every card folds.",
    groups: [
      {
        area: "Scoring",
        items: [
          "Review Claude's score: Claude's overall score sits in a navy panel with a bar per dimension, beside the Delivery facts, in one Score and delivery card.",
          "Your answer sits beside Your scores and stays in view as you scroll, with Clean up this answer right under it. The cleaned-up answer shows full width below.",
          "Each dimension is one compact row: its name, Claude's score and your 1 to 5. Hover the name to see what a 1, 3 and 5 look like; Add a note opens the note box.",
          "Every card on the page folds. The page opens with only Score and delivery unfolded; after a clean-up, the clean-up cards open too.",
        ],
      },
    ],
  },
  {
    version: "1.62.0",
    date: "2026-12-21",
    summary: "Clean up with AI: rebuild a scored answer from your own points, with every addition marked.",
    groups: [
      {
        area: "Scoring",
        items: [
          "Clean up this answer, on a scored answer's page: Claude rebuilds it from your own key points in the Classic (STAR) or Outcome first shape, at a spoken length. It runs only when you press the button.",
          "Every sentence is marked: your point reworded, from a verified fact, added by Claude, or a gap for you to fill. The app checks the marks itself, and a number that is not in your answer or a verified fact becomes a gap.",
          "Cards show length and fillers before and after, and a list shows which of your key points went where and which were left out.",
          "Save as my best answer keeps it as a Draft best answer until verified facts back each sentence. Your original answer and its score never change.",
        ],
      },
    ],
  },
  {
    version: "1.61.0",
    date: "2026-12-21",
    summary: "Stories are their own thing now: one real event told as STAR, linked to the answers that tell it, and the Story map shows stories only.",
    groups: [
      {
        area: "Stories",
        items: [
          "New page Questions, Stories. A story is one real event from your work: Situation, Task, Action and Result, a one-line headline, the achievements it proves and the competencies it shows. Each story says how finished it is: Complete, a part missing, No number in the result, or Only a title so far.",
          "Start one with New story, or from an achievement on your Profile with Draft from an achievement. Link the best answers that tell it under the editor; the answers themselves don't change.",
          "Draft from my answers has Claude read your best answers that tell no story yet and are at least 60 words long. It proposes stories from what they say, or says an answer tells a story you already have. Nothing is saved until you press Save. An achievement your answers state that isn't on your Profile is added there unverified, for you to check.",
        ],
      },
      {
        area: "Story map",
        items: [
          "The map now shows your stories, not single answers, so it no longer turns every short answer into a story named after its question.",
          "No more scrolling sideways: each competency is a row with its stories beside it. Pick one to see its stories, the questions each is told to, and Practice links on the right.",
          "New cards: competencies with only one story, and core competencies with a complete story. A line tells you how many best answers tell no story, with a link to draft some.",
        ],
      },
    ],
  },
  {
    version: "1.60.0",
    date: "2026-12-21",
    summary: "Review scores is easier to read: smaller combined cards, hover text on every column, and Demo of you is now called Outcome first.",
    groups: [
      {
        area: "Review scores",
        items: [
          "Review the next answer now sits on the same row as the Classic STAR / Outcome first switch.",
          "The cards are smaller and fit on one row: Scored · waiting, Agreed · changed, a new Average score (Claude against you, over the answers you reviewed), Fillers per minute with your most used filler, a new Answer length card with the average and the longest, \"I\" share and With a number. The median lead-in card is gone; the Lead-in column still shows it per answer.",
          "Hover over a column header, such as I : we, to see what it shows, an example and what it measures.",
        ],
      },
      {
        area: "Methods",
        items: [
          "Demo of you is now called Outcome first, a name that says what it asks for: lead with the result and a number, then how you did it, one proof point, at most one check-in, and a close. Hover the i next to the switch for the full description of both methods. Your scores and answers are unchanged.",
        ],
      },
    ],
  },
  {
    version: "1.59.0",
    date: "2026-12-21",
    summary: "The menus follow the order you work in: Questions, then Calibrate, then Practice last.",
    groups: [
      {
        area: "Menus",
        items: [
          "Insights is now Calibrate and sits before Practice, which moves to the end of the bar: learn what they ask and write your answers, check your stories and the scorer, then practice.",
          "Calibrate holds the Story map and Scoring. Scoring is one page with three tabs in order: Rubrics, Review scores and Check the scorer. Old links still open the right tab.",
          "Patterns moves to Questions, next to the Question bank it reads from. Progress moves to the end of Practice, under How it's going.",
        ],
      },
      {
        area: "Guide",
        items: [
          "The Guide follows the same order: Write your best answers, Check your story coverage and Calibrate the scorer now come before practice, and a new Watch your progress step follows the mock interview.",
        ],
      },
    ],
  },
  {
    version: "1.58.0",
    date: "2026-12-21",
    summary: "Delivery facts: filler words, hedges, lead-in, numbers and more, counted on every answer.",
    groups: [
      {
        area: "Delivery facts",
        items: [
          "Every answer now shows Delivery facts, counted on this computer from its words: filler words with a count per word, length, pace, lead-in before the answer starts, hedges, I vs we, numbers and long pauses. Nothing is sent to Claude to count them.",
          "Highlight counted words marks fillers, hedges, I and we, numbers and the lead-in in the answer text, on Practice feedback and on each answer in Review scores.",
          "Answers from imported interviews are counted as written: Teams, Zoom and Otter often leave out um and uh, so their filler count is labeled that way and their length is estimated.",
        ],
      },
      {
        area: "Review scores and Progress",
        items: [
          "Review scores has columns for fillers, length, lead-in, hedges, I vs we and numbers, five new metric cards and filters such as Fillers over target and No numbers.",
          "Progress shows fillers per minute by week for practice and for interviews, your most used fillers, and how your answer habits changed from your first answers to your latest.",
        ],
      },
      {
        area: "Scoring",
        items: [
          "Claude's scorer now gets the counts with every answer, so its delivery scores rest on the same numbers you see.",
          "\"Kind of\" and \"sort of\" count as hedges now, not as fillers, in practice too.",
          "Settings, Words counted lets you change the filler and hedge lists. Scoring always uses the default lists, so editing yours never moves a score.",
          "Fix: on a single answer in Review scores, the Classic / Demo of you switch led to a page not found. It is gone; the page says which methodology the answer was scored in, and old links open that one.",
        ],
      },
    ],
  },
  {
    version: "1.57.0",
    date: "2026-12-21",
    summary: "See every scoring rubric in the app, and make your own version of one.",
    groups: [
      {
        area: "Rubrics",
        items: [
          "A new page under Insights, Rubrics shows all twelve rubrics: weights, what a 1, 3 and 5 look like, the length and pace targets, which dimensions count in the agreement check, and whether each is calibrated.",
          "Each dimension shows how often you changed Claude's score on Review scores, with your latest notes, so you can see which part of a rubric to reword.",
          "Make my version copies a rubric into your vault to change its names, weights, anchors, red flags, targets and which dimensions count in the check. It scores new answers from then on as v101 and up, and starts uncalibrated.",
        ],
      },
    ],
  },
  {
    version: "1.56.0",
    date: "2026-12-21",
    summary: "Claude scores your interview answers first, and you review its scores instead of grading from scratch.",
    groups: [
      {
        area: "Review scores",
        items: [
          "A new page under Insights, Review scores. Score all has Claude score every answer from your imported interviews that has no score yet, in the background, and shows the estimated cost and time before you press it.",
          "Open an answer to see Claude's score and reason for each rubric dimension. Agree with all of them in one click (or press A), or change a score and add a short note on why. Cards count what is waiting, agreed and changed.",
          "Your reviews are kept beside Claude's scores, so the dimensions you change most show where a rubric needs work.",
        ],
      },
      {
        area: "Check the scorer",
        items: [
          "Grading is now called Check the scorer. Only grades you make blind, before seeing Claude's score, count in the agreement check.",
          "After you save a grade, the page shows your score beside Claude's for each dimension. A regrade made after that, or a grade on an answer you already reviewed, is kept but left out of the check.",
          "Answers you reviewed drop out of the list to grade, so keep about 5 per question type unreviewed for the check.",
        ],
      },
    ],
  },
  {
    version: "1.55.0",
    date: "2026-12-20",
    summary: "Settings, Speech model is laid out as four steps, with one table for which model each kind of recording uses.",
    groups: [
      {
        area: "Speech model",
        items: [
          "A slim row of steps runs across the top: Get a model, Choose for each use, Check it works and Review runs. Each turns green when done or amber when there is something to do, and hovering over it says what to do. Click a step to jump to its card.",
          "Models and where each is used is one table: a row per model, a Default column and a column for practice answers, recorded interviews and transcript times. Pick a radio in each column and press Save choices once. Tiles above it show what each use runs now.",
          "Models you can download sit in the same table under their family, with Download, and models this page downloaded have a Delete button in their row.",
          "Test speech setup sits beside Voice separation, and Speech runs adds a Failed count to its figures.",
        ],
      },
    ],
  },
  {
    version: "1.54.1",
    date: "2026-12-20",
    summary: "The README and the setup and usage guide now cover Patterns, the per-type agreement check and today's other additions, and the rubrics have their own write-up.",
    groups: [
      {
        area: "Docs",
        items: [
          "The guide's Calibrate the scorer step explains that each question type is calibrated on its own: 10 graded answers to run the check, then 5 of a type and 80% agreement for that type to drop Uncalibrated.",
          "The guide now covers Insights, Patterns, and the README's feature list adds Patterns, the full mock of one round, passphrase changes, round boxes, research sections per job and speech model downloads.",
          "A new rubrics/README.md lists the twelve rubrics with their dimensions, weights and delivery targets, how a score is worked out, how the agreement check judges it, and how to change a rubric safely.",
        ],
      },
    ],
  },
  {
    version: "1.54.0",
    date: "2026-12-20",
    summary: "Company research now works section by section for each job, cheat sheets start from the research on file, round lines can be dragged into your order, and Roles, Rounds sets the boxes each kind of round shows.",
    groups: [
      {
        area: "Company research on a job",
        items: [
          "The This company tab of a job now shows what Dig deeper added to the brief, marked Added, after the brief's own sections.",
          "Each section has two switches, Claude sees and Cheat sheets. Turn one off to keep that section out of this job's What Claude sees brief or out of what its cheat sheets are built from. Both start on, and other jobs at the company are not affected.",
          "What Claude sees now includes the Dig deeper sections, and lists the brief's sections under Company research with a tick each. If a job's company research is sent as a digest and the brief has Dig deeper sections, the digest shows as out of date until it is written again.",
        ],
      },
      {
        area: "Cheat sheets",
        items: [
          "Generate has a new choice, Research on file first, search only for gaps (the default when the company has a research brief). The company lines come from the brief's sections with their sources, and Claude searches only for the interviewers and their team, for added sections the brief does not cover, and for recent news when the brief is more than 7 days old.",
          "Fresh web search for everything works as Generate did before.",
          "From what's in the app now reads the brief section by section, with what Dig deeper added, instead of a flat list of its first lines.",
        ],
      },
      {
        area: "Rounds",
        items: [
          "In a round's Round structure drawer, every line and agenda part has a handle: drag it to another place, or drag a requirement onto another section to move it there. With the keyboard, Space picks a line up, the arrow keys move it, Enter drops it and Escape puts it back.",
          "A list in your own order says so and has Back to the suggested order. Reading a document again keeps your order for the lines that stay.",
          "Roles, Rounds has a new Boxes on a round card: the default boxes, a choice per kind of round with Copy to all kinds of the same group, and whether every round shows boxes or only rounds with something of their own.",
          "Rounds now show their boxes from the start, filled with what the kind of round typically needs. Choose Only rounds that have something of their own on Roles, Rounds to go back to how it was.",
        ],
      },
    ],
  },
  {
    version: "1.53.0",
    date: "2026-12-20",
    summary: "Speech-to-text models can now be downloaded right from Settings, Speech model, no Handy needed.",
    groups: [
      {
        area: "Speech",
        items: [
          "Settings, Speech model has a new Download a model card with five models: Parakeet Unified English (recommended), Parakeet TDT v3, Whisper small, Whisper large-v3 turbo and Qwen3-ASR, each with its size and license.",
          "A download runs in the background with a progress bar and a Cancel button, and you can leave the page. Each file comes from a pinned version on Hugging Face (or Handy's mirror) and must match its checksum before it is kept; a failed or cancelled download leaves nothing behind.",
          "A model Handy already has shows as Already on this computer and is not downloaded again. A model downloaded here can be deleted with one click.",
          "The setup check's \"no speech model\" warning now points at the new button.",
        ],
      },
    ],
  },
  {
    version: "1.52.0",
    date: "2026-12-20",
    summary: "A new Patterns page under Insights shows what each kind of interviewer and each kind of round asks, across every company.",
    groups: [
      {
        area: "Insights",
        items: [
          "Insights, Patterns groups the questions from your real interviews by the interviewer's part in the process (Recruiter, Hiring manager...) or by the kind of round, and shows each group's question types, categories and the questions asked most.",
          "Each group says how much it rests on: One interview, One company, Early signal, or Pattern once it has 4 interviews at two or more companies. A type or category is only called out as leading with enough askings behind it.",
          "Asked at more than one company lists the questions two or more companies asked, with who asked them and in which rounds.",
          "It is worked out on your computer from the questions already in your vault. Nothing is sent to the AI.",
        ],
      },
    ],
  },
  {
    version: "1.51.0",
    date: "2026-12-20",
    summary: "Rehearse a whole round out loud: its parts in order with a clock each, then a debrief on what it judges.",
    groups: [
      {
        area: "Practice",
        items: [
          "Run a full mock of this round, in a round's drawer under Questions to expect, rehearses the round in one sitting: its agenda in order, its questions to expect with follow-ups from the interviewer, then your questions for them.",
          "Each answer gets a clock from the round's agenda. A part with no questions, such as a case presentation, is one spoken turn on that part's minutes.",
          "The debrief judges the round's What they judge lines instead of the job's competencies, and shows how long you spoke in each part against its minutes.",
          "Mock interview lists the rounds still ahead that you can rehearse, and Your mock interviews names the round a mock was for.",
        ],
      },
    ],
  },
  {
    version: "1.50.0",
    date: "2026-12-20",
    summary: "The scorer agreement check now judges each question type on its own and says how sure it is.",
    groups: [
      {
        area: "Grading",
        items: [
          "Each question type is calibrated on its own: it needs 5 graded answers of that type and 80% agreement before its scores drop the Uncalibrated label. A pass on behavioral answers no longer vouches for technical ones.",
          "The agreement result shows a likely range (with 10 answers, 80% could really be anywhere from about 55% to 93%), the share of exact matches per dimension, and a table of which question types are calibrated.",
          "Grade the next answer picks from the question type with the fewest grades, and the page shows how many you have graded of each type.",
          "Regrading an answer keeps the rubric version it was first graded under, and grades made under a rubric that is no longer installed are left out of the check and counted, instead of stopping it.",
        ],
      },
    ],
  },
  {
    version: "1.49.0",
    date: "2026-12-20",
    summary: "One command sets the app up: npm run setup installs it and checks this computer, and npm run setup:update gets the newest version.",
    groups: [
      {
        area: "Setup",
        items: [
          "After cloning, npm run setup installs the exact tested packages, then checks Node, Git, ffmpeg, the encrypted database and speech engine, the data folder, speech models and port 3000. Each problem shows the command that fixes it, such as winget install Gyan.FFmpeg.",
          "Add -- --start to start the app when the checks pass. npm run setup:check runs only the checks.",
          "npm run setup:update -- --start pulls the newest version, installs, checks and starts. It waits for you to stop the app first, so the install can't fail on files the running app holds open.",
          "Update: git pull, then npm run setup (or npm ci, npm run dev as before). No database change.",
        ],
      },
    ],
  },
  {
    version: "1.48.0",
    date: "2026-12-20",
    summary: "Change your passphrase, or get a new recovery key, from Settings.",
    groups: [
      {
        area: "Settings",
        items: [
          "Settings, Passphrase changes the passphrase you unlock with. Enter the current one first, or your recovery key if you forgot it. The app stays unlocked and your data is not re-encrypted.",
          "The new passphrase is tried before the change is kept, so a failed change leaves the old one working.",
          "Make a new recovery key replaces the old one and shows the new key once. The old key stops opening this install.",
          "Backups downloaded before a change still open with the passphrase and recovery key they were made with. Download a fresh backup afterwards.",
        ],
      },
    ],
  },
  {
    version: "1.47.3",
    date: "2026-12-19",
    summary: "Long cards under a round's agenda stop at a set height with Show more.",
    groups: [
      {
        area: "Jobs",
        items: [
          "Under Prep by round, How it runs, Judged on, Deliverables and the other cards below the agenda stop at about 700 pixels when their content runs long, with a fade and a Show more button. Show less shortens the card again.",
          "Cards that fit show in full with no button, so a short round looks the same as before.",
        ],
      },
    ],
  },
  {
    version: "1.47.2",
    date: "2026-12-19",
    summary: "A round's agenda cards have icons and six shades of your theme color. Number the parts by importance, 1 being the main one, and the main parts are the darkest.",
    groups: [
      {
        area: "Jobs",
        items: [
          "Each agenda part under Prep by round has an icon picked from its name: a presentation, panel questions, an objection, a live scenario, your own questions and so on.",
          "The cards come in six shades of your theme color from Settings, Colors, darkest for what matters most, so the weight of the round shows at a glance. The part you click is outlined and the others fade.",
          "You decide what matters: in the Round structure panel, under How it runs, each agenda part has an Importance picker. 1 is the main part and the darkest, 2 the next, and so on; the number shows on the card. Parts left on By length are shaded by their minutes, lighter than the ones you numbered.",
          "Your numbers stay when the AI reads the documents again, as long as the part keeps its name.",
          "The agenda list in the Round structure panel shows the same icons.",
        ],
      },
    ],
  },
  {
    version: "1.47.1",
    date: "2026-12-19",
    summary: "A round's questions to expect are its drill: each has a mic, and the separate Drill these card no longer shows beside them.",
    groups: [
      {
        area: "Jobs",
        items: [
          "Questions to expect: every question has a mic and the box has one Start the drill. A question that is not in your question bank yet is added first, marked as expected, so there is no separate step before you can practice it.",
          "When a round has its own questions to expect, the Drill these card with questions from other rounds no longer shows under it. Rounds without their own questions keep it.",
          "A round with documents but no agenda offers Build the agenda from the documents under How it runs. It runs the AI's read again; you review the agenda before it is applied. Add an agenda stays for typing one yourself.",
        ],
      },
    ],
  },
  {
    version: "1.47.0",
    date: "2026-12-19",
    summary: "A round now follows its documents: what a brief asks for replaces the typical lines, and the round shows its agenda, deliverables and questions to expect.",
    groups: [
      {
        area: "Jobs",
        items: [
          "Adapt from documents now replaces instead of only adding. Where a brief asks for something else than the typical line, the new line takes its place; the review shows Replace, Take off, Add and what is kept, each with the words it rests on. A replaced line can be brought back.",
          "The AI's read also gives the round its agenda with minutes, what the round tests, its length and format, the questions to expect and what to ask them first. Run Adapt from documents again on a round you adapted before to get these.",
          "Under Prep by round, an adapted round shows an agenda bar (click a part to see only its lines), three boxes (Deliverables you tick as ready, Questions to expect with a mic each once they are in your question bank, and Ask them first with Copy as an email), and small cards for the other sections. A card opens the round's structure at that section.",
          "Round structure and Adapt from documents are now two small icons at the top right of every round. The top of the round keeps the same layout on all rounds; What this round tests and Questions to expect follow the documents when there are any.",
          "The Round structure panel has folding sections, pills to show only some of them, and From the document only. Every line can be edited, moved to an agenda part or removed, and each section takes new lines. You choose which three sections show as boxes, for one round or for every round of that kind.",
          "Finished rounds keep the Round structure icon, to look at: nothing in it can be changed.",
          "Edit this round: Format takes several choices, so a case study can be Take-home and Video or Onsite.",
        ],
      },
    ],
  },
  {
    version: "1.46.1",
    date: "2026-12-19",
    summary: "The round you are on now stands out, and finished rounds step back.",
    groups: [
      {
        area: "Jobs",
        items: [
          "The round marked now in the row of rounds on a job page takes its Prepare, Practice or Prove color even before it is booked, so it matches the card you are working in.",
          "Finished rounds are gray with muted text, both in that row and under Prep by round, so the rounds still ahead catch your eye first.",
        ],
      },
    ],
  },
  {
    version: "1.46.0",
    date: "2026-12-18",
    summary: "Each round now shows what its kind of round needs from you, and you can adapt a round from the documents attached to it.",
    groups: [
      {
        area: "Jobs",
        items: [
          "Under Prep by round, a round that is still ahead shows What this round needs: how that kind of round works, what they judge, what to bring, how to rehearse, and a prep list you can tick. A case study, a deal review and a recruiter screen no longer look the same.",
          "Adapt from documents: attach the brief or the invitation to a round, or write what you were told, then press the button. The AI reads only that round's documents and notes and suggests lines to add or take off, each with the words it rests on. You tick the ones to keep; a line with no source is marked Suggestion and starts unticked.",
          "Edit for this round changes one round by hand, and Back to the typical round undoes it. Lines that came from a document or that you changed are marked.",
        ],
      },
      {
        area: "Roles",
        items: [
          "A new Rounds tab lists all 41 kinds of round in six groups (conversation, screen, panel or group, live exercise, prepared work, closing). Edit what a kind needs once and every round of that kind, on every job, follows it.",
        ],
      },
    ],
  },
  {
    version: "1.45.0",
    date: "2026-12-18",
    summary: "A redesigned setup and usage guide that shows where you are and what to do next, and a new Setup and progress card on Home.",
    groups: [
      {
        area: "Guide",
        items: [
          "Your path runs across the top of the guide: every step with its own icon, grouped by Set up, Prepare, Practice and Prove, with the next one marked.",
          "Your progress shows how many steps are done, how many need attention and how far each part has come.",
          "Pick a step to see what to do, tips, what finishing it unlocks and what it needs first. Filter the list to To do, Attention, Done or All, and see the next three steps under it.",
          "Start and update, What it costs and What leaves this computer show their first lines and open for the rest.",
        ],
      },
      {
        area: "Home",
        items: [
          "The Setup card is now Setup and progress: the same progress chart plus the step to do next and the two after it. It goes away once every Set up and Prepare step is done.",
        ],
      },
    ],
  },
  {
    version: "1.44.1",
    date: "2026-12-18",
    summary: "The project page, the setup and usage guide and the security notes describe today's app, with fresh screenshots.",
    groups: [
      {
        area: "Docs",
        items: [
          "The README and the guide cover the job page's tabs, Prepare, Practice and Prove, open and closed jobs, What Claude sees weights and digests, the Lessons tab and the menu in the breadcrumb bar.",
          "Settings' list of what is sent to Claude now names Check rounds on a job's Lessons tab.",
          "New screenshots of the app, taken with made-up sample data.",
        ],
      },
    ],
  },
  {
    version: "1.44.0",
    date: "2026-12-18",
    summary: "A job's Lessons tab now shows how your lessons went in that job's own rounds, and what to focus on next.",
    groups: [
      {
        area: "Jobs",
        items: [
          "The Lessons tab opens with four cards: lessons followed in this job, the trend from the first checked round to the latest, the lesson missed most, and debrief points waiting to become lessons.",
          "Focus for the next round picks up to three lessons you missed in this job's calls, with what happened, why it matters for that kind of round, a Drill button and Add to prep.",
          "Lessons by round (folded at first) shows each lesson kept, partly kept or missed in each round, with the quote on hover. Check rounds checks every done round in one go and skips any round already checked, unless its transcript or your lessons changed.",
          "Do-better points from your debriefs wait in their own list: add one as a lesson, mark it the same as one you have, or keep it for this job only.",
          "A practice session started from a lesson shows that lesson at the top while you answer.",
        ],
      },
    ],
  },
  {
    version: "1.43.0",
    date: "2026-12-18",
    summary: "What Claude sees: weigh each section, digests for the long ones, and a bar showing where the room goes.",
    groups: [
      {
        area: "Jobs",
        items: [
          "Each section of What Claude sees has a weight: Off, Low, Normal or High. When the brief is over its limit, Low sections are trimmed first, then Normal; High is trimmed last. Debriefs start on High.",
          "Debriefs, the questions interviewers asked and company research can be sent as a short digest Claude writes when you save them, or in full. Full text is tidied as Markdown with nothing reworded. Digests can be edited, and show when they are out of date.",
          "Two new sections: Interviews: what they asked, and Who you meet next (the next round's people and what you know about them).",
          "Debriefs are listed newest first, What went well is now sent, and the limit grows by 1,000 characters for each section on beyond five, up to 16,000.",
          "A bar at the top shows how much of the limit each section takes.",
        ],
      },
    ],
  },
  {
    version: "1.42.0",
    date: "2026-12-18",
    summary: "Every number card shows a large, faint copy of its icon in the corner, and the cards are more compact.",
    groups: [
      {
        area: "Everywhere",
        items: [
          "Every number card in the app now has its icon drawn large and faint in its lower right corner, like the company tiles on a job's About tab: Job Pipeline, Job Fit, the interview page, company pages, thank-you notes, Profile, AI usage, speech runs, Story map, mock interview results and the dossier.",
          "The cards are more compact: a smaller label, the number, and a short note on the same row as the number. A longer note still sits under it.",
          "Speech runs, Story map and mock interview cards now have an icon too.",
        ],
      },
      {
        area: "Home",
        items: [
          "The banner's Momentum tiles, pipeline stages and the readiness tile carry the faint corner icon in white. Each pipeline stage now shows its stage icon, the same as the Stage dropdown.",
          "The Prepare, Practice and Prove cards show their icon in the corner. A card with nothing to show yet stays short instead of stretching to the height of the others.",
        ],
      },
      {
        area: "Questions to ask",
        items: ["The theme cards above the table are compact and show the faint question icon in the corner, in each theme's color."],
      },
    ],
  },
  {
    version: "1.41.3",
    date: "2026-12-18",
    summary: "Done rounds have a border, Full audit shows each type with the job calendar's icon, and the Job Fit tab's sections fold.",
    groups: [
      {
        area: "Jobs",
        items: [
          "Finished rounds in the round chips under a job's title now have a border a little darker than their gray fill, so they stand out from the page.",
          "Full audit's Type column shows the same icon and color as the job calendar's legend (interview, meeting, stage change, outcome, activity) instead of a dot.",
          "On a job's About this card, the Job Fit tab's sections (Job description, Your summary, What's in it for me) fold by their titles: the job description starts open, the others folded. Links to each section sit at the right of the Region, Company and Role row, and Region reads \"Region:\".",
        ],
      },
    ],
  },
  {
    version: "1.41.2",
    date: "2026-12-18",
    summary: "The This company tab's numbers are compact linked cards with icons, and your job notes read as tidy Markdown.",
    groups: [
      {
        area: "Jobs",
        items: [
          "On a job's About this card, the This company tab's four numbers (jobs, interviews, people, questions asked) are two-line cards with an icon and a faint large icon behind them; the detail sits at the right of the number, and each card opens what it counts.",
          "Your summary and What's in it for me on the Job Fit tab now sit in titled boxes like the job description, laid out as Markdown: label lines like \"Bonus: 10%\" become bold bullets, short title lines become headings and short lines become lists. What you typed is not changed.",
        ],
      },
    ],
  },
  {
    version: "1.41.1",
    date: "2026-12-18",
    summary: "Open jobs and Closed jobs tables sit flush under their card's title bar, and the add-a-round button sits at the end of the rounds.",
    groups: [
      {
        area: "Jobs",
        items: ["The Open jobs and Closed jobs tables on Job Pipeline no longer show a light strip between the card's title bar and the table header, matching the other tables in cards.", "Under Prep by round, the + button to add a round sits at the end of the row of rounds instead of on its own line, and the rounds share the rest of the width."],
      },
    ],
  },
  {
    version: "1.41.0",
    date: "2026-12-18",
    summary: "Jobs shows open and closed jobs apart, with closed jobs folded away.",
    groups: [
      {
        area: "Jobs",
        items: [
          "Job Pipeline shows two cards, Open jobs and Closed jobs. Open starts unfolded, Closed starts folded with its companies listed beside the title, and each remembers how you left it.",
          "One icon button at the right of the Job Pipeline and Job Fit tabs shows every job together in one list, or open and closed apart again. Hover it to see which way it is showing; your choice is remembered.",
          "With jobs apart, the number cards and the tab counts count open jobs only, and Job Fit lists closed jobs in a folded Closed section under the open ones.",
        ],
      },
    ],
  },
  {
    version: "1.40.0",
    date: "2026-12-18",
    summary: "CallbackIQ is now licensed under MIT with the Commons Clause.",
    groups: [
      {
        area: "License",
        items: [
          "You can still use, change and share CallbackIQ, including at work. Selling it, or a changed copy of it, is no longer allowed.",
          "Versions up to 1.39.0 stay under plain MIT.",
        ],
      },
    ],
  },
  {
    version: "1.39.0",
    date: "2026-12-18",
    summary: "The job page's Overview is laid out in three columns, and the calendar's legend filters its list.",
    groups: [
      {
        area: "Jobs",
        items: [
          "The pages linked to a job (Job Fit, questions, transcripts, research, mock interviews, best answers) are icon buttons at the right of the job's pills. Hover one to see what is there.",
          "Overview has three columns: Status and Linked to this job on the left, What Claude sees in the middle, the job calendar on the right. What Claude sees ends level with the other two columns; Show more opens all of it.",
          "Round chips under the title are gray with a green check once done, so green, blue and amber only ever mean Prepare, Practice and Prove.",
          "The job calendar's legend is a filter: pick Interview, Meeting, Stage change, Outcome or Activity to see the last three of that kind this month, and Full audit opens with the same filter.",
          "This company on the About card shows the details research found (summary, founded, employees, ownership, CEO) and the research brief in sections you open one at a time.",
        ],
      },
    ],
  },
  {
    version: "1.38.0",
    date: "2026-12-18",
    summary: "The job page is laid out in tabs, with Prepare, Practice and Prove on top and a page per round.",
    groups: [
      {
        area: "Jobs",
        items: [
          "Each job page opens with its rounds as a thin line of chips, each with its kind's icon. The chips always mark the round you are on now; click one to open it under Prep by round.",
          "Prepare, Practice and Prove sit right under the title as three cards, each carrying its own numbers (next interview, prep done, questions asked, practice score, rounds, debriefs), so there is no separate row of metric cards.",
          "The rest of the page is in tabs: Overview, Prep by round, Interviews, Artifacts (cheat sheets included), Lessons and About. The tab you are on stays in the address, so a refresh comes back to it.",
          "Prep by round shows one round at a time across the full width, framed in the color of where it is: green while you prepare, blue on the day, amber once it is done. An upcoming round adds its prep steps and the questions to drill; a finished one its debrief, what they asked and the thank-you notes.",
          "The About card's first tab is now Job Fit: it shows the job description laid out in Markdown as on Job Fit, with a link to open it there.",
        ],
      },
      {
        area: "Home",
        items: [
          "Home's Prepare, Practice and Prove now count a job the same way its job page does. When nothing is due, Prove shows your jobs' debriefs instead of the general scoring step.",
        ],
      },
    ],
  },
  {
    version: "1.37.0",
    date: "2026-12-18",
    summary: "Every page's menu now shows in the breadcrumb bar, and page titles sit closer to the top.",
    groups: [
      {
        area: "Navigation",
        items: [
          "The small label above each page title is gone. The bar under the header now starts with the menu the page is in, such as Interviews › Imports or Questions › My best answers, so it always matches the menu.",
          "Pages further down keep their own steps after it, such as Jobs › Fernbrook Logistics or Interviews › Imports › Imported.",
          "Where you are in a practice or mock interview (question 3 of 8) now shows at the end of that bar.",
          "Less space between the header and each page's title.",
        ],
      },
    ],
  },
  {
    version: "1.36.1",
    date: "2026-12-18",
    summary: "Questions to ask's Table look now comes in pages too.",
    groups: [
      {
        area: "Interviews",
        items: [
          "Questions to ask in the Table look shows 10 rows a page, with 25, 50 and 100 to pick under it, like the Lists look. Sorting by a column sorts every page.",
        ],
      },
    ],
  },
  {
    version: "1.36.0",
    date: "2026-12-18",
    summary: "Job Fit cards fold, every paged table starts at 10 rows, and competency names are capitalized.",
    groups: [
      {
        area: "Jobs",
        items: [
          "Every card on Job Fit folds: click its title to close or open it. The app remembers which ones you closed in this browser.",
          "Competency names on Job Fit, and the Competency filter, show with each word capitalized. What you typed or Claude found is kept as it was.",
        ],
      },
      {
        area: "Tables",
        items: [
          "Every table with pages starts at 10 rows a page, with 25, 50 and 100 to pick under it: the Question bank, Questions to ask, Questions for this job, Claude runs and Speech runs.",
        ],
      },
    ],
  },
  {
    version: "1.35.0",
    date: "2026-12-17",
    summary: "Job Fit is redesigned: titled cards, practice on the left, competencies you can edit as Markdown, and a questions list like the Question bank.",
    groups: [
      {
        area: "Jobs",
        items: [
          "Job Fit's view switch is three icons (Readiness, Side by side, Matrix); hover one to see what it shows.",
          "Every section of Job Fit is a titled card, and Practice for this job sits in the left column under your jobs.",
          "One Job description & competencies card replaces the three folds: Posting, Competencies and Replace tabs. The posting fills the card's width.",
          "Competencies read as Markdown, grouped by weight with the posting's words under each. Edit them as Markdown with a live preview; the heading sets the weight.",
          "Questions for this job work like the Question bank: search, filters, quick lists, group by competency, show answers, tick a few to practice, and pages. The Matrix shows the same page.",
        ],
      },
    ],
  },
  {
    version: "1.34.0",
    date: "2026-12-17",
    summary: "Prepare, Practice and Prove now color the menus, the interview tabs, Progress and the Guide.",
    groups: [
      {
        area: "Prepare. Practice. Prove.",
        items: [
          "Menu icons are tinted by the part of the loop the page serves: green for Prepare, blue for Practice, amber for Prove, with a key at the bottom of each menu.",
          "An interview's tabs carry their part of the loop: Before the call is Prepare, Live is Practice, After the call is Prove.",
          "Progress opens with By the loop: questions prepared, your average score out loud, and questions proven and rounds debriefed, each with its last six weeks.",
          "The Guide's working steps are grouped under Prepare, Practice and Prove.",
        ],
      },
      {
        area: "Fixes",
        items: ["Home's calendar shows the notice when interviews changed in your calendar again; the smaller calendar had dropped it."],
      },
    ],
  },
  {
    version: "1.33.0",
    date: "2026-12-17",
    summary: "Prepare. Practice. Prove. now runs through Home, every job and the question bank, and the Home banner is half the height.",
    groups: [
      {
        area: "Home",
        items: [
          "The loop works across all your jobs: Prepare lists each job's next prep step, soonest interview first; Practice has the questions for your next round with a mic on each and a drill; Prove holds debriefs, thank-you notes, late prep and your last scored answer. Up next, Due across all jobs and Last answer moved into it.",
          "The banner is about half as tall: one title line, icon buttons with hover names (start practicing, import, add an interview, pick from my calendar) and the month calendar only.",
          "Click a day on the calendar to see that week beside it, with Back to this week to return.",
          "Readiness, Pipeline and Momentum fold into one line with their icons. Show opens them and they stay open on every visit until Hide.",
        ],
      },
      {
        area: "Jobs and questions",
        items: [
          "Your jobs has a Prepare, Practice and Prove ring for each job and its one next step.",
          "Each job's page opens with its own loop and the round's stage: Before the round, Day of or After the round. Prove keeps every past round until its debrief is written.",
          "The question bank's Status column is now Loop: Prepared (a verified best answer), Practiced (said out loud or reviewed) and Proven (scored 80 or better).",
        ],
      },
    ],
  },
  {
    version: "1.32.0",
    date: "2026-12-17",
    summary: "Backups now carry your theme and colors, and the export covers categories, AI drafts, questions to ask, lessons and stories.",
    groups: [
      {
        area: "Backup and export",
        items: [
          "A backup now carries your theme, color preset and card title bars, and restoring one sets them in this browser. Everything else was already in every backup, because it copies the whole database, every stored file and every settings file.",
          "Restoring shows what the backup holds (AI keys and services, calendar links, kept and hidden calendar events) and how many database updates an older backup will get.",
          "The questions and answers export now adds each question's categories, theme, regions, other wordings, jobs and the questions asked together with it, plus Claude's draft answers.",
          "Three new sections can be ticked in the export: questions to ask with what interviewers said back, lessons learned and stories. CSV with any of them comes as a ZIP of CSV files.",
        ],
      },
    ],
  },
  {
    version: "1.31.1",
    date: "2026-12-17",
    summary: "The group headings on AI models' Model for each task card follow the theme.",
    groups: [
      {
        area: "Look",
        items: [
          "On Settings, AI models, the group headings in Model for each task (Imports and transcripts, Profile and facts and the rest) are now a light shade of the theme color instead of always light blue, in light and dark mode.",
        ],
      },
    ],
  },
  {
    version: "1.31.0",
    date: "2026-12-17",
    summary: "Job descriptions are organized as Markdown when you add them, shown formatted, and download as .md.",
    groups: [
      {
        area: "Jobs",
        items: [
          "Adding a job description now organizes it as Markdown on your computer, with no AI and no change to its wording. A .md file is kept as written; a Word file keeps its headings, bullets, numbered lists, bold, italics and links; a PDF gets headings from larger or bold lines and bullets from bullet marks; pasted or .txt text gets headings, bullets and bold lead-ins added.",
          "Job Fit and the job page show the posting formatted, and the evidence highlights in the side-by-side view still mark the right words.",
          "Download now always gives a .md file named after the company and job. A Word or PDF upload also keeps an Original link.",
          "A job description added before this version shows an Organize as Markdown button that organizes it in place. Its analysis stays as it was.",
        ],
      },
    ],
  },
  {
    version: "1.30.2",
    date: "2026-12-17",
    summary: "Home's Prepare, Practice and Prove columns keep a faint wash of their color in dark mode.",
    groups: [
      {
        area: "Look",
        items: [
          "In dark mode the Prepare, Practice and Prove columns keep a faint wash of their own color, blended with the theme, under the colored top edge, so the three stages read apart at a glance.",
        ],
      },
    ],
  },
  {
    version: "1.30.1",
    date: "2026-12-17",
    summary: "Tables inside cards meet the card's title bar, and Home's drill button and loop columns follow the theme.",
    groups: [
      {
        area: "Look",
        items: [
          "A table inside a card no longer has rounded top corners, so its header row joins the card's title bar with no background showing through (the Runs table on AI models and usage was the clearest case). Tables on their own keep their rounded box.",
          "Home's Start a drill button and the numbered question dots now take the theme's colors instead of a fixed blue.",
          "In dark mode the Prepare, Practice and Prove columns sit on the theme's own card color with a colored top edge, instead of fixed green, blue and brown fills. Soft colored fills elsewhere in dark mode blend with the theme too.",
        ],
      },
    ],
  },
  {
    version: "1.30.0",
    date: "2026-12-17",
    summary: "Shorter card bars, Subtle and Light bar styles, icons that match the theme, and four new colors.",
    groups: [
      {
        area: "Look",
        items: [
          "Card title bars are shorter, so cards take less space.",
          "Settings, Colors now offers four bar styles: Dark, Subtle (a few shades lighter, still white text), Light (a pale tint with dark text) and Plain titles.",
          "Icons, links, buttons and the header's accents now take a matching shade of the theme color, so Plum gets purple icons instead of teal. Navy, Charcoal and Graphite keep teal.",
          "Four new colors: Graphite (a medium-dark gray), Violet, Dark red and Dark orange. Every color is still checked for readable contrast in light and dark mode.",
        ],
      },
    ],
  },
  {
    version: "1.29.0",
    date: "2026-12-17",
    summary: "The header menus follow the order you work in, with one-line descriptions.",
    groups: [
      {
        area: "Navigation",
        items: [
          "Jobs opens with Jobs, then Companies and Calendar invites. Roles sits under Set up once, since you build it once per kind of job.",
          "Interviews lists Questions to ask before Cheat sheets, because the sheet pulls those questions in.",
          "My best answers moved from Practice to Questions, under What you answer, next to the questions it answers.",
          "Practice runs easiest first: Drill, Practice out loud, then Mock interview.",
          "Every menu description is shorter and fits on one line.",
        ],
      },
    ],
  },
  {
    version: "1.28.0",
    date: "2026-12-17",
    summary: "Pick a theme color in Settings, and every card's title row is now a dark bar in that color.",
    groups: [
      {
        area: "Look",
        items: [
          "Every titled card across the app has a dark title bar, like the AI models cards. Number tiles and cards inside other cards keep a plain title.",
          "New Settings page, Colors: ten dark theme colors (Navy stays the default, plus Charcoal, Slate, Indigo, Plum, Burgundy, Espresso, Olive, Forest and Deep teal). One color paints the header, the Home banner and the card bars, and the change shows at once.",
          "Each color is checked for readable contrast in light and dark mode. In dark mode the page takes on a dark shade of the chosen color, and bars sit a step lighter than the cards so they still read as bars.",
          "Prefer the old look? Card title bars can be switched to plain titles on the same page.",
        ],
      },
    ],
  },
  {
    version: "1.27.0",
    date: "2026-12-17",
    summary: "AI models and AI usage on one Settings page, with Models and Usage tabs and cards that fold.",
    groups: [
      {
        area: "Settings",
        items: [
          "AI usage moved into AI models as a Usage tab. The Models tab badge counts tasks with their own model; the Usage tab badge shows this month's estimated cost.",
          "On Models, the Claude connection and other AI services sit side by side, and Model for each task lists its six groups in two columns with lighter group headings.",
          "Every card folds from its title bar, and the app remembers which ones you closed. What is sent starts folded.",
          "Each other AI service starts folded to its name and the models it offers; open it to see the address, Refresh, Remove and the model picker.",
          "Old links to AI usage open the Usage tab with the same filters.",
        ],
      },
    ],
  },
  {
    version: "1.26.0",
    date: "2026-12-17",
    summary: "Company About card filled from research, a Dig deeper button, and when each AI button last ran.",
    groups: [
      {
        area: "Companies",
        items: [
          "The About card is titled with the company's name and lays its details out two to a row.",
          "Fill details on the About card looks up what they do, founded, size, ownership and CEO with a short web search, for briefs written before research gathered them. It fills only empty details; any that differ from yours are listed to tick.",
          "Dig deeper is now a button beside Write a fresh brief. The topics and phrase you pick go into Add to this brief or a fresh brief.",
          "The People card's description uses the card's full width.",
        ],
      },
      {
        area: "AI runs",
        items: [
          "Hover over a button that runs AI to see when it last ran, such as Write a fresh brief, Extract questions or Draft best answers. Runs from before this version show from the last 30 days, and research briefs from their date.",
        ],
      },
    ],
  },
  {
    version: "1.25.0",
    date: "2026-12-17",
    summary: "Speech model settings laid out across the page, and a log of every speech model run.",
    groups: [
      {
        area: "Settings",
        items: [
          "The Speech model page now uses the full width: picking a model on the left, the model for each use and the test on the right, with Compare models, Voice separation and Getting more models below.",
          "New Speech runs log: every time a speech model turns audio into text, for a practice answer, an imported recording, transcript times, a comparison or the test, it records what it was for, which model ran, how much audio it heard and how long it took.",
          "Speech runs totals each model's runs, audio heard, time working and speed, filters by month and use, and lists every run ten to a page. Only those facts are kept, never the audio or the words.",
        ],
      },
    ],
  },
  {
    version: "1.24.0",
    date: "2026-12-17",
    summary: "Questions to ask By stage: colored stages, renaming, and every job's interviews under their stage.",
    groups: [
      {
        area: "Questions to ask",
        items: [
          "Each job's interviews now sit under the stage they belong to, using the round kind from the job's hiring process or the interview's name. An interview called \"Avery Lin - Hiring manager interview\" lands under Hiring manager round, along with the questions imported for it.",
          "A stage first shows every one of its questions. The list on the left names its interviews, coming up and past, and picking one shows the questions that fit it, the ones written for it first, with its list beside them to build.",
          "Stage cards have their own color and icon, show how many interviews each stage has, and lift slightly when you hover.",
          "Rename a stage with the pencil beside its name. The new name applies to every question in that stage, and interviews of the same kind still land there.",
          "Import from cheat sheets groups the questions by cheat sheet and adds Tick all and Untick all, for the whole list or one sheet at a time.",
        ],
      },
    ],
  },
  {
    version: "1.23.0",
    date: "2026-12-17",
    summary: "Company research fills in the About card, digs into topics you pick, and the brief has a search box. 20 more company spaces, including Legal.",
    groups: [
      {
        area: "Companies",
        items: [
          "20 more spaces for a company's icon, such as Legal, Insurance, Real estate, Data and analytics, Developer tools, Aerospace and defense, and Nonprofit. Type in Find a space to narrow the icons.",
          "Research now also fills the About the company card: what they do, website, HQ, space, founded, size, ownership and funding, and CEO. It fills only details that are empty, and you can edit every one with Edit.",
          "When research finds a detail that differs from yours, About the company lists it. Tick the ones to use; yours are never replaced otherwise.",
        ],
      },
      {
        area: "Research brief",
        items: [
          "Search this brief: type a word and only the sections that mention it stay, open, with the words marked.",
          "Dig deeper: tick up to four topics (competitors, layoffs, sales and go-to-market, funding and more) and type a phrase to search for. Write a fresh brief to include them, or Add to this brief to research only them and add them as new sections, marked Added.",
          "Added research can be removed on its own, and its sources join the brief's list.",
        ],
      },
    ],
  },
  {
    version: "1.22.0",
    date: "2026-12-17",
    summary: "Calendar invites is redesigned: a list or a full calendar, a details panel, and a one-click Add for suggested invites.",
    groups: [
      {
        area: "Calendar invites",
        items: [
          "A List | Calendar switch at the top. List shows a small month calendar, the invites with tabs (All, Suggested, Coming up, Earlier) and the selected invite's details on the right. Click a day on the month to see only that day's invites.",
          "Calendar shows the full week or month: invites to add are dashed, interviews already on a job are solid, and clicking an invite opens its details on the right.",
          "Invites that match a job have an Add button with the job and its next fitting round filled in. Add books that round from the invite. A note confirms it, with Open job and an Undo that works for 15 minutes.",
          "The form now picks the round from the job's hiring steps (or Another round to name a new one) instead of typing a name.",
          "Not an interview hides an event from this page, the Home calendar circles and the Book it picker. Show other events lists it again with a Show again button.",
        ],
      },
    ],
  },
  {
    version: "1.21.0",
    date: "2026-12-17",
    summary: "Jobs and Job descriptions are one page: Job Pipeline and Job Fit.",
    groups: [
      {
        area: "Jobs",
        items: [
          "Jobs has two tabs. Job Pipeline is the jobs table with a new Job description · readiness column, a number strip on top and a next step on each row: Add JD, Analyze or Practice.",
          "Job Fit lists every job with its readiness. Pick one, or click its readiness on Job Pipeline, to see what its job description asks for.",
          "Switch Job Fit between Readiness (gaps first, a card per competency), Side by side (the posting with Claude's evidence marked, the competencies beside it) and Matrix (questions against competencies). It remembers your pick.",
          "Readiness counts, for each competency, having questions that test it, the share you have practiced and a verified best answer, weighted by how much the posting stresses it.",
          "Add or replace a job description right on the job in Job Fit. The separate Job descriptions page is gone from the menu, and its old links open Job Fit.",
        ],
      },
    ],
  },
  {
    version: "1.20.1",
    date: "2026-12-17",
    summary: "The Questions to ask look switch is icons only.",
    groups: [
      {
        area: "Questions to ask",
        items: [
          "The Table, By stage and Lists switch shows icons only. Hover one to see which look it opens.",
        ],
      },
    ],
  },
  {
    version: "1.20.0",
    date: "2026-12-17",
    summary: "Questions to ask has three looks you switch between: Table, By stage and Lists.",
    groups: [
      {
        area: "Questions to ask",
        items: [
          "A switch at the top picks how the page looks: Table, By stage or Lists. The page opens on the one you used last, and your search and filters carry over.",
          "Table works like the Question bank: cards across the top filter by theme, new Theme and Last asked columns, and Edit tags and notes and What they said open under the row.",
          "By stage shows one stage of the process at a time, grouped by who to ask, beside the list for your next interview of that stage. Add a question with one click, reorder or remove one, and see which themes the list leaves out.",
          "Lists has ready-made lists on the left (Never asked, Useful answers, On upcoming interviews and more), a compact table in pages, and a panel with everything about the question you click.",
          "Tick questions and use Add to an interview to put them on an upcoming interview's list. Star an interviewer's answer as Useful to find it again later.",
          "Add a question and Import from cheat sheets now open as panels at the top instead of long forms at the bottom.",
        ],
      },
    ],
  },
  {
    version: "1.19.0",
    date: "2026-12-17",
    summary: "The Question bank now has pages, ready-made lists on the left, a panel for each question and a Group switch, so a big bank stays easy to work through.",
    groups: [
      {
        area: "Question bank",
        items: [
          "The list now comes in pages of 25, 50 or 100. Sorting by a column sorts every page, not just the one you see, and the page you're on stays in the address, so Back and reload bring you to the same spot.",
          "A list down the left side shows Never practiced, Due for review, No answer yet, Asked 2+ times, Needs my detail, Ready and Added this week, plus every type, category and company, each with a count. Click one to filter, and click it again to turn it off.",
          "Click a question to open it in a panel on the right, with its answers, other wordings, categories and tags, and where it was asked. The arrows step through the questions on the page.",
          "Rows are shorter now. Search, Category, Company and Status sit on the bar, the other filters are under More filters, and each filter that is on shows as a chip you can remove.",
          "Turn on Group to put the list in groups by category, type, theme, company, job, round, asked by, region, status or prep. Each group shows how many questions it has, how many you've practiced, and a link to show only that group.",
          "Save this view keeps your filters, sort, grouping and rows per page under a name, so you can come back to the same list later. Select all now offers to select every question that matches, on every page.",
        ],
      },
    ],
  },
  {
    version: "1.18.0",
    date: "2026-12-17",
    summary: "Let Claude set the categories of your bank questions instead of ticking them one by one.",
    groups: [
      {
        area: "Question bank",
        items: [
          "AI categories, above the table, has Claude put questions in categories from your list: the ticked ones, every question with no category yet, or the whole list. It reads each question and the start of your own answer to it.",
          "It only adds categories, never takes any off, and by default skips questions that already have one. It runs in the background and saves as it goes.",
          "When nothing on your list fits a question, Claude names a new category in the notice; tick the option to let it add the new category to your list itself.",
        ],
      },
    ],
  },
  {
    version: "1.17.0",
    date: "2026-12-17",
    summary: "Link questions you answered in one reply, so the answer shows on each while every question stays its own.",
    groups: [
      {
        area: "Question bank",
        items: [
          "Tick questions an interviewer asked in one go and press Asked together. Each question keeps its own row and practice, and the answer you gave shows on all of them under Answers as a shared answer, with the questions it covered.",
          "Possibly asked together finds questions from a transcript with no answer of their own, next to one that has an answer. Link each one, say Not together, or link them all at once.",
          "Unlink takes a question back out. Nothing is copied or moved, so its own answers and scores stay where they were.",
        ],
      },
      {
        area: "Interviews",
        items: [
          "Every import now records the order the questions were asked in, and transcripts you imported before are numbered from the order they were saved. The questions asked in an interview are numbered in that order. Tick the ones asked together and link them right there; a question without its own answer points to the one that has it.",
        ],
      },
    ],
  },
  {
    version: "1.16.0",
    date: "2026-12-17",
    summary: "Keep what interviewers tell you about themselves on their card, found in your transcripts.",
    groups: [
      {
        area: "Imports",
        items: [
          "Each transcript has an About the people card. Find personal details with Claude reads the call for what the interviewers said about themselves: their background, their priorities at work, common ground with you, follow-ups you promised and personal things they chose to share. Each line shows their words and when they said it.",
          "Nothing is kept until you tick it and say who it's about; names from Who said what are matched to the company's people for you. Personal lines start unticked, and health, religion, politics and similar topics are never pulled out. Nothing you said is ever given to an interviewer.",
          "In Who said what, Keep about them on any part keeps a line on that person by hand.",
        ],
      },
      {
        area: "Companies",
        items: [
          "A person's card has What they've shared, grouped by kind, each line linked to the interview and the moment in the transcript it came from. Add a line by hand, or delete one.",
        ],
      },
      {
        area: "Interviews",
        items: [
          "Who you're meeting, the dossier and the cheat sheet's people section show what each person has shared in earlier calls, follow-ups first.",
          "Thank-you drafts can use a line about the person when you mark it In thank-you notes on their card. Follow-ups start marked; everything else stays out unless you turn it on.",
        ],
      },
    ],
  },
  {
    version: "1.15.1",
    date: "2026-12-17",
    summary: "Page descriptions use the full page width.",
    groups: [
      {
        area: "Look and feel",
        items: [
          "The description under each page title now stretches with the browser window instead of stopping at a fixed width, so a short description sits on one line and a long one wraps only when the window runs out of room.",
        ],
      },
    ],
  },
  {
    version: "1.15.0",
    date: "2026-12-16",
    summary: "Imports is one page with two tabs, and each import lists the steps left on it.",
    groups: [
      {
        area: "Imports",
        items: [
          "Import a transcript and Imported sources are now one page, Imports (Interviews, After the call), with an Import new tab and an Imported tab. Imported lists every import with its kind: transcript, notes or recording.",
          "An import's trail now always reads Imports, Imported, so you can see where the page lives. The job and interview it is filed under show as links under the title.",
          "Each import opens with Steps for this import: label who said what, get times, split into sections, extract and save the questions, and check your lessons, in that order. It marks what's done and what's next, says why each step matters and links to every page it feeds.",
          "The import page follows the same order: Who said what, How the call went, then the questions, each with an icon.",
        ],
      },
      {
        area: "Who said what",
        items: ["Collapse all and Expand all are one icon button beside Copy text and Export, instead of a row of their own."],
      },
    ],
  },
  {
    version: "1.14.1",
    date: "2026-12-16",
    summary: "The category picker's list is no longer cut off.",
    groups: [
      {
        area: "Categories",
        items: [
          "Picking a category opens a list that is no longer hidden behind the edge of its card, such as Add a category to this role on a role's page. It opens above the box when there is more room there, and stays with the box as you scroll.",
        ],
      },
    ],
  },
  {
    version: "1.14.0",
    date: "2026-12-16",
    summary: "See whether you followed your lessons learned in a real call, lesson by lesson.",
    groups: [
      {
        area: "Lessons learned",
        items: [
          "Each lesson can have a check: what counts as kept, what counts as missed, which answers it applies to, and whether it is judged in each answer or across the whole call. A lesson that is a belief stays a reminder and is never scored.",
          "Nothing is scored until you turn scoring on for a lesson. Draft checks writes a first version for lessons without one and saves it switched off for you to read.",
          "The Lessons learned page shows how each lesson has gone across your checked calls, and every checked call with its score and weakest lesson.",
        ],
      },
      {
        area: "Interviews",
        items: [
          "After the call has a new Lessons in this interview card: press Check this call against your lessons to see, per lesson, how many of your answers kept it, where it was missed with the time and your own words, and the best example.",
          "A new Lessons followed card sits with the other after-call numbers. It is the average of the lessons that came up, each counting the same, and is separate from practice scores.",
          "Answer lengths are measured from the transcript, so a lesson about keeping answers short is judged on real times. A quote is shown only when your transcript really says it.",
          "The job page's Lessons learned card lists the score of each of that job's checked calls.",
        ],
      },
    ],
  },
  {
    version: "1.13.0",
    date: "2026-12-16",
    summary: "Suggest categories: Claude ticks the categories that fit before a question reaches your bank.",
    groups: [
      {
        area: "Importing interviews",
        items: [
          "The review after extraction has a Suggest categories button. Claude ticks the categories from your list that fit each question, marked with a spark, added to anything you already picked. Handy for a review extracted before you had categories.",
          "Your edits, ticks, combines and merge choices stay as they were when the page comes back.",
        ],
      },
      {
        area: "Question bank",
        items: ["Add a question has Suggest categories too, for the question you are typing. Nothing is saved until you save the question."],
      },
    ],
  },
  {
    version: "1.12.0",
    date: "2026-12-16",
    summary: "Voice separation: tell the two voices in a recording apart by how they sound.",
    groups: [
      {
        area: "Recorded interviews",
        items: [
          "Tell voices apart, on a recorded interview, listens for the two voices by how they sound, on this computer (about ten minutes for an hour of audio), then labels the speakers again with voice and loudness together.",
          "It catches the quiet replies loudness missed, such as a short \"Exactly\" while the other person is talking, and it works on a meeting service's recording, where both sides are equally loud. With no Claude key, the louder voice is taken to be you.",
          "Lines where the voice says one person and the loudness the other are marked Check, so you can play them and pick.",
          "Settings, Speech, Voice separation downloads the two models once (about 46 MB, from sherpa-onnx's GitHub releases, checked against pinned checksums) and can delete them again.",
        ],
      },
    ],
  },
  {
    version: "1.11.0",
    date: "2026-12-16",
    summary: "Combine a follow-up with the question it followed when you review a transcript.",
    groups: [
      {
        area: "Importing interviews",
        items: [
          "On the review after extraction, each question has a box beside Keep: Combine with an earlier question. A follow-up lists the question it followed first.",
          "Combined questions are saved as one question with one answer: your answers join in order, with each follow-up's question in brackets before your reply, so grading sees the whole exchange.",
          "The follow-up's categories are added to the main question. Edit the main question's wording to cover both before you save.",
        ],
      },
    ],
  },
  {
    version: "1.10.0",
    date: "2026-12-16",
    summary: "A file on a job can be for several people, such as everyone on a case study panel.",
    groups: [
      {
        area: "Jobs",
        items: [
          "A job's case study, interview spec or other file now takes any number of people from the company, not just one: pick them in the People box (type to narrow the list) and remove one with its x.",
          "Each person shows as a chip on the file and in the round's artifacts. A file that was already tied to someone keeps that person.",
          "Merging a duplicate person on the company page carries their files over to the person you keep.",
        ],
      },
    ],
  },
  {
    version: "1.9.0",
    date: "2026-12-16",
    summary: "Use the speaker names a cleaned-up transcript already has, with no Claude key.",
    groups: [
      {
        area: "Recorded interviews",
        items: [
          "A transcript that already names each turn (\"Name: words\" lines, or a time and a name above each turn, as meeting tools export them) gets a Use the names in the transcript button. It needs no Claude key and sends nothing anywhere; Undo speaker labels puts the text back as imported.",
          "With no Claude key, the transcript's page says how the speakers were decided (the louder voice is taken to be you) and points you to the To check filter, or to importing a cleaned-up transcript instead.",
          "US spelling throughout: labeled and labeling.",
        ],
      },
    ],
  },
  {
    version: "1.8.1",
    date: "2026-12-16",
    summary: "The project page has fresh screenshots of today's app.",
    groups: [
      {
        area: "Project page",
        items: [
          "New screenshots, all from fictional sample data: Home, a job, the Question bank with categories, an interview page, practice feedback, Roles, and Who said what on a recorded interview.",
          "The feature list now covers speaker labels from the recording, the lines-to-check queue, word fixes, the Live view you build yourself and the After the call comparison.",
        ],
      },
    ],
  },
  {
    version: "1.8.0",
    date: "2026-12-16",
    summary: "Word fixes: the speech model learns the names it keeps getting wrong.",
    groups: [
      {
        area: "Recorded interviews",
        items: [
          "When you fix a few misheard words in a transcript (click the words, or Find and replace) and save, the change goes on your word-fix list: Varnu becomes Varnoo in every recording you import after that.",
          "A fix is kept for that company and used from its next recording. A fix for every company waits until you make it in a second transcript, or you approve it, so one odd edit can't change every import. A one-word fix only changes the word where it starts with a capital, so the name is fixed and the ordinary word is left alone.",
          "Settings, Word fixes lists them: approve, turn off, delete, or add one yourself, for one company or every transcript.",
          "Whisper models are told the company, the interviewers' names and your fixed words before they transcribe, so they spell them your way to begin with.",
          "Fix words from your list, on a labeled transcript, puts the list into one you imported earlier. Undo speaker labels puts the words back.",
        ],
      },
    ],
  },
  {
    version: "1.7.0",
    date: "2026-12-16",
    summary: "Check the lines the recording couldn't settle, one by one, by ear.",
    groups: [
      {
        area: "Recorded interviews",
        items: [
          "To check on a transcript's speaker pills shows only the lines marked Check, so you can go through them in a few minutes instead of rereading the call.",
          "Each marked line has Play (a few seconds of the recording from just before it, decoded on this computer), Keep (it was right), a button for each other speaker, and Split, for a line where both people talk: click the word where the other person starts.",
          "Your choices take the marks off when you save, and labeling again starts fresh.",
        ],
      },
    ],
  },
  {
    version: "1.6.0",
    date: "2026-12-16",
    summary: "Speaker labels from the recording itself: your voice is told from the other side by how loud each word is.",
    groups: [
      {
        area: "Recorded interviews",
        items: [
          "Importing a recording now measures how loud each word is, on this computer. When you record a call on your own computer your microphone is much louder than the other side, so speaker labels follow the audio word by word, even mid-sentence, instead of guessing from the text.",
          "Labeling works without a Claude key when the recording can tell the two sides apart. With a key, the recording says who spoke and Claude names them, and on a panel Claude says which interviewer.",
          "Lines the recording can't settle, or where it and Claude disagree, are marked Check on the transcript instead of being guessed. Naming the part yourself takes the mark off.",
          "Recordings imported before this have Tell speakers apart from the recording on their page. Recordings made by the meeting service have both sides at the same level, so they keep using Claude.",
        ],
      },
    ],
  },
  {
    version: "1.5.0",
    date: "2026-12-16",
    summary: "A Roles page: the kinds of job you go for, the question categories each is tested on, how much of that you have answered, and one cheat sheet structure every job of the role follows.",
    groups: [
      {
        area: "Roles",
        items: [
          "Jobs › Roles lists your roles with their core categories, jobs, questions, gaps and how many questions have a verified answer. Add a role from a listed one or your own name, with a level and industry; it starts with the categories that role and level usually test.",
          "Each role's page has its categories as Core or Sometimes, in your order, with how many questions each has, how often they were asked in your interviews, coverage and a Practice button. A Gaps card names the core categories with no questions or under half answered.",
          "The cheat sheet structure now lives on the role. Jobs that use the role follow it, and change when you edit it; a job can keep its own version and go back to the role's at any time. Your saved profiles became roles, and jobs that used one are linked to it.",
          "When you review questions from a job's transcript, the job's role categories are listed first in each picker.",
        ],
      },
      {
        area: "Categories",
        items: ["Roles and Categories sit side by side as two tabs, and each category shows which of your roles test it, core ones highlighted.", "Random question in the Question bank now keeps a Category filter."],
      },
    ],
  },
  {
    version: "1.4.0",
    date: "2026-12-16",
    summary: "Build your own Live view for each interview: keep the suggested panels you want, add any block the app has, write your own, and move them around.",
    groups: [
      {
        area: "Interview page",
        items: [
          "The Live tab has a Build your Live view card. Start from the suggested view, take off panels you do not use, and add any block the app holds for this interview: every cheat sheet section with lines, who you are meeting, what to land in each part of the run of show, your notes on the interview and competencies with no verified answer.",
          "Pick which lines of a block show, so three proof points can become the two you want in front of you.",
          "Add panels of your own with a title and your own text, such as the numbers you must say.",
          "Move panels up and down and across the left, middle and right columns. The timer and run of show bar stay on top. The view is saved per interview and also drives Open live view; Go back to the suggested view undoes it.",
        ],
      },
    ],
  },
  {
    version: "1.3.0",
    date: "2026-12-16",
    summary: "Your own question categories: what part of the job each question tests, such as Hiring, Coaching or Demo capability.",
    groups: [
      {
        area: "Questions",
        items: [
          "Questions can be in one or more categories from your own list: Hiring, Coaching, Mentoring, Enablement, Strategy, Demo capability, Collaboration and a few more to start. Type stays as it was: how a question is asked and scored.",
          "Questions, Categories is the list: add, rename, recolor, describe, merge two near-duplicates (the old name still finds it), archive or delete.",
          "When Claude pulls questions out of a transcript it ticks the categories it thinks fit, marked with a spark. If nothing fits it suggests a new one, which joins your list only if you click Add.",
          "The Question bank has a Categories column and filter, a category picker on each question and on Add a question, and Tag selected can add, remove or replace categories on many questions at once.",
        ],
      },
    ],
  },
  {
    version: "1.2.0",
    date: "2026-12-16",
    summary: "The interview page after the call: what was really asked beside what you expected, your own questions and their answers from the transcript, and how the call went against its plan.",
    groups: [
      {
        area: "Interview page",
        items: [
          "Once an interview is over, a second row of cards shows the questions they asked (and how many of your likely ones came up), the questions you asked (prepared and on the spot), how far the call went over its booked length, and whether the Live view was used.",
          "The likely questions card has two new pills. Asked during lists the questions asked in this call. Compare sets them beside the likely ones: same, similar, did not come up, or not on your list. Attach one the wording missed to its likely question, or mark a wrong match as not the same.",
          "What they said to your questions fills in when you extract the transcript's questions: the questions you asked with a short summary of what they said, the prepared ones you did not ask, and up to five you could have asked, which you can save to your Questions to ask library. Your prepared list is still there as its own tab.",
          "For a transcript you already extracted, Read my questions from the transcript on that card has Claude read just your questions, their answers and the ones you could have asked.",
          "The Live tab says Used or Not used: it is marked used when you start its timer or type notes there.",
        ],
      },
      {
        area: "Debrief",
        items: [
          "Fill in from the transcript now always writes What to do better next time; before, it could come back empty when the call went well. It also sees the questions you prepared and the call's booked length, so it can point out ones you did not ask and time running out.",
          "If Claude does return nothing for that box, the form says so instead of showing an empty box.",
        ],
      },
    ],
  },
  {
    version: "1.1.0",
    date: "2026-12-16",
    summary: "A speech model for each use, and a side-by-side test of speech models on your own recording.",
    groups: [
      {
        area: "Speech",
        items: [
          "Settings, Speech has Model for each use: give spoken practice answers, recorded interviews and transcript times their own model, or leave them on the main pick.",
          "Compare models runs the first 1, 2 or 5 minutes of one of your recordings through up to four models, one after another, and shows their transcripts side by side with load and transcribe time, speed, fillers kept and timing detail.",
          "Paste what was said in that clip to get each model's word error rate, with the most accurate and the fastest marked. The clip stays on this computer and is deleted when the run ends.",
        ],
      },
    ],
  },
  {
    version: "1.0.0",
    date: "2026-12-16",
    summary: "Claude Fable 5.2, your own AI services and local models, and a model for each task.",
    groups: [
      {
        area: "AI models",
        items: [
          "Claude Fable 5.2 is in the model list: the most capable Claude model, and the most expensive.",
          "Add other AI services under Settings, AI models: OpenAI, OpenRouter, Groq, Google Gemini, xAI, any OpenAI-compatible server, or a model on this computer in Ollama or LM Studio. Keys are stored encrypted in the vault and only sent to the address you give.",
          "Pick the model for each task, or a default for all of them: for example Fable 5.2 for cheat sheets and a local model for speaker labels. Company research and cheat sheet research search the web, so they stay on Claude.",
          "AI usage (was Claude usage) logs every run with the model that answered. Models on this computer cost $0.",
          "Claude Haiku 5.5 is no longer sent the refusal fallback it does not support.",
        ],
      },
    ],
  },
  {
    version: "0.99.0",
    date: "2026-12-16",
    summary: "Over time is measured from the call's real length, taken from the calendar invite or set when you book it.",
    groups: [
      {
        area: "Interviews",
        items: [
          "Each interview has a call length. Booking from a calendar invite takes it from the invite, and it follows the invite if the meeting is made longer or shorter.",
          "Where you type the date and time (Book it, Add round, Add an interview, Edit), a new Length box takes the minutes. Booking a planned round starts it at the round's planned minutes.",
          "The Interviews table shows the length beside the time, invites in Book it show theirs, and the run of show says when your plan runs longer than the call.",
        ],
      },
      {
        area: "Transcripts",
        items: [
          "Over time in Who said what and in Run of show: planned and actual now starts at the end of the call's length, so a 45-minute call that ran to 60 shows 15 minutes over, even if your plan was shorter or longer.",
          "With no length set, the round's planned minutes stand in, then the run of show's total, and the page says which one it used.",
        ],
      },
      {
        area: "Versions",
        items: ["After this version, the next feature release is v1.0.0 rather than v0.100.0."],
      },
    ],
  },
  {
    version: "0.98.0",
    date: "2026-12-16",
    summary: "Every Claude run shows in the header until you open its result.",
    groups: [
      {
        area: "Claude runs",
        items: [
          "While Claude works, a pill in the header names what it is doing on every page, and the card at the bottom right stays on the page you started from.",
          "When a run ends the pill turns green (or red if it failed). Click it to open the result, and it goes away. With several runs it counts them and opens a list, with Clear all.",
          "Done and failed notices at the bottom right now show only on the page the run belongs to; everywhere else the header pill carries them.",
        ],
      },
      {
        area: "Practice",
        items: [
          "Scoring an answer now runs in the background: the page says Claude is scoring and opens the feedback when it is ready, or you can leave and come back through the header pill.",
          "Your typed or edited answer is kept before scoring starts, so a failed run never loses it.",
          "A mock interview's follow-up question shows in the header pill while Claude reads your answer.",
        ],
      },
    ],
  },
  {
    version: "0.97.1",
    date: "2026-12-16",
    summary: "Fold parts of a transcript shut, and see the time a call ran over in amber.",
    groups: [
      {
        area: "Transcripts",
        items: [
          "Each time or section heading in Who said what folds its parts shut and open again, and shows how many parts it holds. Collapse all and Expand all sit above the transcript.",
          "Jumping to a Find match inside a folded heading opens it.",
          "Anything said after the planned end of the call (your run of show's total, such as 45 minutes) shows in amber: the time chips, the headings and each part's time.",
        ],
      },
      {
        area: "Interviews",
        items: [
          "Run of show: planned and actual says how many minutes the call ran over, and marks the sections past the planned end in amber.",
        ],
      },
    ],
  },
  {
    version: "0.97.0",
    date: "2026-12-16",
    summary: "See how the call actually went against the run of show you planned.",
    groups: [
      {
        area: "Interviews",
        items: [
          "After the call has a new Run of show: planned and actual card. Claude splits the transcript into the sections the call really had and sets them beside your plan, with how long each took and how many minutes each planned part ran over or under.",
          "Sections that weren't in your plan are marked, a part the call came back to shows as Back to, and planned parts that never came up are listed at the end.",
        ],
      },
      {
        area: "Transcripts",
        items: [
          "A transcript's page has How the call went, with Split into sections with Claude. Each section becomes a Part of the call filter in Who said what, and the time headings name the section.",
          "Click a section on the interview page to open Who said what showing only that section.",
        ],
      },
    ],
  },
  {
    version: "0.96.0",
    date: "2026-12-16",
    summary: "Who said what shows when each part was said, and filters by time.",
    groups: [
      {
        area: "Transcripts",
        items: [
          "Who said what now shows a time beside each name and splits the transcript under time headings: 5-minute steps, or 10-minute steps once an interview runs past an hour.",
          "Time chips above Find narrow the transcript to one or more stretches of the interview, and work together with the name pills and Find.",
          "Recordings you import from now on keep when every word was said. For recordings imported earlier, Get times from the recording reads the stored audio again on this computer (nothing is sent anywhere). Pasted or typed transcripts get estimated times, marked about.",
          "Export has a new version with a time at each turn.",
        ],
      },
    ],
  },
  {
    version: "0.95.1",
    date: "2026-12-16",
    summary: "Find in Who said what now shows what it found.",
    groups: [
      {
        area: "Transcripts",
        items: [
          "Typing in Find now shows only the parts that contain it, so matches far down a long transcript are right in front of you. Untick Only parts with matches to see the whole transcript with matches highlighted.",
          "Up and down arrows (or Enter and Shift+Enter in Find) jump from one matching part to the next, scroll to it and outline it, with a count such as 2 of 5.",
        ],
      },
    ],
  },
  {
    version: "0.95.0",
    date: "2026-12-16",
    summary: "Claude labels speakers knowing it's reading a job interview, keeps one person's long answer together, and transcripts can be copied or exported.",
    groups: [
      {
        area: "Transcripts",
        items: [
          "Label speakers with Claude now tells Claude how an interview runs (greetings, questions, long answers, follow-ups, your questions at the end) and which interview it is: the round, job, company and each interviewer's role and title.",
          "It also marks where the transcript pauses, and explains that one person often keeps talking across several pauses and short sentences, and that a quick \"Mm-hmm\" from the listener belongs to the listener. That should cut the answers split between speakers.",
          "Claude now thinks a little harder when labeling (medium effort instead of low), so a run costs somewhat more.",
          "Extract questions knows when a transcript has speaker labels, and that You is you. Before, a recording still said it had no labels.",
          "Who said what has Copy text and Export .txt: pick with speaker names (as shown, your edits included), text only, or as imported. A transcript with no labels can be copied or exported as imported.",
        ],
      },
    ],
  },
  {
    version: "0.94.0",
    date: "2026-12-16",
    summary: "Delete a transcript part in one click, and pick any name, You included, when changing who is speaking.",
    groups: [
      {
        area: "Transcripts",
        items: [
          "Each part in Who said what has a red delete button next to the speaker's name. Undo last edit brings a part back until you save.",
          "Changing who is speaking now lists every name as a button to pick: You, the transcript's speakers, the panel and the company's people. Before, the list only showed names matching what was already in the box, so You never appeared.",
        ],
      },
    ],
  },
  {
    version: "0.93.0",
    date: "2026-12-16",
    summary: "Cheat sheets written for the role, industry and level of the job, with a step-by-step structure builder.",
    groups: [
      {
        area: "Cheat sheets",
        items: [
          "A job's cheat sheets no longer assume a sales leadership role. On the job page, under Cheat sheets, open Set the structure by role: six numbered steps, closed until you open one, each showing its answer on one line.",
          "Role: pick a listed role (Sales Engineer, Solutions Architect, Network Engineer, Security Engineer, Forward Deployed Engineer, Professional Services Consultant, Customer Success Manager, Account Executive, Software Engineer, Product Manager, Teacher), one of your saved profiles, or enter your own.",
          "Industry (optional): Cybersecurity, Physical security, Software, Networking and telecom, Financial services, Healthcare, Education, Public sector, Manufacturing, or your own. It adds the industry's terms, rules and who the customer is.",
          "Level: Individual contributor, Player coach, Manager of people or Executive, each with example titles, plus a hands-on share you can set for any level. The share sets how many story cards are about your own work and how many about leading.",
          "Specification (optional): describe a role in your own words (what the work is, what interviews test, what good looks like, what to leave out). Claude builds the structure from it.",
          "Sections: tick each part on or off and edit its line: what stories are called, proof numbers, knockout risks, the band for hiring-manager rounds, the band for technical rounds, Your point of view for executive rounds, Topics and depth, Fundamentals to refresh, Compliance, Industry terms, Their tech stack, what meet the team means, and one section of your own.",
          "Two update buttons when you change the role or industry, and in the Specification and Sections steps: Update, keep my edits and ticks, and Update, overwrite everything. Undo the last update puts the old structure back.",
          "Review and save: use it for this job only, or save it as a role profile that is listed under Role on later jobs. Sheets follow a structure only after you save it; sheets already built stay as they are until you build them again.",
          "Two new sections under Add sections on any sheet: Topics and depth, and Fundamentals to refresh.",
          "Update: git pull, npm ci, npm run dev. The database adds one table and one column on its own (migration 0042).",
        ],
      },
    ],
  },
  {
    version: "0.92.0",
    date: "2026-12-16",
    summary: "Fix a transcript's words in Who said what, find and replace across it, and filter it by speaker.",
    groups: [
      {
        area: "Transcripts",
        items: [
          "Click any part's words in Who said what to fix what the transcription got wrong, or delete a part. Ctrl+Enter keeps the change, Esc cancels.",
          "Find and replace: type a word to highlight it everywhere and see how many parts have it, then Replace all. Match case, Whole words and Only parts with matches narrow it down.",
          "The name pills at the top are now filters: click one or more names to show only those people's parts (a replace then only touches the parts shown). Everyone shows all parts again.",
          "Undo last edit steps back through changes you haven't saved yet. Label again with Claude now labels your fixed text, and Undo speaker labels puts back the text as imported.",
          "Label again with Claude and Undo speaker labels sit on the same row as Save speakers.",
        ],
      },
    ],
  },
  {
    version: "0.90.0",
    date: "2026-12-16",
    summary: "Link questions that ask the same thing, and add a question with several wordings at once.",
    groups: [
      {
        area: "Question bank",
        items: [
          "Tick two or more questions and press Same question to link them as one question asked in other words. You pick the main wording; the rest are listed under it as Also asked as. Where each was asked, your answers and your practice history move onto that one question.",
          "Each question has an Other wordings fold-out: add more ways it is asked, make one the main wording, unlink one into a question of its own again, or delete it.",
          "Add a question has a new box for other ways it is asked, one per line, saved with the question in one go.",
          "Search finds a question by any of its wordings. When you import a transcript or add a question, wording that looks like an Also asked as line is matched to its main question.",
        ],
      },
    ],
  },
  {
    version: "0.89.0",
    date: "2026-12-16",
    summary: "Settings > Speech has a Test button that checks your speech setup step by step and shows the real error when something fails.",
    groups: [
      {
        area: "Settings",
        items: [
          "New Test speech setup section on Settings > Speech. The Test button checks that ffmpeg runs, finds the model in use, loads it fully and transcribes one second of silence.",
          "Each step shows Passed, Failed or Skipped, how long it took, and what it found. A failed step shows the error exactly as ffmpeg or the speech engine gave it, so you can see what to fix.",
          "The test uses generated silence, never your recordings, and deletes its temporary files when it's done.",
        ],
      },
    ],
  },
  {
    version: "0.88.0",
    date: "2026-12-16",
    summary: "A job's transcripts, notes and recordings now show in two clear places on its page: the Artifacts card and each interview's row.",
    groups: [
      {
        area: "Jobs",
        items: [
          "New Transcripts and notes section in the Artifacts card, between Documents and Cheat sheets. Each import shows its interview, date, type and where it stands, such as Not extracted or In the bank with its question count.",
          "Each import has Extract (when it hasn't been extracted), Open, and a ⋯ menu with Unlink, Move and Delete. Imports not tied to an interview show here too.",
          "Each row in the Interviews card shows that interview's import with the same status and buttons. An interview that has happened with nothing imported shows an Import spot that opens Import on that interview.",
          "Deleting from the job page uses the same two choices as the import's own page, with the same counts of what would go.",
          "Linked to this job no longer lists every import at the bottom. Its Transcripts and notes line keeps the count and jumps to the new section.",
        ],
      },
    ],
  },
  {
    version: "0.87.0",
    date: "2026-12-16",
    summary: "You can now move, unlink or delete an import from its own page.",
    groups: [
      {
        area: "Sources",
        items: [
          "New Manage this import section at the bottom of an import's page. It says which job and interview the import is linked to.",
          "Move ties it to another job and, if you like, one of its interviews. The questions from it move too. The old interview's debrief and notes stay where they were.",
          "Unlink from the job takes it off its job and interview. It stays in Sources, and its questions stay in your bank.",
          "Delete this import lists what came from it, then offers two choices. Delete the import only removes it and its encrypted file (the recording, for audio), and everything from it stays in your bank. Delete it and what came only from it also removes the questions that came only from it, your answers as read from the transcript, library answers and lessons seeded from it, and its unverified facts.",
          "Deleting never touches an interview's debrief or thank-you notes, your practice answers, verified facts, or a question you practiced, answered or got from somewhere else too.",
        ],
      },
    ],
  },
  {
    version: "0.86.0",
    date: "2026-12-16",
    summary: "Imported transcripts are easier to read: short paragraphs, speaker names from Claude or from you, and names picked from the interview's panel.",
    groups: [
      {
        area: "Import",
        items: [
          "A recording's transcript now comes in short paragraphs. A new one starts at a pause after a sentence ends, and no paragraph runs much past 100 words.",
          "New tick box under Recording: Label speakers with Claude after transcribing. It runs in the background once the transcript is saved, and sends only the transcript and the panel's names.",
        ],
      },
      {
        area: "Sources",
        items: [
          "New Who said what section on a transcript's page. Label speakers with Claude, or Name speakers yourself, which splits the transcript into short parts under Speaker 1.",
          "Click any name to change it. Pick from you, the interview's panel and the company's people, or type a name. All parts by that speaker renames them everywhere; This part only moves just that part. Giving two speakers the same name makes them one person.",
          "The words never change. Claude only says where each turn starts and who is speaking, and the text as imported is kept, so Undo speaker labels puts it back. Label again with Claude starts over from the imported text.",
        ],
      },
    ],
  },
  {
    version: "0.85.0",
    date: "2026-12-16",
    summary: "Prepare. Practice. Prove. on Home now follows the job you pick, shows where you are in the round, and gives each column one next step.",
    groups: [
      {
        area: "Home",
        items: [
          "The loop follows the job picked in Up next in practice. A pill shows the stage: Before the round, Day of, or After the round (an interview is over and its debrief isn't written yet). The stage decides which column is marked Focus now.",
          "Prepare counts the cheat sheet, interviewer profiles, questions to ask and CV for the next booked round, and its next step is the biggest gap. Before a round is booked it asks for the date, then your LinkedIn export and profile facts.",
          "Practice offers a drill of the Up next questions not yet practiced, then the curveball warm-up. Prove asks for the last round's debrief, then your first scored answer, then grades until the agreement check unlocks.",
          "Each column shows a ring of what's done, one next step with its button, a Then line, and finished items folded into one ticked line. With no open jobs, the loop shows the general steps.",
          "In Due across all jobs, thank-you notes whose debrief is done now open the thank-you notes page directly.",
        ],
      },
    ],
  },
  {
    version: "0.84.0",
    date: "2026-12-16",
    summary: "Home gets a Due across all jobs card, and Last answer now shows every part of the rubric that scored you, your trend and the one fix for next time.",
    groups: [
      {
        area: "Home",
        items: [
          "New Due across all jobs card beside Up next in practice. It lists debriefs first (newest interview first), then thank-you notes, then late prep, whichever job you focus on. The top item gets its buttons: Write the debrief and Import the recording, Write the notes, or Open the prep. Up to 3 more follow, one line each.",
          "To catch up on is gone from This week at the top of Home, so nothing shows twice. This week now lists interviews only.",
          "Last answer shows the rubric that scored your answer (for example Behavioral rubric · Classic (STAR)), a bar for each of its parts out of 5 with the weakest first, how the score compares with your last 5 answers, and the one fix to make next time. Answer it again starts a practice on the same question.",
          "Before your first scored answer, Last answer lists the parts of the rubric your answers will be scored on.",
        ],
      },
      {
        area: "Import",
        items: ["Import the recording on Home opens Import on that interview with Recording picked."],
      },
      {
        area: "Every page",
        items: ["The \"and N more\" link in the How did it go? banner now goes to Due across all jobs on Home."],
      },
    ],
  },
  {
    version: "0.83.0",
    date: "2026-12-15",
    summary: "\"How did it go?\" shows up once an interview is over, with a button to its debrief.",
    groups: [
      {
        area: "Every page",
        items: [
          "Once an interview's end time has passed, a banner under the header asks \"How did it go?\" with an Open the debrief button. It never moves you off the page you're on. The end time is the calendar invite's end, or the start plus the round's planned length, or the start plus 60 minutes. An interview with no time counts as over at the end of its day.",
          "The banner goes away once the debrief is saved. Not now stops it asking about that interview, which stays in This week on Home. It only asks about interviews that ended in the last 3 days, and with several it shows the latest one and \"and 2 more\".",
        ],
      },
      {
        area: "Home",
        items: ["An interview that is already over no longer shows as the next interview at the top of Home, in Upcoming interviews or as the next round in Up next in practice."],
      },
    ],
  },
  {
    version: "0.82.0",
    date: "2026-12-15",
    summary: "Up next on Home now practices for one job's next round, with a mic on each question and a 3-question drill.",
    groups: [
      {
        area: "Home",
        items: [
          "Up next in practice now focuses on one job at a time. It opens on the job with the soonest interview, and the job buttons above it switch to another open job.",
          "A Next round line shows that job's next round: booked (when and who, with Open the round), known but not booked yet (format and who, with Add the date), or not set (Add an interview). With no round set, the questions are your weakest scored answers for the job.",
          "Each question says why it's likely to come up, such as who on the panel asked it before, an earlier round of this job, or a match with the job description. It also shows how many verified facts its best saved answer cites.",
          "The mic button on each question starts practicing that one question right away. Start a 3-question drill replaces the old footer bar and practices the three questions shown, one after another.",
          "Questions only come from the job, its company, or no company at all, so a drill never mixes in another company's questions. The New, Review and Practiced labels are gone from these rows.",
        ],
      },
    ],
  },
  {
    version: "0.81.0",
    date: "2026-12-15",
    summary: "A shorter Home banner on wide screens: upcoming interviews sit beside the calendar.",
    groups: [
      {
        area: "Home",
        items: [
          "On wide screens (1536 pixels and up), Upcoming interviews, Add an interview and Pick from my calendar now sit to the right of the month instead of under it, so the blue banner is shorter and Readiness starts higher up. Narrower screens look the same as before.",
        ],
      },
    ],
  },
  {
    version: "0.80.0",
    date: "2026-12-15",
    summary: "Pick the import's title with one click: the suggestion, the file name, or your own.",
    groups: [
      {
        area: "Import",
        items: [
          "Three small buttons beside Title on the Import page choose where the title comes from: the sparkle uses the suggested title (the company and the interview's name), the file icon uses the file's name, and the pencil lets you type your own. Hover over each to see the title it gives.",
          "The Title box now shows the exact title that will be saved, instead of a grey hint. It starts on the suggestion when an interview is picked or being added, otherwise on the file name, and typing in the box switches to your own title.",
        ],
      },
    ],
  },
  {
    version: "0.79.0",
    date: "2026-12-15",
    summary: "Tick what else to make from an interview transcript when you extract its questions.",
    groups: [
      {
        area: "Import",
        items: [
          "Extract questions now has a list of extra steps for a transcript tied to an interview: a debrief summary draft, thank-you note drafts, prep questions for the next interview, and best answer drafts. The debrief draft is ticked to start with.",
          "The debrief and thank-you drafts are made right after extraction, debrief first. Prep questions and best answer drafts wait until you save the review, since they need your checked questions; the review form lets you change those two before saving.",
          "The same list is on the Import page once you pick an interview. Your ticks are saved with the import and become the starting ticks when you extract; nothing is sent to Claude at import.",
          "The transcript's page shows how each step went, with a link to the interview where the drafts are. Nothing is sent to anyone: thank-you notes stay drafts, and the debrief stays a draft until you save it.",
        ],
      },
    ],
  },
  {
    version: "0.78.0",
    date: "2026-12-15",
    summary: "Import a transcript, notes or a recording for a specific interview, with its interviewers filled in.",
    groups: [
      {
        area: "Import",
        items: [
          "The Import page is now one form with a Transcript, Notes or Recording toggle at the top. The upload area and the wording change with it, and the details below are the same for all three.",
          "After you pick the job, an Interview list shows that job's interviews by name and date. Picking one ties the import to that interview, so it shows on the interview's page, and fills in its date.",
          "Add an interview, at the bottom of the Interview list, adds a new interview to the job (name, date and time) and ties the import to it.",
          "Interviewers are now rows with a name and a role, filled in from the interview you picked. The company's people are offered by name, and Add another interviewer adds someone new. Anyone you list joins that interview's panel and the company's people; nobody is taken off.",
        ],
      },
    ],
  },
  {
    version: "0.77.0",
    date: "2026-12-15",
    summary: "Add one question at a time on the Question bank, and a round-number filter, working answer toggles and wider search.",
    groups: [
      {
        area: "Question bank",
        items: [
          "Add a question opens a panel on the page: type the question, pick its type, theme and job if you like, and add your answer. Save and add another keeps the panel open for the next one. Importing a whole transcript is now the separate Import questions button.",
          "While you type, questions already in your bank that are worded alike are listed, so a repeat can go onto the question you have instead of becoming a second one.",
          "Your answer shows under Your answers as Written, or as Interview if you say you gave it in an interview, and AI answers build on it.",
          "The Asked in filter now offers Round 1 to Round 7+ (the interview it was asked in), above the kinds of round.",
          "Show answers and Hide answers now open and fold every question's answers straight away. That button and Random question are now icon-only, with no border; hover for what they do.",
          "Search now looks in your own answers (interview transcripts and practice) and in AI answers, not only your best answers.",
          "The question type cards now stretch across the full width of the page.",
        ],
      },
    ],
  },
  {
    version: "0.76.0",
    date: "2026-12-15",
    summary: "Best answers open right under their question on a job's questions, with everything their own page offers.",
    groups: [
      {
        area: "Jobs",
        items: [
          "On a job's questions, clicking Draft or Verified next to Classic or Demo now opens your best answer in a full-width row under the question instead of taking you to another page. Click it again to fold it away.",
          "From there you can read the whole answer with its cited facts, edit it in place, mark it verified, turn it back into a draft, open its own page or delete it. Each action brings you back to the same question with the answer still open.",
          "The same works in the questions table under an interview's transcript, on the job page and on the interview page's After tab.",
        ],
      },
    ],
  },
  {
    version: "0.75.2",
    date: "2026-12-15",
    summary: "Question bank: no more second scroll bar under the header, and Answers and Edit theme open across the full table.",
    groups: [
      {
        area: "Question bank",
        items: [
          "Fixed a second, page-wide sideways scroll bar that let the page slide out from under the pinned header. Only the table scrolls sideways now. The same fix applies to every wide table in the app.",
          "Answers and Edit theme, rounds and regions now open as a full-width row under the question, as wide as the table you can see, and stay in view when you scroll the table sideways.",
          "Answers shows your own answers on the left and your best answer and the AI answer on the right on wide screens.",
        ],
      },
    ],
  },
  {
    version: "0.75.1",
    date: "2026-12-15",
    summary: "The project page now shows what the app looks like, with screenshots made from fictional sample data.",
    groups: [
      {
        area: "Project",
        items: [
          "Five screenshots of Home, a job, the Question bank, an interview page and practice feedback, all with invented people and companies. Nothing changes in the app itself.",
          "The readme explains how automatic dependency updates work and why TypeScript stays on version 6 for now.",
        ],
      },
    ],
  },
  {
    version: "0.75.0",
    date: "2026-12-15",
    summary: "The jobs tables show how far along each job is in its planned rounds.",
    groups: [
      {
        area: "Jobs",
        items: [
          "Rounds in Your jobs on Home and in a company's Jobs table now reads like 2 / 5: the round you are on out of the rounds planned for the job, skipped rounds left out. Once every round is done it reads 5 / 5.",
          "Click the first number to open that round on the job page. A job with no rounds planned still shows how many interviews it has had.",
        ],
      },
    ],
  },
  {
    version: "0.74.0",
    date: "2026-12-15",
    summary: "The job page's About this card has two tabs: This job and This company.",
    groups: [
      {
        area: "Job page",
        items: [
          "About this job is now About this, with a This job tab (what was there before) and a This company tab.",
          "This company shows the company's space, HQ and website, counts of jobs, interviews, people and questions there, your company notes and the latest research brief, read live from the company page.",
          "The brief shows its first section; Read more opens the rest below it.",
          "People here lists everyone on file with their part in the process and which interview you met them in, and Other jobs here lists the company's other jobs with their stage.",
        ],
      },
      {
        area: "Companies",
        items: [
          "Research briefs now end with a Key people section: leaders named in public roles, with their titles.",
          "People a brief names who are not on file yet appear under People here with Add to People, which adds them with their title in one click. Briefs written before this version have no such section; write a fresh one to get it.",
        ],
      },
    ],
  },
  {
    version: "0.73.3",
    date: "2026-12-15",
    summary: "Automatic dependency updates skip major versions, which need a hand upgrade.",
    groups: [
      {
        area: "Project",
        items: [
          "Weekly dependency checks now propose only minor and patch updates, at most three at a time. Security fixes still arrive straight away. Nothing changes in the app itself.",
        ],
      },
    ],
  },
  {
    version: "0.73.2",
    date: "2026-12-15",
    summary: "Tighter checks on calendar links and company headquarters text, from the code scanner's findings.",
    groups: [
      {
        area: "Calendar",
        items: [
          "A calendar link is labeled Google Calendar, Outlook or iCloud only when its address really belongs to that service. Look-alike addresses now show their own name.",
        ],
      },
      {
        area: "Companies",
        items: ["The headquarters line from a research brief is cleaned of any web markup more thoroughly before it is saved."],
      },
    ],
  },
  {
    version: "0.73.1",
    date: "2026-12-15",
    summary: "Project housekeeping for the public repository: contributing guide, issue templates and automatic dependency checks.",
    groups: [
      {
        area: "Project",
        items: [
          "A contributing guide, bug and feature issue forms that remind people never to post personal data, and a pull request checklist.",
          "Weekly dependency update checks, and the build checks now use pinned versions of their tools. Nothing changes in the app itself.",
        ],
      },
    ],
  },
  {
    version: "0.73.0",
    date: "2026-12-15",
    summary: "Company research briefs span the full page width, with links to each section and sections that fold.",
    groups: [
      {
        area: "Companies",
        items: [
          "The Research brief card now sits under the other cards and stretches across both columns.",
          "Links at the top jump to each section (What they do, Recent news and the rest) and open it on the way.",
          "Each section folds and unfolds. Only the first is open to start; Expand all and Collapse all do the whole brief at once. Earlier briefs work the same way.",
        ],
      },
    ],
  },
  {
    version: "0.72.1",
    date: "2026-12-15",
    summary: "Example text in prompts and placeholders now uses fictional figures only, ready for a public repository.",
    groups: [
      {
        area: "Housekeeping",
        items: [
          "Example numbers in Claude's instructions, the debrief outline and placeholders are fictional. Nothing changes in how the app works or in your data.",
        ],
      },
    ],
  },
  {
    version: "0.72.0",
    date: "2026-12-15",
    summary: "Question bank shows every answer per question, and Claude can write AI answers for the questions you pick.",
    groups: [
      {
        area: "Question bank",
        items: [
          "A new Answers column: how many answers you gave (interviews and practice), whether you have a best answer, and whether there is an AI answer with its gaps.",
          "Answers under each question opens your own answers (with the transcript, date and score), your best answer and the AI answer. Show answers at the top opens them all.",
          "AI answers: Claude writes an answer for the ticked questions, or every question in the list, from your verified facts, your own newest answer and the job's brief. Claims no verified fact backs are outlined as gaps, never made up.",
          "Before it runs you see how many answers it will write, the expected cost and about how long it takes. It runs in the background and saves each answer as it lands; Skip keeps answers already written.",
          "Save to My best answers copies an AI answer into the library as a draft to check and verify. A verified best answer is never replaced.",
        ],
      },
    ],
  },
  {
    version: "0.71.0",
    date: "2026-12-15",
    summary: "Cheat sheets page: show sheets by Upcoming, Company, Role or Round, and closed jobs take their sheets with them.",
    groups: [
      {
        area: "Cheat sheets",
        items: [
          "A \"Show by\" toggle on the Cheat sheets page: Upcoming (by date, as before), Company, Role or Round. Each group has its own sortable table; the pick is kept in the page address.",
          "Round groups by kind of round, such as Recruiter screen or Hiring manager interview, in hiring order, so you can compare sheets for the same kind of round across jobs.",
          "When a job is closed, or its offer is accepted or declined, its sheets leave the lists and move to a folded \"Closed jobs\" card at the bottom, grouped by job. A sheet tied only to a company moves there once every job at that company is closed.",
          "Coming up without a sheet no longer lists interviews of closed jobs.",
        ],
      },
    ],
  },
  {
    version: "0.70.0",
    date: "2026-12-14",
    summary: "Add sections to a cheat sheet: seven to pick from, such as compliance, competitors and their customers, plus one of your own.",
    groups: [
      {
        area: "Cheat sheets",
        items: [
          "Generate and From what's in the app now have \"Add sections\": Industry terms, Company language, Compliance and regulation, Their customers, Their tech stack, Numbers to know and Competitors. Tick what this sheet should also have.",
          "Your own section: give it a title and say what you want in it, and it is researched and written like the others. Your title is printed as you typed it.",
          "The choice is kept with the sheet, so building again offers the same ticks. A section you add stays even on an interviewer sheet that would normally leave it off, such as Industry terms.",
          "Research covers what you add. When saved research is reused and never covered a section, a short search runs for the missing ones only.",
          "A section with nothing found is left off and named on the page, never filled with guesses. Numbers to know holds your figures to your verified facts and theirs to a source.",
          "The prompt pack for claude.ai asks for the sections added to the sheet, and the editor shows them with their own boxes.",
        ],
      },
    ],
  },
  {
    version: "0.69.0",
    date: "2026-12-14",
    summary: "Generated cheat sheets match a hand-built one: an interviewer sheet from the hiring manager on, with the person, their team, your stories and a 90-day plan, checked against your facts.",
    groups: [
      {
        area: "Cheat sheets",
        items: [
          "From the hiring manager on, a generated sheet is now an interviewer sheet, laid out like one built by hand: the interviewer's name in the title, who they are in labeled rows, how to read them, what their team likely owns, up to five story cards told for that person, and only a short company block. First screens keep the company sheet.",
          "Story cards come from your verified facts only. A story the round needs that no fact gives prints as a card to fill in, and expected questions point at the story that answers them.",
          "Printing: the sheet keeps its three columns on paper (it could collapse to one long column and spill onto a second page), columns are evened out, long tags wrap, and a sheet too long for one page says so.",
          "A sheet is never printed with silently empty company sections. When there is no research the page says so, with a button to run it, and the rest of the sheet still fills three columns.",
          "Research now covers the interviewers (by name and public role), what their team owns and how it is measured, the role's posted pay range and the company's public hiring process. Up to 12 searches, and a short extra search when a later round has a new interviewer.",
          "A web finding about an interviewer that their LinkedIn PDF does not back is tagged unconfirmed, since it may be about someone with the same name.",
          "New section, How to read them: what each interviewer's background suggests they will test and what they are likely not expert in. Tagged inferred unless a source backs it.",
          "Common ground uses professional overlap only: never politics, religion, family, health or age.",
          "Interviewer roles are no longer cut off mid-word. Profiles you upload from now on keep whole roles; older clipped ones are left off the sheet until you upload the PDF again.",
          "New section, Check what you said: figures or claims from this job's earlier interviews that conflict with a verified fact, or that no fact supports.",
          "New band, First 90 days, for hiring-manager rounds and later. For a case study it becomes Likely prompt and structure.",
          "Expected questions name the verified story each answer uses. With no fitting story, the line asks you to prepare one instead of reusing a weaker story.",
          "The 20-second intro is held to 55 words and two numbers. Lead with prints as a short list.",
          "After each build, a list of lines to check: figures about you that no cited fact gives, personal topics, an intro that runs long. Nothing is rewritten for you.",
          "A second logistics line with the round's format and length, the company's office and the posted pay range when research found one.",
          "Only the sources a sheet actually cites are printed in its footer.",
        ],
      },
      {
        area: "Privacy",
        items: [
          "New in what goes to Claude for a generated sheet: interviewers' names and public roles for the web search, and your answers from this job's earlier interview transcripts with pay talk removed. Settings and SECURITY.md list both.",
          "Your pay notes and interviewers' contact details still never leave the app. The posted pay range is shown on the sheet but not passed to the writing step.",
        ],
      },
    ],
  },
  {
    version: "0.68.1",
    date: "2026-12-14",
    summary: "The header bar stays at the top while pages scroll, with the breadcrumb pinned right under it.",
    groups: [
      {
        area: "Navigation",
        items: [
          "The navy header bar now stays anchored to the top of the window; only the page below it scrolls.",
          "Breadcrumbs moved out of the page into a slim strip directly under the header bar, so they read as part of it and stay in view as you scroll. The current page is shown in white.",
          "Sticky bars (bulk tagging, fact verifying) and the dossier's contents sit just below the pinned header, and section links no longer land underneath it.",
          "Printing a cheat sheet or dossier is unchanged.",
        ],
      },
    ],
  },
  {
    version: "0.68.0",
    date: "2026-12-14",
    summary: "Clickable breadcrumbs on pages inside a company or job, and back links that name the company.",
    groups: [
      {
        area: "Navigation",
        items: [
          "The small label above the title of the interview page is now a breadcrumb: Jobs, then the company, then the job. Click any step to go there.",
          "The same breadcrumb sits on the job page, the dossier and live views, cheat sheets, the full audit, a job's targeting page, thank-you notes for one interview, an imported source and the company page.",
          "Back links name the company, such as Back to Acme's job, and the dossier and live views say Back to Interview 2.",
          "The job page's All jobs and company page links moved into its breadcrumb.",
          "Top-level pages (Home, Jobs, Questions, Practice, Insights, Settings) keep their plain label: the nav bar already shows where you are.",
        ],
      },
    ],
  },
  {
    version: "0.67.0",
    date: "2026-12-14",
    summary: "Edit your profile right in the Profile card, and add your GitHub and portfolio, which Claude can read for facts.",
    groups: [
      {
        area: "Profile",
        items: [
          "Edit profile now opens its fields right under the buttons, inside the Profile card. The separate Edit profile card below the numbers is gone.",
          "Add your GitHub (just the user name is fine) and a portfolio address. They show on the card as links.",
          "New Import from GitHub and portfolio card: Read GitHub reads your public profile, the repositories you own and the READMEs of the top four. Read portfolio reads the one page you saved. Claude pulls out facts, which land unverified with look-alikes flagged, like a CV. It runs in the background and only when you press the button.",
          "Only public pages are read, straight from your computer, with no sign-in. Addresses on your own computer or private network are refused, and the page text is treated as data, never as instructions.",
        ],
      },
    ],
  },
  {
    version: "0.66.0",
    date: "2026-12-14",
    summary: "Claude now works in the background: start a research brief, cheat sheet or import, then go on using the app.",
    groups: [
      {
        area: "Claude",
        items: [
          "Buttons that send Claude off to work (research briefs, cheat sheets, question and fact extraction, debrief fill-in, thank-you notes, prep questions, best answers, hiring process reads, LinkedIn profiles, job targeting, mock debriefs) now return at once. Claude keeps working while you move to other pages.",
          "A \"running\" chip in the header shows how many Claude runs are going. Click it to see what and jump to each page.",
          "On the page a run belongs to, a card says Claude is working and that you can leave. When the run ends, the page updates by itself.",
          "When a run ends you get a notice in the bottom right corner: done, with Open to see the result, or failed, with the reason. It stays until you open or dismiss it.",
          "Clicking the same button again while it runs no longer starts a second, paid run.",
          "Practice scoring, mock interview follow-ups and the Settings connection test still wait on the page, since you are watching for their answer.",
          "If you lock the app while Claude is working, that run stops and its notice says so. Start it again after you unlock.",
        ],
      },
    ],
  },
  {
    version: "0.65.2",
    date: "2026-12-14",
    summary: "Possible interviews show on the Home calendar as soon as you open it, without clicking Refresh.",
    groups: [
      {
        area: "Home",
        items: [
          "Invites that look like interviews or meetings about one of your jobs are now kept, encrypted, between calendar reads. The dotted circles on the Home calendar (and the invites in Book it and Calendar invites) show right after you unlock.",
          "Home reads your calendars again by itself when they were last read more than 10 minutes ago, then updates the days. The Refresh button still reads them right away.",
          "Every read replaces what was kept, so a cancelled or removed invite drops out. Removing a calendar forgets its invites. Other events (a dentist visit, say) are still never written anywhere.",
          "Browser extensions that tag the page (Grammarly, for one) no longer set off a hydration warning in the dev overlay.",
        ],
      },
    ],
  },
  {
    version: "0.65.1",
    date: "2026-12-14",
    summary: "What Claude sees holds twice as much.",
    groups: [
      {
        area: "Job page",
        items: [
          "What Claude sees can now send up to 8,000 characters for a job (about 2,000 tokens), up from 4,000, and your interview debriefs can use up to 2,400 of them, up from 900. Each job call sends a little more, still well under a cent.",
        ],
      },
    ],
  },
  {
    version: "0.65.0",
    date: "2026-12-14",
    summary: "Job page polish: icons in the Job calendar, newest interviews first, case studies and interview specs, a tighter Status card, and a clearer What Claude sees.",
    groups: [
      {
        area: "Job page",
        items: [
          "Job calendar: each kind of entry has its own icon in its color (interview, meeting, stage change, outcome, activity), on the days, in the legend and on every item in the list.",
          "Interviews: the newest interview is at the top by default, and the card shows how many interviews the job has in a pill in its top right corner. Click # or When to flip the order.",
          "Artifacts: \"What is it?\" now offers Case study and Interview spec. Any file can be aligned to a round and to a person at the company, when you add it or later with \"Align to a round or person\". A file aligned to a round also shows in that round's artifacts.",
          "Status: Stage and Outcome share one row, Outcome only appears at Offer or Closed (or when one is already set), the hint moved to an info icon next to Stage, and Save is an icon button in the card's title row.",
          "What Claude sees: the count is now a pill with a bar in the card's header and is measured on exactly what is sent, so it can no longer read 4,103 of 4,000. When something does not fit, each section says how much was left out and why, and you can open it to read the text Claude does not get.",
        ],
      },
    ],
  },
  {
    version: "0.64.0",
    date: "2026-12-14",
    summary: "Prep for each round, with arrows to look back and ahead, open steps first, and overdue only when it is urgent.",
    groups: [
      {
        area: "Job page",
        items: [
          "Prep for this job now says which round it is for (\"Round 3\", numbered as in Rounds), with back and forward arrows to see the prep for earlier rounds and later ones. It opens on the next interview.",
          "A round that is not booked yet shows in the arrows too, with a link to book it. Its checklist starts once it has a date.",
          "Open steps come first. Completed steps sit at the bottom under Completed, folded until you open it.",
          "New step: Build the cheat sheet for this interview, due two days before. It ticks itself once the interview, or its round, has a cheat sheet, and Go opens the sheet.",
        ],
      },
      {
        area: "Overdue",
        items: [
          "A prep step only turns overdue once the interview is less than 24 hours away. Before that, a step whose date has passed shows as Do now, so an invite that arrives the day before no longer turns the whole list red.",
          "Debrief and thank-you notes, after the interview, are still overdue once their own date passes.",
          "Home's This week uses the same rule: \"2 prep steps overdue, 3 to do now\".",
        ],
      },
    ],
  },
  {
    version: "0.63.0",
    date: "2026-12-14",
    summary: "A shorter Profile card, red delete buttons everywhere, and hover text on every button.",
    groups: [
      {
        area: "Profile",
        items: [
          "The card at the top of Profile is shorter: a smaller photo, with Change photo and Delete photo as small bordered icon buttons under it. It only grows when you have written an About me.",
          "\"Encrypted in your vault. Never sent to Claude.\" now sits in the top right corner of the card, on the same line as Profile.",
        ],
      },
      {
        area: "Everywhere",
        items: [
          "Every delete is red: trash icons are always red, and Delete and Remove buttons use the red style.",
          "Every button has hover text that says what it does, including which ones send something to Claude with your API key. Rest the pointer on a button for a moment to see it.",
        ],
      },
    ],
  },
  {
    version: "0.62.0",
    date: "2026-12-14",
    summary: "A Refresh button on the Home calendar reads your calendars again and updates the days.",
    groups: [
      {
        area: "Home",
        items: [
          "The Home calendar has a Refresh button at the top right, left of the month arrows. It reads your connected calendars again, then updates the dotted circles for possible interviews and any moved or cancelled interviews, staying on the month you are viewing.",
          "If a calendar can't be read, a note under the calendar links to Settings, Calendars. The button only shows when a calendar is connected.",
        ],
      },
    ],
  },
  {
    version: "0.61.0",
    date: "2026-12-14",
    summary: "Stage and Outcome on a job show colored icons, and What Claude sees moved to the left column.",
    groups: [
      {
        area: "Job page",
        items: [
          "Stage and Outcome in the Status card show the same icon and color as the pills at the top of the page, on the chosen value and on every choice in the list: green for Offer and Accepted, red for Closed and Not selected, muted for Declined, Withdrawn and Not yet. The keyboard still works: arrows to move, Enter to pick, a letter to jump.",
          "What Claude sees now sits at the bottom of the left column, under Status, Prep and Lessons learned.",
        ],
      },
    ],
  },
  {
    version: "0.60.0",
    date: "2026-12-14",
    summary: "The Home calendar circles days that have a possible interview in your calendar.",
    groups: [
      {
        area: "Home",
        items: [
          "Days with a calendar invite that looks like an interview or a meeting about one of your jobs (a known person, the company's email domain or name, or interview words), and is not on a job yet, get a dotted circle on the Home calendar.",
          "Hover a day to see the invites and which job each one looks like. Clicking a day with no interview booked opens Calendar invites, where you add it to a job.",
          "The circles show once your calendars are read after you unlock; nothing from your calendar is saved until you add it.",
        ],
      },
    ],
  },
  {
    version: "0.59.0",
    date: "2026-12-14",
    summary: "Interviewer names are a dropdown of the company's people, and picking someone fills in their role.",
    groups: [
      {
        area: "Job page",
        items: [
          "Wherever you add interviewers to an interview (Book it, Book from this invite, Add a round with all the details, and the Interviews table), the name box now opens a list of the people at the job's company. Type to narrow it; the list leaves out people already in another row.",
          "Picking someone fills in their role in the process, such as Hiring manager. You can still change it.",
          "A name that is not on the list can be added with Add “name” as a new person at the company; it joins the company's People when you save.",
        ],
      },
    ],
  },
  {
    version: "0.58.0",
    date: "2026-12-14",
    summary: "A round's Who box picks from the people at the company, adds new people, or takes just a name.",
    groups: [
      {
        area: "Job page",
        items: [
          "Who on a round (Edit this round, or Add a round with all the details) is now a dropdown of the people at the job's company, with their role and title. Type to narrow it, and pick more than one for a panel.",
          "A name that is not there yet can be added as a new person at the company right from the box, or kept as just a name on that round, such as “Two senior SEs”, without adding anyone.",
          "People on a round link to their card on the company page. Book it starts with them as the interviewers, and renaming or merging a person on the company page updates the rounds they are on.",
        ],
      },
    ],
  },
  {
    version: "0.57.0",
    date: "2026-12-14",
    summary: "Book a round straight from a calendar invite: pick it, and the date, time and interviewers fill in.",
    groups: [
      {
        area: "Job page",
        items: [
          "Book it on a round now starts with Pick from my calendar: upcoming invites from your connected calendars, with the ones that look like this job (a known person, the company's email domain or name) at the top. Other events are one click away.",
          "Picking an invite books the round at the invite's date and time and brings its invitees in as interviewers, with their role when they are already one of the company's people. You can edit the interviewers and add notes before booking.",
          "A booked invite is followed like one added from Calendar invites: if it moves, the interview moves and is flagged; if it is cancelled or removed, it is flagged and kept.",
          "No calendar yet? Book it links to Settings, Calendars to connect one. Typing the date and time still works: it is folded under Or type the date and time when there are invites to pick from.",
        ],
      },
    ],
  },
  {
    version: "0.56.0",
    date: "2026-12-14",
    summary: "Company pages open with a row of numbers, list their jobs in the same table as Home, and show About the company as text until you click Edit.",
    groups: [
      {
        area: "Companies",
        items: [
          "A row of numbers at the top of each company page: open jobs (and the furthest stage any has reached), the next interview, interviews done and booked ahead, people (and how many sat on a panel), questions asked there in your Question bank, and how old the research brief is. Each one links to its part of the page.",
          "Jobs on a company page use the same table as Your jobs on Home: job, region, stage, next and last interview, and rounds, sortable. Closed jobs are listed too.",
          "About the company shows what you saved (HQ, website, space, notes) as plain text. Click Edit to change it, then Save or Cancel.",
          "At a glance is gone: its numbers moved into the row at the top.",
        ],
      },
    ],
  },
  {
    version: "0.55.2",
    date: "2026-12-14",
    summary: "Round cards on the job page fit their full names, and adding a round sits behind a + button.",
    groups: [
      {
        area: "Job page",
        items: [
          "Each round card in Rounds is as wide as its name, so names show on one line. Cards wrap to a new row only when the window runs out of room.",
          "The tools for adding rounds are hidden until you press the + button in the Rounds title bar (hover it for “Add a round”). They open under the rounds, folded or not, with the cursor in the name box; press it again to hide them. Clicking a round now only opens that round.",
        ],
      },
    ],
  },
  {
    version: "0.55.1",
    date: "2026-12-14",
    summary: "A tidier header: the light/dark switch moved into your photo menu, Guide and Lock are plain icons side by side, and a job's details fit on one line.",
    groups: [
      {
        area: "Header",
        items: [
          "Switch between light and dark mode from the menu under your photo and name. The menu stays open so you see the change at once.",
          "Guide and Lock are now icon-only buttons with no border, set close together. Hover either one to see its name. Lock works as before.",
        ],
      },
      {
        area: "Jobs",
        items: [
          "On a job's page, the details under the title (status, work arrangement, region, company links, Role and All jobs) now share one line and only wrap when the window is narrow.",
        ],
      },
    ],
  },
  {
    version: "0.55.0",
    date: "2026-12-14",
    summary: "Cheat sheets belong to a round: attach one to a round or an interview, see it in the round's detail, and find it in the new Artifacts card.",
    groups: [
      {
        area: "Cheat sheets",
        items: [
          "Attach a sheet to a round of the hiring process, even when no interview is booked for it yet. Attach it to an interview instead and it shows under that interview's round on its own.",
          "\"Tie it to\" on the job page now lists the job, the company, each round and each interview in one place. On the Cheat sheets page, the second list offers the job's rounds as well as its interviews.",
          "Every sheet in the list says which round it belongs to, and whether through its interview or attached to the round. The Cheat sheets page has a Round column, and a sheet's own page lets you change its round.",
        ],
      },
      {
        area: "Jobs",
        items: [
          "Click a round in Rounds and its detail shows its artifacts: the interview's cheat sheet, sheets attached to the round, and transcripts or notes from its interview. A paperclip count on the round shows how many there are.",
          "\"Attach a cheat sheet to this round\" in a round's detail opens the attach form with that round already picked.",
          "Documents and Cheat sheets are now one card, Artifacts: documents first, as before, then cheat sheets. It folds like the other cards, and links to the CV, documents or cheat sheets open it.",
        ],
      },
    ],
  },
  {
    version: "0.54.0",
    date: "2026-12-14",
    summary: "Jobs have a region, set from the same region list as questions, and the NAM breakdown only appears once NAM is picked.",
    groups: [
      {
        area: "Jobs",
        items: [
          "A job can have one or more regions, such as EMEA or NAM East. Set it on Add a job, in Edit details on the job page, or with the pencil in any Region cell.",
          "A Region column on Jobs and on Home's Your jobs table, sortable like the rest. The job page shows the region under its title and in About this job, and company pages show it beside each job.",
          "Questions asked for a job take its region when they have none of their own: when you set the job's region, when a transcript for the job is imported, and when you tag questions to the job with Region left as is. A region you set on a question is never overwritten.",
        ],
      },
      {
        area: "Regions",
        items: [
          "One region list everywhere: Question bank rows, Tag selected, the Region filter, jobs and Profile.",
          "NAM East, Central and West only appear once NAM is ticked, and each one's North/South split once it is ticked. Unticking a region unticks what is under it. Remove in Tag selected still shows every region, so you can take off a single sub-region.",
          "Where a region and one under it are both set, lists show the narrower one (NAM, NAM East shows as NAM East).",
        ],
      },
    ],
  },
  {
    version: "0.53.0",
    date: "2026-12-14",
    summary: "Companies show their HQ, and a company's People are a sortable table with Add a person tucked behind a button.",
    groups: [
      {
        area: "Companies",
        items: [
          "Each company has an HQ. Type it under About the company, or when you add a company. It shows in a new HQ column on the Companies list and beside the company's name on its page.",
          "A research brief now also notes where the company is headquartered. It fills the HQ only while it is empty; if you typed a different one, About the company offers the brief's answer with a Use it button instead of changing yours.",
          "People on a company page is now a table you can sort: name, title, role in the process, team, interviews, questions they asked and LinkedIn. Click a name to open their details under the table to edit, merge, remove or add a LinkedIn summary.",
          "Add a person stays closed until you click the Add a person button at the top of the People card.",
        ],
      },
    ],
  },
  {
    version: "0.52.0",
    date: "2026-12-14",
    summary: "Rounds folds down to just the row of rounds, the job's status pills have colors and icons, and Questions asked counts what you tag on the Questions page.",
    groups: [
      {
        area: "Job page",
        items: [
          "Rounds starts folded and shows only the row of rounds. Click a round, or the title, to open its card and the add tools.",
          "The add tools now sit under the open round's card, above Ask Claude to read the process.",
          "Rounds read as “1 - Recruiter screen”. Hovering one lifts it a little with a colored border; the arrows between rounds stay visible.",
          "The status pills under the title have an icon and a color: Closed and Not selected are red, Offer and Accepted are green, Screen and Applied are blue, Onsite is purple, plus Onsite, Remote or Hybrid work.",
          "Questions asked counts every question tagged to this job, including ones you tag on the Questions page, and the ones tagged to the company with no job picked. Click the card to see them on Questions.",
        ],
      },
    ],
  },
  {
    version: "0.51.0",
    date: "2026-12-14",
    summary: "Home's number strip now has three views: Readiness, Pipeline and Momentum.",
    groups: [
      {
        area: "Home",
        items: [
          "The number strip at the bottom of the Home banner now has tabs: Readiness, Pipeline and Momentum. A view with nothing in it gets no tab, and the strip only appears once there is something to show.",
          "Readiness opens first when an interview is a week away or less, otherwise Momentum. A tab you pick stays picked for the rest of the day.",
          "Readiness: your next three interviews, each with a ready % from five checks (cheat sheet, interviewer profiles, likely questions practiced, questions to ask, CV for the job) and a link to the next gap to close.",
          "Pipeline: your jobs by stage with each company's icon. Stages with no jobs are hidden. Each stage shows how long the oldest application has waited, what share of your jobs got that far, or how closed jobs ended, plus the job that has gone quiet longest.",
          "Momentum: practice over the last two weeks, your average score trend, how much of the question bank you have practiced, and your verified best answers.",
          "The old tiles (questions, answers graded, average score, verified facts) are gone from Home. Those numbers stay on the Question bank, Grading, Progress and Profile pages.",
        ],
      },
    ],
  },
  {
    version: "0.50.0",
    date: "2026-12-14",
    summary: "A compact Rounds section on the job page: sketch the whole process by name, mark rounds done, fill in the details later. Saved changes now show without a refresh.",
    groups: [
      {
        area: "Job page",
        items: [
          "Rounds opens with one box: type a round's name and press Enter, then the next. Suggestions come from the 41 kinds; a name that is not in the list is kept as you typed it.",
          "Add several at once: one round per line, in order. Common rounds are one click, and Browse all 41 kinds adds a kind with one click too.",
          "Only the name is needed. Who, when, format, notes and booking are added on each round as you learn them.",
          "The steps are a compact row that wraps, and a round's card is shorter: the booking form stays folded behind Book it until you need it.",
          "Mark as done on any round moves you on without a date, people or an interview; Not done after all undoes it.",
          "Add a round with all the details still opens the full form: catalog, who, format, minutes, notes, final round, where it goes and an optional date.",
        ],
      },
      {
        area: "Everywhere",
        items: [
          "After you add or save something, the page now always shows it. Before, a second add in a row on the same page (such as two rounds) saved but needed a manual refresh to appear.",
        ],
      },
    ],
  },
  {
    version: "0.49.1",
    date: "2026-12-14",
    summary: "The Up next question on Home stays on one line when there is room.",
    groups: [
      {
        area: "Home",
        items: [
          "The Up next question under the Home headline now uses the full width up to the calendar, so it fits on one line on a wide window. It wraps to two lines only when the window is narrower; a very long question is cut at two lines with the full text on hover.",
        ],
      },
    ],
  },
  {
    version: "0.49.0",
    date: "2026-12-14",
    summary: "Delete or replace imports, keep several CVs, and pick the CV you sent for each job.",
    groups: [
      {
        area: "Profile",
        items: [
          "Delete any import (CV, LinkedIn, playbook). It asks what to do with its facts first: keep the verified ones and delete the rest (the default), keep them all, or delete them all.",
          "Your CV card now lists every CV you uploaded: its file, facts and the jobs you sent it for, with Download, Rename, Replace with a newer version and Delete.",
          "Replace with a newer version keeps the CV's name, moves its jobs to the new file and can extract facts from it straight away. Facts you already have word for word are skipped.",
          "Keep several CVs, each with its own name. Uploading the exact same file twice is refused.",
        ],
      },
      {
        area: "Jobs",
        items: [
          "Pick the CV you sent for a job under Documents on its page, and download it from there before an interview.",
          "The prep checklist gains \"Pick the CV you sent for this job\", which ticks itself once a CV is picked.",
        ],
      },
    ],
  },
  {
    version: "0.48.0",
    date: "2026-12-14",
    summary: "The faint logo on Home moves to the right.",
    groups: [
      {
        area: "Look",
        items: ["The faint logo in the Home banner now sits in the bottom-right corner, under the calendar, instead of the bottom left"],
      },
    ],
  },
  {
    version: "0.47.0",
    date: "2026-12-14",
    summary: "Your profile photo looks sharp and keeps your face in frame.",
    groups: [
      {
        area: "Profile",
        items: [
          "A new photo is turned upright, cropped square from the top so your face stays in the circle, and scaled down with a high-quality filter. No more grainy or speckled look.",
          "The saved copy drops the photo's hidden details (location, camera, date). Photos up to 20 MB are accepted, so phone photos work as they are.",
          "Re-upload a photo you added before this version to get the sharper look.",
        ],
      },
    ],
  },
  {
    version: "0.46.0",
    date: "2026-12-14",
    summary: "NAM sub-regions on the Question bank.",
    groups: [
      {
        area: "Question bank",
        items: [
          "Region now offers NAM East, Central and West, each split into north and south (Northeast, Southeast, North Central, South Central, Northwest, Southwest).",
          "Filtering on a broader region also finds the ones under it: NAM finds every NAM sub-region, NAM East finds Northeast and Southeast.",
          "Region checkboxes are laid out as a small tree, one line per NAM group.",
        ],
      },
    ],
  },
  {
    version: "0.45.0",
    date: "2026-12-14",
    summary: "Click what a table names to open it: companies, jobs, interviews and people.",
    groups: [
      {
        area: "Tables",
        items: [
          "In list tables, a company, job, interview or person opens its own page when clicked. These links have a dotted underline that turns solid on hover",
          "Home and Jobs: Company opens the company page, Job opens the job, Next and Last interview open that interview, and Rounds opens the job's interviews",
          "Question bank: Company, Job, Round and Asked by open the company, job, interview and the person's card",
          "Cheat sheets, Thank-you notes, Questions to ask, Sources, Mock interviews and Progress link their company, job, interview and people the same way",
          "Jobs has its own Company column",
          "On a job's Interviews table, the interview name opens the interview page and each interviewer opens their card on the company page",
        ],
      },
    ],
  },
  {
    version: "0.44.0",
    date: "2026-12-14",
    summary: "A new logo: a head in profile with circuit traces for thought.",
    groups: [
      {
        area: "Look",
        items: [
          "The new logo sits left of the CallbackIQ name in the header, in white with its gray traces",
          "The browser tab icon is the new logo in white on a navy tile, so it shows on light and dark tabs",
          "A faint, turned copy of the logo sits in the corner of the Home banner and of your Profile card",
        ],
      },
    ],
  },
  {
    version: "0.43.0",
    date: "2026-12-14",
    summary: "Menus in working order with icons, and a Profile page built around you.",
    groups: [
      {
        area: "Menus",
        items: [
          "Prepare is split in two: Jobs (Companies, Jobs, Job descriptions, Calendar invites) and Interviews (before the call: Cheat sheets, Questions to ask; after it: Import a transcript, Thank-you notes, Lessons learned)",
          "Questions holds the Question bank and Imported sources. My best answers (was Library) moved into Practice",
          "Every menu item has an icon on its left, and menus read in the order you work",
          "Your photo or initials sit at the top right of every page. Its menu opens Profile, Settings and Guide, shows how many facts wait for you, and can lock the vault. Guide also has a book icon of its own",
          "Renamed: Targeting is Job descriptions, Import is Import a transcript, Sources is Imported sources",
        ],
      },
      {
        area: "Profile",
        items: [
          "A card at the top with your photo, name, headline, location, regions, the roles you are looking for and About me. Edit it with Edit profile",
          "Add a photo: it is encrypted in your vault like any other file and never sent to Claude",
          "Six numbers under it: verified facts, facts to verify, proof points, best answers, jobs applied and the average round you have reached per job",
          "Proof points from your playbook show as tiles, as in the playbook. Show all opens the rest. Proof points imported before this version get their label back from their text",
          "Career shows your latest role, and Imports your latest import; open either to see the rest",
        ],
      },
    ],
  },
  {
    version: "0.42.0",
    date: "2026-12-14",
    summary: "Rounds on the job page: every step from first call to offer, planned by you or read from your transcripts by Claude.",
    groups: [
      {
        area: "Jobs",
        items: [
          "A Rounds strip across the top of each job page shows every step of the hiring process, booked or not: done, scheduled, to schedule or skipped. Click a round to see who it is with, when, what it usually tests, its prep and links to its interview page, cheat sheet and debrief",
          "Add a round from a catalog of 41 kinds in five groups (Screens, Interviews, Panels and groups, Show your work, Closing), with an SE favorites view for demos, discovery role plays, presentations and 30/60/90 plans. Or type your own",
          "Book a planned round when you get the invite: it becomes an interview with its own interview page. Interviews you add anywhere else get a round automatically",
          "Ask Claude to read the process: it reads the job's transcripts, notes and debrief next steps, plus any email you paste, and lists the rounds they mention with the words each came from. Nothing is added until you tick it",
          "Move rounds earlier or later, mark one as skipped (it stays visible but does not count), or mark the final round",
          "The Rounds number at the top of the job page now reads done out of planned",
        ],
      },
      {
        area: "Questions",
        items: ["The round catalog is now the Asked in list on questions. Tags you already saved stay as they are, and old names such as Team panel count as their catalog kind"],
      },
    ],
  },
  {
    version: "0.41.0",
    date: "2026-12-14",
    summary: "Companies get their own pages, with their jobs and the people you meet there.",
    groups: [
      {
        area: "Companies",
        items: [
          "Company research is now Companies, under Prepare. Each company has a page with its jobs, its people, your notes and the research brief",
          "Edit a company's name, website, icon and color, and notes on its page. A company with no jobs can be deleted",
          "Add the people you meet at a company with their title, team, role in the hiring process, LinkedIn link and notes. People are grouped by their role in the process, recruiter first",
          "Read a person's LinkedIn Save to PDF into a short summary from their card, see every interview they were in, and open the questions they asked",
          "Two records for the same person (Dana Okafor and Dana J. Okafor)? Merge one into the other and their interviews and questions move with them",
          "Adding a company or a person you already have under a similar name points to the existing one first",
        ],
      },
      {
        area: "Jobs",
        items: [
          "Add a job now has you choose the company from your list, with Add a new company at the end. The quick Add job box on other pages works the same way",
          "A typed company name that matches one you have, ignoring case and endings such as Inc., uses that company instead of adding a second one",
          "When adding interviewers on a job, the company's people are suggested by name, and picking one fills in their role",
          "The job page links to its company's page",
        ],
      },
    ],
  },
  {
    version: "0.40.0",
    date: "2026-12-14",
    summary: "Regions and a prep status on questions, and a clearer Tag selected.",
    groups: [
      {
        area: "Questions",
        items: [
          "Region: tag a question with one or more of Global, NAM, LATAM, EMEA and APAC (or your own). It has its own column and filter, and can be set on a row or many at once",
          "Prep: your own status for each question (To do, Working on it, Ready, Skip), with its own column and filter. Status stays worked out from your practice",
          "Tag selected shows Company, Job, Round and Asked by straight away. Pick a company with or without a job, or add a new company there; Round lists the job's interviews",
        ],
      },
    ],
  },
  {
    version: "0.39.2",
    date: "2026-12-14",
    summary: "Shorter Lessons learned and Job calendar cards on the job page.",
    groups: [
      {
        area: "Jobs",
        items: [
          "Lessons learned on the job page shows only each lesson's headline. Click a headline to read the rest",
          "The Job calendar list shows only each entry's title. Click a title to see its type, date and which interview it belongs to",
        ],
      },
    ],
  },
  {
    version: "0.39.1",
    date: "2026-12-14",
    summary: "The guide, the README and the list of what goes to Claude are up to date.",
    groups: [
      {
        area: "Settings",
        items: [
          "What goes to Claude, and when now lists every Claude call the app makes, including cheat sheets, interviewer profiles, debrief fill-in, thank-you drafts and the optional checks",
        ],
      },
      {
        area: "Guide",
        items: [
          "Updating now uses npm ci, and the Guide points to Backup and export and Claude usage",
          "The full guide (docs/GUIDE.md) covers This week on Home, company icons, Questions to ask, Claude usage and every Claude call's cost",
        ],
      },
    ],
  },
  {
    version: "0.39.0",
    date: "2026-12-13",
    summary: "A library of questions to ask the interviewer, tagged by when, who, company and job, with what they said back.",
    groups: [
      {
        area: "Questions to ask",
        items: [
          "New page under Prepare: your questions to ask the interviewer, kept apart from the Question bank",
          "Tag each one by when in the process (Recruiter screen, Final round…), who to ask (a role such as Hiring manager, or a title such as VP Sales), the company or any company, and the kind of job. Add a note on what you are listening for",
          "Filter, sort, and tag or delete many at once",
          "Start with 18 starter questions written for any job, and import the questions to ask on your saved cheat sheets, with look-alikes pointed out first",
        ],
      },
      {
        area: "Interview page",
        items: [
          "Before the call: questions from your library that fit this interview, ranked by company, interview, who you are meeting and the job, with the reason each fits. Tick them to add them to the interview's list",
          "Questions on the interview that are not in your library can be saved to it, tagged with the company, the interview and the interviewers' roles",
          "After the call: tick the questions you asked and note what they said. Answers show in the library, and a question already asked at this job is marked when you prepare the next interview",
        ],
      },
    ],
  },
  {
    version: "0.38.0",
    date: "2026-12-13",
    summary: "See how much Claude the app uses, what each run costs, and export the log.",
    groups: [
      {
        area: "Claude usage",
        items: [
          "New Claude usage page in Settings: this month's and all-time estimated cost, the average per run, and tokens used",
          "A By feature table shows which parts of the app use the most, such as answer scoring or cheat sheet research, with each one's share of the month",
          "Every run is listed 10 to a page with its time, feature, job, model, tokens, web searches, how long it took and its estimated cost. Filter by month and feature, and sort by any column",
          "Export CSV downloads the runs you are looking at. The log keeps counts only, never what you or Claude wrote, and it is kept in the encrypted database and in backups",
          "Optional monthly warning: pick an amount and the page tells you at 80% and when the month's estimate reaches it. Nothing is blocked",
          "Costs are estimates at Anthropic's list prices, worked out when each run happened, so a later price change does not rewrite history. Plan credits or discounts change what you are actually billed",
        ],
      },
    ],
  },
  {
    version: "0.37.0",
    date: "2026-12-13",
    summary: "Every interview gets its own page: before, during and after the call.",
    groups: [
      {
        area: "Interview page",
        items: [
          "Open it from the job's Interviews table, the cheat sheet, or the interviews on Home",
          "Before the call: your prep steps on a timeline with the call in its place, a run of show for the call (suggested from the interview's name, yours to edit), and likely questions as cards that turn over to your best answer",
          "Who you're meeting, questions to ask (your own list, or the cheat sheet's), and how your answers cover the job description",
          "Live: a timer that follows the run of show, your 20-second intro, proof points and knockout risks, a story finder, questions to tick off, and notes that save as you type; open it in its own window for a second screen",
          "After the call: your live notes beside the debrief and thank-you notes, and the transcript",
          "Read as dossier: the same interview as one long read with the interviewer first, ready to print",
          "Every card on the page opens and closes from its title, and stays the way you left it on the next interview",
        ],
      },
    ],
  },
  {
    version: "0.36.0",
    date: "2026-12-13",
    summary: "Look-alike checks for facts you type and cheat sheet questions, and an optional Claude check for repeats worded differently.",
    groups: [
      {
        area: "Profile",
        items: [
          "Add a fact yourself shows facts you already have that look like what you are typing, before you add it. Add it anyway, or put your new wording on the fact you have",
          "Ask Claude too, next to Check for similar facts, finds facts that say the same thing in different words. It sends the type and text of your facts to the Claude API in one request; each repeat it finds waits under Similar facts with Claude's reason, for you to decide",
        ],
      },
      {
        area: "Cheat sheets",
        items: [
          "Save parts into the app shows the bank questions worded like each expected question. File it under one of them or add it as a new question",
        ],
      },
    ],
  },
  {
    version: "0.35.0",
    date: "2026-12-13",
    summary: "Debriefs that read like notes, Claude's take on how it went, and every thank-you note in one table.",
    groups: [
      {
        area: "Debriefs",
        items: [
          "Fill in from the transcript now groups What they asked and what you discussed by topic: a short heading with a few tight points under it, shown as a readable outline with an Edit switch and a box that grows with the text",
          "Claude also fills in What went well and What to do better next time, each point tied to a moment in the transcript. Edit or replace anything before you save",
          "Boxes you already wrote keep your words: Claude's version shows beside them to use, add below yours, or dismiss. Nothing is kept until you save the debrief",
        ],
      },
      {
        area: "Thank-you notes",
        items: [
          "New Thank-you notes page under Prepare: every note in one sortable table with company, job, interview number and date, who it is for with their title, subject and status",
          "Each note stays with its interview. Open, edit and copy it, mark it sent once it has gone from your own mail, or delete it",
          "Write my own adds a blank note per interviewer. Drafting again with Claude rewrites only notes not yet marked sent, and works from Claude's debrief draft before you save it",
        ],
      },
    ],
  },
  {
    version: "0.34.0",
    date: "2026-12-13",
    summary: "Imports point out anything like what you already have, so you decide before it is saved or verified.",
    groups: [
      {
        area: "Profile",
        items: [
          "CV, LinkedIn and playbook imports compare each fact with the ones you have, on this computer. Word-for-word repeats are skipped; look-alikes are added but shown next to your fact under Similar facts to decide",
          "For each pair: keep yours, use the new wording (your fact keeps its verified mark and anything citing it), or keep both. Until you choose, the new fact can't be verified, alone or in bulk",
          "Check for similar facts looks through the facts you saved before, so repeats from earlier imports can be cleaned up the same way. Answers and stories citing a fact you drop move to the one you keep",
        ],
      },
      {
        area: "Imports",
        items: [
          "Transcript review lists up to three bank questions worded like each new one, with how alike they are: merge into one or keep it new",
          "The playbook review lists look-alike bank questions to file an answer under, shows which proof points are like your facts, lets you keep yours, use the new one or keep both for a lesson like one you have, and says when an answer upgrade would replace the one a question has. Every item can be left out on its own",
        ],
      },
    ],
  },
  {
    version: "0.33.0",
    date: "2026-12-13",
    summary: "Attach a sheet to a specific interview from anywhere.",
    groups: [
      {
        area: "Cheat sheets",
        items: [
          "Attaching from the Cheat sheets page: after you pick a job, you can pick one of its interviews too",
          "A sheet you already attached to a job can be moved onto one of its interviews (Make it an interview's sheet)",
          "If that interview already has a sheet, the new one replaces it and you can undo once; the interview lists say which ones already have a sheet",
        ],
      },
    ],
  },
  {
    version: "0.32.0",
    date: "2026-12-13",
    summary: "Tag where questions were asked, many at once: job, round and interviewer.",
    groups: [
      {
        area: "Questions",
        items: [
          "Tag selected now sets where questions were asked: pick a company to narrow the jobs, then the job, the round (that job's interviews, numbered as on its page) and who asked. Add keeps what each question already has; Replace makes it the only place it was asked",
          "Asked by shows each interviewer's title and part in the process, such as VP Sales · Hiring manager. Someone new can be added with their title from the same panel",
          "Questions tagged to an interview show in that interview's recap on the job page",
        ],
      },
    ],
  },
  {
    version: "0.31.0",
    date: "2026-12-13",
    summary: "A fuller Question bank: company, job and round columns, tagging many questions at once, and sorting on every list table.",
    groups: [
      {
        area: "Questions",
        items: [
          "The Question bank shows Company, Job and Round columns. Job links to the job page; Round is the interview the question came from, numbered as on that job's Interviews table",
          "Tick questions, or Select all for what the filters show, then Tag selected to set a theme, add, remove or replace Asked in rounds, or change the type, with a confirm step",
        ],
      },
      {
        area: "Everywhere",
        items: [
          "Click a column header to sort a list table: Questions, Jobs, Home's Your jobs, Cheat sheets, Sources, Company research, Practice and mock sessions, Progress, Grading, Targeting, a job's history and each interview's questions. Click again to reverse, a third time for the usual order",
        ],
      },
    ],
  },
  {
    version: "0.30.0",
    date: "2026-12-13",
    summary: "Attach cheat sheets you already have, to a job or a company.",
    groups: [
      {
        area: "Cheat sheets",
        items: [
          "Attach a sheet you already have (from an earlier meeting, or one you built yourself) from a job's Cheat sheets card or from the Cheat sheets page: upload .html, .pdf, .md, .txt or .json, or paste the text",
          "Tie it to a job, to a company with no job, or to one of the job's interviews. You can change the name, date and what it's tied to later",
          "It opens in the same one-page layout as your other sheets, with print, edit and undo, and lines not backed by a verified fact or a source are marked to check",
          "The file itself is kept, encrypted, and shown as it was under Original file. HTML shows with its scripts switched off",
          "A file imported for an interview's sheet is kept the same way",
        ],
      },
    ],
  },
  {
    version: "0.29.0",
    date: "2026-12-13",
    summary: "More from your playbook: proof points, answer upgrades and lessons, fact linking, a practice timer and a random question.",
    groups: [
      {
        area: "Library",
        items: [
          "Importing a playbook also offers its proof points (added to your Profile as unverified facts, skipping ones you already have), its answer upgrades and its lessons learned, each with a box to untick",
          "Link my facts: after a playbook import, Claude reads each imported answer and links every sentence it can to one of your verified facts. Your wording never changes, and anything it can't back stays a gap",
          "When you import a newer copy of the playbook, you can keep your library answers as they are and only add the extras",
        ],
      },
      {
        area: "Practice",
        items: [
          "Answer upgrades: what happened when a question cost you, and the stronger answer, shown in Practice, in the Drill once you reveal your answer, and on the answer's page",
          "The recording clock turns amber at 60 seconds and red at 90. Change both in Settings, Practice timer. Applies to Mock interviews too",
          "Random question on the Question bank: practice one question from the list you are looking at, never practiced first, then ones due for review",
        ],
      },
      {
        area: "Question bank",
        items: [
          "Any question can now have a theme and the rounds it came up in, whether it came from a transcript, a playbook or a cheat sheet: open \"Add a theme and rounds\" under the question",
          "Themes you have used are offered as you type; common rounds are offered as boxes to tick, and any you type are added to the list",
        ],
      },
      {
        area: "Jobs",
        items: ["Lessons learned: one list for all jobs, under Prepare, shown on every job page while you prepare. Add, edit or delete them any time"],
      },
    ],
  },
  {
    version: "0.28.0",
    date: "2026-12-13",
    summary: "Cheat sheets get their own page, and every job lists its sheets.",
    groups: [
      {
        area: "Cheat sheets",
        items: [
          "New Cheat sheets page under Prepare: every sheet across your jobs, plus the upcoming interviews that don't have one yet",
          "Each job page has a Cheat sheets card with one line per interview: open its sheet or build one",
          "Upcoming interviews in the Interviews table now link straight to Build cheat sheet or Cheat sheet ready",
        ],
      },
    ],
  },
  {
    version: "0.27.0",
    date: "2026-12-13",
    summary: "Back up everything, restore on another computer, and export your questions and answers.",
    groups: [
      {
        area: "Settings",
        items: [
          "Backup and export: a new Settings section",
          "Download backup: one file with your whole install (jobs, questions, answers, facts, scores, documents, recordings, Claude and calendar settings). It stays encrypted and opens only with your passphrase or recovery key",
          "Restore from a backup: on a new computer, choose Restore from a backup on the setup screen. On an install that already has data, restore from Settings; you type REPLACE to confirm and the old data is moved aside, not deleted",
          "Backups from an older app version are updated as they are restored; a backup from a newer version asks you to update the app first",
          "Export questions and answers as Markdown, CSV or JSON, with your best answers and, if you like, your practice answers and scores. This file is not encrypted, so the app asks you to confirm first",
        ],
      },
    ],
  },
  {
    version: "0.26.0",
    date: "2026-12-13",
    summary: "Import an interview playbook saved as an HTML page, and filter the Question bank by theme and round.",
    groups: [
      {
        area: "Library",
        items: [
          "Seed the library now takes an interview playbook saved as an .html page. It is read on this computer, never sent to Claude, and goes straight to the review screen",
          "Each question brings its answer as a Classic draft, and its outcome-first version, where the playbook has one, as a Demo draft",
          "Nothing arrives linked to a verified fact, so every claim shows as a gap until you link one. \"[Your detail: …]\" and \"[Tailor: …]\" placeholders show as gaps that say what to fill in",
          "Importing a newer copy of the playbook matches the questions you already have instead of adding them again, and never replaces a verified answer unless you tick it",
        ],
      },
      {
        area: "Question bank",
        items: [
          "New filters: Theme (the playbook's sections), Asked in (the kind of round), Needs my detail and Tailor per company",
          "Search now looks in your library answers as well as the questions",
          "Practice can be started for one theme or one kind of round, and shows the playbook's coaching notes for the question",
        ],
      },
    ],
  },
  {
    version: "0.25.0",
    date: "2026-12-13",
    summary: "A one-page cheat sheet for every interview, and interviewers' LinkedIn profiles.",
    groups: [
      {
        area: "Cheat sheets",
        items: [
          "Each interview on a job page has a cheat sheet: your 20-second intro, company snapshot and news, what they sell, terms, knockout risks, expected questions, questions to ask and industry basics, on one page that prints in landscape",
          "Three ways to make one, picked each time: Generate (Claude researches the web, then writes it), a prompt pack you paste into claude.ai and bring the reply back, or From what's in the app with no web search",
          "Claims about you rest on your verified facts. Anything else shows a gray \"fill in\" tag with what to add. Company figures without a source are left out of generated sheets, and marked on imported ones",
          "Import also takes cheat sheets you made before, as HTML, PDF, Markdown or text. HTML is read for its text only, never shown as a web page",
          "Research is reused for the same company for a week, so later rounds cost less. Edit any line, undo the last change, and print or save as PDF",
          "Save parts into the app: expected questions into your bank, answer outlines into the Library as drafts, questions to ask into the interview's notes, sourced company lines into its research notes",
        ],
      },
      {
        area: "Interviewers",
        items: [
          "Upload an interviewer's LinkedIn Save to PDF on the cheat sheet page. Email, phone and links are removed before Claude reads it, and only a short work-history summary is kept, never the PDF",
          "A PDF under another person's name is refused, and you can remove a profile at any time",
        ],
      },
    ],
  },
  {
    version: "0.24.0",
    date: "2026-12-12",
    summary: "Import from LinkedIn on the Profile page.",
    groups: [
      {
        area: "Profile",
        items: [
          "Import from LinkedIn: a button on the Profile page takes your LinkedIn data export ZIP or your profile PDF (Save to PDF), with steps for getting either file",
          "The ZIP is read on this computer and only its profile files are opened; messages, connections and ads data are skipped and never stored. Roles, degrees, certificates, skills and languages become one fact each",
          "Job descriptions and your About section are split into facts by Claude if you tick the box, or line by line without it. The PDF is read by Claude with email, phone and links removed first",
          "Imported facts arrive unverified, and facts already in your profile are skipped even when worded differently, so importing again does not double anything",
          "Recommendations you have received are kept as quotes with the author's name, as a new Recommendation fact type, never as claims in your own voice",
          "Delete selected: tick facts you don't want and delete them together, with a confirm step",
          "The CV upload now takes CVs only; LinkedIn files go through Import from LinkedIn",
        ],
      },
    ],
  },
  {
    version: "0.23.0",
    date: "2026-12-12",
    summary: "This week on Home, and an icon and color for each company.",
    groups: [
      {
        area: "Home",
        items: [
          "This week, on the left of the banner: interviews in the next seven days across all your jobs, with how much prep is done, plus what to catch up on: overdue prep, debriefs not written and thank-yous not drafted",
          "Next week, under it: the dates of your interviews, one chip per day",
          "The Setup card lists only the steps still to do, and goes away once setup is complete. The full list stays in Prepare > Guide",
        ],
      },
      {
        area: "Jobs",
        items: [
          "Pick an icon for the space a company is in (software, healthcare, finance and more) and a color when you add a job, in the Add job dialog, or later under Edit details on the job page",
          "Company icons show in This week, Next week, the calendar (each interview day takes the company's color), Your jobs and the job page",
        ],
      },
    ],
  },
  {
    version: "0.22.2",
    date: "2026-12-12",
    summary: "Company comes first in Your jobs on Home.",
    groups: [
      {
        area: "Home",
        items: ["Your jobs: Company is now the first column. The job's title links to its page, with Onsite, Remote or Hybrid under it"],
      },
    ],
  },
  {
    version: "0.22.1",
    date: "2026-12-12",
    summary: "Home card icons, and rounds counted from your transcripts.",
    groups: [
      {
        area: "Home",
        items: [
          "Every card on Home has an icon to the left of its title, like the job page",
          "Your jobs: Rounds now also counts rounds found in the job's transcripts and notes, shown as \"1 from a transcript\" under the number. A transcript attached to an interview, or dated the same day as one, is not counted twice",
        ],
      },
      {
        area: "Jobs",
        items: ["The job page's Interviews card is now Rounds and uses the same count as Home"],
      },
    ],
  },
  {
    version: "0.22.0",
    date: "2026-12-11",
    summary: "Claude fills in your debrief from the interview's transcript.",
    groups: [
      {
        area: "Jobs",
        items: [
          "Fill in from the transcript: Claude reads the interview's transcript and fills in What they asked and what you discussed as a short synopsis, one line per topic, plus any next steps they mentioned. Check it and save the debrief",
          "Interviews table: each interview is numbered and collapsed; open one to see its transcript, questions, debrief and edit options",
          "Sort the Interviews table by any column (number, when, interview, interviewers, status)",
          "Transcript and questions start collapsed inside an interview; click to open",
        ],
      },
    ],
  },
  {
    version: "0.21.0",
    date: "2026-12-11",
    summary: "Each job keeps an audit trail of what changed and what you did.",
    groups: [
      {
        area: "Jobs",
        items: [
          "The job calendar now also shows what you did: prep steps ticked, transcripts attached, questions saved, best answers drafted, interviews added, edited or moved by a calendar invite",
          "Full audit: every entry for the job with filters (interviews, meetings, stage and outcome, activity), and Export CSV",
          "Only meetings can be removed from the calendar, and removing one is noted in the audit",
        ],
      },
    ],
  },
  {
    version: "0.20.0",
    date: "2026-12-11",
    summary: "The job page is the centerpiece, and Home lists the jobs you are going for.",
    groups: [
      {
        area: "Home",
        items: ["Your jobs: every open job with its stage, next interview and last interview"],
      },
      {
        area: "Jobs",
        items: [
          "Metric cards at the top of each job: next interview, interviews, prep done, questions asked and your practice score for the job",
          "Interviews are a table, one row per round",
          "Each interviewer has a role (Recruiter, Hiring manager, Cross-functional leader, Peer, Direct report); type a new role and it is offered on every job",
          "Three columns: Status and the prep checklist on the left; About this job, Interviews and Documents in the middle; links, What Claude sees and a job calendar on the right",
          "About this job, Documents and What Claude sees start collapsed; every card has an icon beside its title",
          "The job calendar shows interviews, other meetings you add, and the days the stage or outcome changed",
        ],
      },
      {
        area: "Interview transcripts",
        items: [
          "Attach a transcript or your notes to each interview; questions are extracted and reviewed as before, then listed on that interview with who asked them, their role and your answer",
          "Draft best answers for that interview's questions, from your verified facts only, saved as drafts in the Library",
          "Suggest prep questions for the next round; tick the ones to add to your bank for this job",
        ],
      },
    ],
  },
  {
    version: "0.19.0",
    date: "2026-12-11",
    summary: "The job is the center: pick the job wherever you add something, and add a job without an interview date.",
    groups: [
      {
        area: "Jobs",
        items: [
          "Import (transcripts, notes and recordings), Targeting and Company research now ask which job it is for; picking the job sets its company too",
          "An Add job button sits beside every job picker and keeps what you already entered on the page",
          "Adding a job no longer asks for the interview date; add interviews on the job's page as they are booked",
          "New job details: work arrangement (Onsite, Remote, Hybrid), company link, role link, About the job, and What's in it for me",
        ],
      },
      {
        area: "Calendar",
        items: ["Add an interview under the Home calendar asks which job it is for, or lets you add the job first"],
      },
      {
        area: "Claude",
        items: [
          "About the job and the work arrangement can go in the job's What Claude sees brief (you can turn them off); What's in it for me is never sent",
        ],
      },
    ],
  },
  {
    version: "0.18.2",
    date: "2026-12-11",
    summary: "Calendar invites fill in people listed only by email address.",
    groups: [
      {
        area: "Calendar",
        items: [
          "Invitees listed only by email address (common in Google Calendar feeds) now fill in the interviewers, as \"Jane Doe\" from jane.doe@…",
          "Rooms, group calendars and no-reply senders are left out",
        ],
      },
    ],
  },
  {
    version: "0.18.1",
    date: "2026-12-11",
    summary: "Calendar invites also shows the past four weeks.",
    groups: [
      {
        area: "Calendar",
        items: ["Calendar invites now lists interviews from the past four weeks under Earlier, so you can add ones that already happened"],
      },
    ],
  },
  {
    version: "0.18.0",
    date: "2026-12-11",
    summary: "Add interviews straight from your Google or Outlook calendar.",
    groups: [
      {
        area: "Calendar",
        items: [
          "Connect a Google or Outlook calendar in Settings, Calendars by pasting its private link; the steps for each are on that page",
          "Calendar invites lists upcoming events that look like interviews and suggests the job for each; nothing is added until you pick the job",
          "Invitees fill in the interviewers, the time is shown in your local time, and a Zoom, Teams or Meet link becomes a Join meeting link",
          "If an invite moves, the interview moves with it and is flagged; a cancelled or vanished invite is flagged and kept for you to decide",
          "The calendar link is stored encrypted, calendars are read only on unlock and Refresh, and nothing from your calendar is sent to Claude",
        ],
      },
      {
        area: "Guide",
        items: ["A new optional setup step: connect your calendar"],
      },
    ],
  },
  {
    version: "0.17.0",
    date: "2026-12-11",
    summary: "Prep countdowns, debriefs with thank-you drafts, and a per-job brief for Claude.",
    groups: [
      {
        area: "Jobs",
        items: [
          "A prep countdown for the next interview, with dated steps; some tick themselves as you do them, and you can add your own",
          "A debrief after each interview, which can also send what they asked to your sources for question extraction",
          "Thank-you note drafts, one per interviewer, written from your debrief for you to edit and send yourself",
        ],
      },
      {
        area: "Claude",
        items: [
          "What Claude sees: a short brief per job, marked line by line with where it came from, that you can read, trim and add notes to",
          "Suggested answers, mock interview follow-ups and debriefs use the selected job's brief; claims about you still cite only your verified facts",
        ],
      },
    ],
  },
  {
    version: "0.16.0",
    date: "2026-12-11",
    summary: "Jobs and an interview calendar: start each job from its interview date.",
    groups: [
      {
        area: "Jobs",
        items: [
          "Add a job from its interview date: company, role title, interviewer, pay, job description and the cover letter you sent",
          "Each job has its own page with every interview round, its documents, and links to its questions, transcripts, targeting, research and mock interviews",
          "Track each job's stage (Applied, Screen, Onsite, Offer, Closed) and outcome; the Jobs page keeps your history",
          "Pay, cover letters and other job files are encrypted on this computer and never sent to Claude",
        ],
      },
      {
        area: "Home",
        items: ["A calendar at the top right shows your interview dates and the next interviews coming up"],
      },
      {
        area: "Guide",
        items: ["The working order now starts with adding the job and its interview date"],
      },
    ],
  },
  {
    version: "0.15.1",
    date: "2026-12-11",
    summary: "A cleaner header and pages that use the whole window.",
    groups: [
      {
        area: "Layout",
        items: [
          "Pages now stretch to the width of the browser window, lined up on the left",
          "Simpler header bar without the circuit lines; the home banner keeps them",
          "Larger CallbackIQ name, with the version in small text at its lower right",
        ],
      },
    ],
  },
  {
    version: "0.15.0",
    date: "2026-12-11",
    summary: "The first numbered version. Everything built so far, in one place.",
    groups: [
      {
        area: "Security",
        items: [
          "Passphrase unlock on startup, with a one-time recovery key",
          "Database and files encrypted at rest; the app locks itself after 30 idle minutes",
          "Claude API key stored in the encrypted vault from Settings",
        ],
      },
      {
        area: "Prepare",
        items: [
          "Import transcripts and notes as Markdown, text, Word or PDF, then review the extracted questions",
          "Import recorded interviews and transcribe them on your machine",
          "Profile facts from your CV and LinkedIn export, grouped by type, with bulk verify",
          "Job-description targeting that maps each role to the competencies it asks for",
          "Company research briefs for the companies you are meeting",
        ],
      },
      {
        area: "Practice",
        items: [
          "Question bank tagged by role and interviewer, with search and filters",
          "Practice out loud: answer by voice or typing and get rubric-based feedback straight away",
          "Two methodologies side by side: Classic (STAR) and Demo of you",
          "Mock interviews with follow-up questions and a debrief",
          "Best-answer library seeded from your playbook, with flashcard drills",
          "Local speech models: Parakeet, Whisper or Qwen3-ASR, picked automatically or by you",
        ],
      },
      {
        area: "Insights",
        items: [
          "Progress: score and delivery trends over time",
          "Story map: which of your stories cover which competency",
          "Grading screen to grade answers yourself and check the scorer agrees",
        ],
      },
      {
        area: "Look and feel",
        items: [
          "Navy header with grouped menus and an animated circuit graphic",
          "Light and dark mode, Plus Jakarta Sans throughout",
          "This version badge: click it to see what each version added",
        ],
      },
    ],
  },
];

const SEMVER = /^\d+\.\d+\.\d+$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The highest minor number. A feature release after x.99.y is (x+1).0.0, never x.100.0,
 * so v0.99.0 is followed by v1.0.0 (project rule, Dec 2026).
 */
export const MAX_MINOR = 99;

/** The version a new release takes after `current`: a patch, a feature (minor) or a major. */
export function nextVersion(current: string, kind: "patch" | "minor" | "major"): string {
  if (!SEMVER.test(current)) throw new Error(`"${current}" is not MAJOR.MINOR.PATCH.`);
  const [major = 0, minor = 0, patch = 0] = current.split(".").map(Number);
  if (kind === "patch") return `${major}.${minor}.${patch + 1}`;
  if (kind === "major" || minor >= MAX_MINOR) return `${major + 1}.0.0`;
  return `${major}.${minor + 1}.0`;
}

function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/**
 * Problems with a release list: bad version or date formats, empty groups,
 * duplicate versions, or entries out of order (newest must come first).
 * Returns an empty array when the list is valid.
 */
export function releaseProblems(releases: readonly Release[]): string[] {
  const problems: string[] = [];
  if (releases.length === 0) problems.push("There must be at least one release.");
  const seen = new Set<string>();
  releases.forEach((r, i) => {
    if (!SEMVER.test(r.version)) problems.push(`Release ${i}: version "${r.version}" is not MAJOR.MINOR.PATCH.`);
    if (!ISO_DATE.test(r.date) || Number.isNaN(Date.parse(r.date)))
      problems.push(`Release ${r.version}: date "${r.date}" is not YYYY-MM-DD.`);
    if (SEMVER.test(r.version) && Number(r.version.split(".")[1]) > MAX_MINOR)
      problems.push(`Release ${r.version}: minor is above ${MAX_MINOR}; after x.${MAX_MINOR}.y the next feature release is the next major (x+1).0.0.`);
    if (seen.has(r.version)) problems.push(`Release ${r.version} is listed twice.`);
    seen.add(r.version);
    if (r.summary.trim() === "") problems.push(`Release ${r.version} has no summary.`);
    if (r.groups.length === 0) problems.push(`Release ${r.version} has no features.`);
    for (const g of r.groups) {
      if (g.area.trim() === "" || g.items.length === 0 || g.items.some((t) => t.trim() === ""))
        problems.push(`Release ${r.version}: group "${g.area}" is empty or has a blank line.`);
    }
    const next = releases[i + 1];
    if (next && SEMVER.test(r.version) && SEMVER.test(next.version) && compareVersions(r.version, next.version) <= 0)
      problems.push(`Release ${r.version} must be newer than ${next.version}, which follows it.`);
  });
  return problems;
}

/** The version the app is running, from the newest release entry. */
export const APP_VERSION: string = RELEASES[0]?.version ?? "0.0.0";

/** How many versions the "What's new" card lists. */
export const WHATS_NEW_LIMIT = 10;

/** The newest releases, for the "What's new" card. RELEASES itself keeps the full history. */
export function recentReleases(releases: readonly Release[] = RELEASES): readonly Release[] {
  return releases.slice(0, WHATS_NEW_LIMIT);
}

/** "Dec 11, 2026" for a YYYY-MM-DD date, fixed to UTC so server and browser agree. */
export function formatReleaseDate(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}
