import { z } from "zod";

/*
 * The in-app guide (/guide): the recommended order of setup and use, with
 * each step's state worked out from what is already in the vault. Kept free of
 * database code so it is easy to test; the page builds the snapshot.
 * docs/GUIDE.md is the full reference and follows the same order.
 */

/** Counts the guide needs. Anything unknown (vault locked) is null. */
export const guideSnapshotSchema = z.object({
  unlocked: z.boolean(),
  /** What answers the AI tasks: a Claude key, only other services or local models, or nothing yet. */
  ai: z.enum(["none", "claude", "other"]),
  speechModel: z.string().nullable(),
  calendars: z.number().int().nonnegative(),
  jobs: z.number().int().nonnegative(),
  upcomingInterviews: z.number().int().nonnegative(),
  pastInterviews: z.number().int().nonnegative(),
  debriefedInterviews: z.number().int().nonnegative(),
  sources: z.number().int().nonnegative(),
  sourcesWaiting: z.number().int().nonnegative(),
  questions: z.number().int().nonnegative(),
  facts: z.number().int().nonnegative(),
  verifiedFacts: z.number().int().nonnegative(),
  analyzedRoles: z.number().int().nonnegative(),
  briefs: z.number().int().nonnegative(),
  scoredAnswers: z.boolean(),
  libraryAnswers: z.number().int().nonnegative(),
  verifiedLibraryAnswers: z.number().int().nonnegative(),
  finishedMocks: z.number().int().nonnegative(),
  calibrationPassed: z.boolean(),
});

export type GuideSnapshot = z.infer<typeof guideSnapshotSchema>;

/** done: finished; todo: not started; warn: started but needs attention; optional: nice to have; anytime: no end state. */
export type StepState = "done" | "todo" | "warn" | "optional" | "anytime";

export interface GuideStep {
  id: string;
  section: "setup" | "use";
  /** Use steps only: the part of the loop (Prepare, Practice, Prove) the guide groups it under. */
  p?: "prepare" | "practice" | "prove";
  title: string;
  /** A one- or two-word label for the path across the top of the guide. */
  short: string;
  /** What finishing the step turns on, in one line. */
  unlocks: string;
  /** What the step needs first, when that is not obvious from the order. */
  needs?: string;
  href: string;
  action: string;
  what: string;
  tips: readonly string[];
}

export interface GuideStepView extends GuideStep {
  state: StepState;
  /** What is true now, for example "12 of 20 facts verified". */
  status: string | null;
}

export const GUIDE_STEPS: readonly GuideStep[] = [
  {
    id: "vault",
    section: "setup",
    title: "Create the vault",
    short: "Vault",
    unlocks: "Everything: the app stays locked until the vault exists.",
    href: "/setup",
    action: "Set up the vault",
    what: "Choose a passphrase of at least 12 characters and store the recovery key it shows once, somewhere off this computer.",
    tips: [
      "The recovery key is the only way back in if you forget the passphrase.",
      "The app locks after 30 minutes idle and on every restart. Lock in the header locks it now.",
      "Your data lives only on this computer. Under Settings, Backup and export, turn on Automatic backups and pick a folder on another drive, or one a cloud service syncs.",
    ],
  },
  {
    id: "claude",
    section: "setup",
    title: "Connect an AI service",
    short: "AI model",
    unlocks: "Scoring, question extraction, job analysis, briefs and cheat sheets.",
    href: "/settings",
    action: "Open AI models",
    what: "Pick one: a Claude API key, a key for another online service (OpenAI, Google Gemini, xAI Grok, Groq, OpenRouter), or a free model on this computer with Ollama or LM Studio. Keys are checked, then stored encrypted in the vault.",
    tips: [
      "Claude is the default. For any other service or a model on this computer, add it under Other AI services, then pick it under Model for each task.",
      "You can mix them: one service as the default and another for a single task.",
      "Company research and cheat sheet research search the web, so they need an online service that can search, not a model on this computer.",
      "Within Claude: Opus 5.5 gives the best feedback for the price, Sonnet 5.5 is cheaper for everyday practice, and Fable 5.2 is the most capable and costs most.",
      "Set a monthly spend limit with your AI service before you start.",
    ],
  },
  {
    id: "speech",
    section: "setup",
    title: "Choose a speech model",
    short: "Speech",
    unlocks: "Answers transcribed on this computer, so no audio goes to Google.",
    href: "/settings/speech",
    action: "Open speech settings",
    what: "Press Download beside Parakeet Unified English (recommended, about 700 MB), then leave the choice on Automatic. If you use the Handy dictation app, its models are found and reused.",
    tips: [
      "Check it once from the app folder: npm run speech:smoke -- --audio <a recording of you>.",
      "Without a model, the browser's live captions are used, and Chrome sends that audio to Google.",
    ],
  },
  {
    id: "calendar",
    section: "setup",
    title: "Connect your calendar (optional)",
    short: "Calendar",
    unlocks: "Interview invites on Home, and rounds booked from an invite.",
    href: "/settings/calendars",
    action: "Open calendar settings",
    what: "Paste the private link (ICS) of the Google or Outlook calendar your interview invites land in. CallbackIQ lists the events that look like interviews, and you choose the job each one belongs to.",
    tips: [
      "Google: Settings, your calendar, Integrate calendar, Secret address in iCal format. Outlook on the web: Settings, Calendar, Shared calendars, Publish a calendar with Can view all details, then the ICS link.",
      "The link works like a password: it is stored encrypted, and nothing from your calendar is sent to an AI service.",
      "Feeds can lag by hours, so a just-booked interview may need adding by hand.",
    ],
  },
  {
    id: "job",
    section: "use",
    p: "prepare",
    title: "Add the job, then its interviews",
    short: "Job",
    unlocks: "The job page, its prep steps and the What the AI sees brief.",
    href: "/jobs/new",
    action: "Add a job",
    what: "Add each job first: company, role title, links to the company and the posting, onsite, remote or hybrid, pay, what the job is about and what is in it for you, plus the job description and the cover letter you sent. Then add its interviews on the job's page (or the Add an interview button at the top of Home). Everything you import or create for that job collects on its page.",
    tips: [
      "Wherever you add something (a transcript, notes, a recording, a job description, research), pick the job it is for, or use Add job beside the picker without losing what you entered.",
      "Under Prep by round, a booked round shows its prep steps on a board with a column per day and a Do now line. Edit steps changes them, for one round or every round of that kind.",
      "Not applied yet? Add the job with the stage Saved, then press Check my CV on its page to compare your CV with the posting. That sends the CV's text to the AI; the page says exactly what goes.",
      "When a process stalls, pause the round or the whole job. It keeps everything and stops asking for prep until you resume.",
      "Give each interviewer a role (Recruiter, Hiring manager, Peer…); a role you type is offered on every job after that.",
      "Add each later round (hiring manager, panel, onsite) to the same job.",
      "Read and edit What the AI sees on the job's page: the short brief sent with that job's AI requests.",
    ],
  },
  {
    id: "import",
    section: "use",
    p: "prepare",
    title: "Import your interviews",
    short: "Import",
    unlocks: "Your question bank, tagged by company, round and interviewer.",
    href: "/import",
    action: "Import a transcript",
    what: "Upload or paste transcripts and notes (or a whole recording), extract the questions, then review them before they join your bank.",
    tips: [
      "Add company, role and interviewer: questions are tagged with them.",
      "Set each question's category during review; it decides which rubric scores it.",
      "Find anything again with Ctrl+K (Cmd+K on a Mac), or Search in the header: people, questions, notes and the words in a transcript. It needs no AI.",
    ],
  },
  {
    id: "profile",
    section: "use",
    p: "prepare",
    title: "Verify your profile facts",
    short: "Facts",
    unlocks: "Suggested answers that cite only facts you verified.",
    href: "/profile",
    action: "Open your profile",
    what: "Upload your CV and extract its facts, import from LinkedIn (data export ZIP or profile PDF), then verify them. Suggested answers may only cite verified facts.",
    tips: [
      "Edit a fact before you verify it if it is not quite right.",
      "Bulk verify a whole group once you have read it, or tick the ones you don't want and delete them together.",
      "LinkedIn ZIP: Me, Settings & Privacy, Data privacy, Get a copy of your data. It is read on this computer. Facts already in your profile word for word are skipped, and ones like a fact you have wait under Similar facts for you to decide.",
    ],
  },
  {
    id: "targeting",
    section: "use",
    p: "prepare",
    title: "Target a job",
    short: "Target",
    unlocks: "Predicted questions and a readiness score for the job.",
    needs: "A job description",
    href: "/jobs?tab=fit",
    action: "Add a job description",
    what: "Analyze a job description to get the competencies it tests, how relevant each question is, and up to ten predicted questions.",
    tips: [
      "Jobs › Job Fit lists every job with its readiness. Click a job's readiness on Job Pipeline to open it there.",
      "Switch between Readiness, Side by side (the posting with the AI's evidence marked) and Matrix; the app remembers your pick.",
      "Start targeted practice from the job in Job Fit to drill only what that job asks about.",
    ],
  },
  {
    id: "research",
    section: "use",
    p: "prepare",
    title: "Research the company",
    short: "Research",
    unlocks: "A company brief and one-page cheat sheets for each interview.",
    needs: "An AI model",
    href: "/companies",
    action: "Write a brief",
    what: "The online AI service you picked writes a brief with up to 5 web searches, lists every source and fills the empty About details. Only the company name, role title and any topics or phrase you pick are sent.",
    tips: [
      "Check anything important against its sources.",
      "Fill details looks up only the About card's details. Hover over any AI button to see when it last ran.",
      "Use Dig deeper to research topics such as competitors or layoffs, or a phrase of your own, and Search this brief to find a word.",
      "Got a candidate guide from the company? Add it to the Interview pack on its company page; AI Assessment pulls out the stages, what they look for and how to prepare.",
      "Your own notes on the company stay encrypted and are never sent.",
      "Build a one-page cheat sheet for each interview from the job's page, or attach one you already have. All sheets are under Interviews, Cheat sheets.",
      "A sheet too long for one page opens as your file. Open it in a browser tab to use its buttons and quizzes, or press Shorten to one page to have the AI make a version you can edit and print.",
      "Keep the questions you ask them back under Interviews, Questions to ask; the interview page suggests the ones that fit.",
    ],
  },
  {
    id: "library",
    section: "use",
    p: "prepare",
    title: "Write your best answers",
    short: "Best answers",
    unlocks: "The flashcard drill and verified best answers.",
    needs: "Verified facts",
    href: "/library",
    action: "Open the library",
    what: "Write your answer to each question, or save a scored one as your best, tie each claim to a verified fact and mark it verified. Practice, Drill then rehearses them as flashcards.",
    tips: ["Open an answer to see what is missing and fix each point in place.", "Clean up my answer and Write the best answer use the AI, and you compare before anything is replaced.", "Seed from a document brings in answers you already wrote.", "Answers citing a fact you change are flagged Needs re-check."],
  },
  {
    id: "insights",
    section: "use",
    p: "prepare",
    title: "Check your story coverage",
    short: "Coverage",
    unlocks: "The weakest story to fix before the real interview.",
    needs: "Best answers",
    href: "/stories",
    action: "Open the story map",
    what: "Questions, Stories keeps your stories: one real event each, as Situation, Task, Action and Result. Link the best answers that tell each one, or have the AI draft stories from your longer answers. Calibrate, Story map then shows which competencies your stories cover. Fill the gaps before you practice.",
    tips: ["Short or opinion answers stay answers; only stories show on the map.", "Fix the weakest story before a real interview."],
  },
  {
    id: "calibrate",
    section: "use",
    p: "prepare",
    title: "Calibrate the scorer",
    short: "Check scores",
    unlocks: "Fast scores on every answer, and removes the Uncalibrated label once the check passes.",
    needs: "10 answers you graded blind",
    href: "/grading/review",
    action: "Open Scoring",
    what: "Calibrate, Scoring has three tabs, in order. Rubrics shows how each answer type is scored. On Review scores, press Score all so the AI scores your imported answers, then agree with each score or change it. Keep a few answers aside: on Check the scorer, grade at least 10 blind (before seeing the AI's score), 5 per question type, and run the agreement check. Only blind grades count; until a type's check passes, its scores are labeled Uncalibrated.",
    tips: [
      "Reviewed answers drop out of the blind list, so leave about 5 per type unreviewed.",
      "Classic and Outcome first are graded and checked separately.",
      "Changing the model means running the check again.",
      "Calibrate, Scoring opens on the rubrics; Make my version lets you reword or reweight one, and it starts uncalibrated.",
      "With few answers the result is rough: the page shows the likely range.",
    ],
  },
  {
    id: "practice",
    section: "use",
    p: "practice",
    title: "Practice out loud",
    short: "Practice",
    unlocks: "Scores, delivery figures and a suggested answer.",
    needs: "An AI model",
    href: "/practice",
    action: "Start practicing",
    what: "Answer aloud under Classic (STAR) or Outcome first. You get a 0 to 100 score, delivery figures, Good, Bad and Ugly feedback, and a suggested answer.",
    tips: ["Space starts and stops recording.", "Fix the transcript before scoring if the model misheard you."],
  },
  {
    id: "mock",
    section: "use",
    p: "practice",
    title: "Run a mock interview",
    short: "Mock",
    unlocks: "One score and a debrief across a realistic interview.",
    needs: "3 questions for the role",
    href: "/mock",
    action: "Start a mock interview",
    what: "Five to eight questions in a realistic order, then one score and a debrief. You pick the interviewer: Questions only, Standard, Probing (pushes back) or Tough (also cuts in when you ramble).",
    tips: [
      "Settings, Speech has a free natural voice (129 MB) that reads the questions on this computer.",
      "Needs at least three questions in your bank for the role you pick.",
      "To rehearse one coming round, press Run a full mock of this round under Prep by round: its parts run in order, each with a clock.",
    ],
  },
  {
    id: "progress",
    section: "use",
    p: "practice",
    title: "Watch your progress",
    short: "Progress",
    unlocks: "Weekly score and delivery trends.",
    needs: "Scored answers",
    href: "/progress",
    action: "Open Progress",
    what: "Practice, Progress shows weekly score and delivery trends across practice and mock interviews.",
    tips: [
      "Go back to the story map when a competency stays weak.",
      "Calibrate, Next round compares the interviews that led to another step with the ones that didn't. It says so when there are too few to tell.",
    ],
  },
  {
    id: "debrief",
    section: "use",
    p: "prove",
    title: "Debrief after each interview",
    short: "Debrief",
    unlocks: "Thank-you drafts, and next-round prep built on what happened.",
    needs: "An interview that has happened",
    href: "/jobs",
    action: "Open your jobs",
    what: "On the job's page, write what they asked, what went well and what to do better. The AI can then draft a thank-you note per interviewer for you to edit and send yourself.",
    tips: [
      "Tick the box to import what they asked as notes, then extract the questions into your bank.",
      "Debriefs feed the job's brief, so the next round's feedback and mock interviews build on them.",
      "Every note is listed under Interviews, Thank-you notes. Copy it into your own mail and mark it sent; the app sends nothing.",
    ],
  },
  {
    id: "offer",
    section: "use",
    p: "prove",
    title: "Compare offers and negotiate",
    short: "Offers",
    unlocks: "Offers side by side, their deadlines, and practice for the pay conversation.",
    needs: "An offer",
    href: "/jobs/offers",
    action: "Open Offers",
    what: "Every job has an Offer tab: write down what they offer there. Offers compares the first year with your pay today, warns when a deadline comes before an interview you still have, and keeps what you will ask for and why. Practice negotiating lets you say it out loud first, on your own or with the AI as recruiter.",
    tips: [
      "Nothing about an offer goes to the AI unless you tick it for one practice. Your lowest and target numbers, and your pay today, are never sent.",
      "Totals are before tax, with no cost-of-living adjustment.",
      "When you answer, set the job's outcome so the offer comes off Home.",
    ],
  },
];

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Each step's state and a one-line status. With the vault locked, only the vault step is known. */
export function guideProgress(input: GuideSnapshot): GuideStepView[] {
  const s = guideSnapshotSchema.parse(input);
  const judge = (id: string): { state: StepState; status: string | null } => {
    if (!s.unlocked) return id === "vault" ? { state: "todo", status: "Locked or not set up yet" } : { state: "todo", status: null };
    switch (id) {
      case "vault":
        return { state: "done", status: "Unlocked" };
      case "claude":
        if (s.ai === "none") return { state: "todo", status: "No AI service yet" };
        return { state: "done", status: s.ai === "claude" ? "Claude key set" : "Using another AI service" };
      case "speech":
        return s.speechModel ? { state: "done", status: `Using ${s.speechModel}` } : { state: "warn", status: "Browser captions only" };
      case "calendar":
        return s.calendars > 0 ? { state: "done", status: `${plural(s.calendars, "calendar")} connected` } : { state: "optional", status: "Not connected" };
      case "job":
        if (s.jobs === 0) return { state: "todo", status: null };
        return {
          state: "done",
          status: s.upcomingInterviews
            ? `${plural(s.upcomingInterviews, "interview")} coming up`
            : `${plural(s.jobs, "job")}, no interview coming up`,
        };
      case "import":
        if (s.sources === 0) return { state: "todo", status: null };
        if (s.sourcesWaiting > 0) return { state: "warn", status: `${plural(s.sourcesWaiting, "source")} waiting for review` };
        return { state: "done", status: `${plural(s.questions, "question")} from ${plural(s.sources, "source")}` };
      case "profile":
        if (s.facts === 0) return { state: "todo", status: null };
        return {
          state: s.verifiedFacts === s.facts ? "done" : "warn",
          status: `${s.verifiedFacts} of ${plural(s.facts, "fact")} verified`,
        };
      case "targeting":
        return s.analyzedRoles > 0 ? { state: "done", status: `${plural(s.analyzedRoles, "role")} analyzed` } : { state: "todo", status: null };
      case "research":
        return s.briefs > 0 ? { state: "done", status: `${plural(s.briefs, "company", "companies")} researched` } : { state: "todo", status: null };
      case "practice":
        return s.scoredAnswers ? { state: "done", status: "Scored answers on record" } : { state: "todo", status: null };
      case "library":
        if (s.libraryAnswers === 0) return { state: "todo", status: null };
        return {
          state: s.verifiedLibraryAnswers > 0 ? "done" : "warn",
          status: `${s.verifiedLibraryAnswers} of ${plural(s.libraryAnswers, "answer")} verified`,
        };
      case "mock":
        return s.finishedMocks > 0 ? { state: "done", status: `${plural(s.finishedMocks, "mock interview")} debriefed` } : { state: "todo", status: null };
      case "debrief":
        if (s.pastInterviews === 0) return { state: "todo", status: null };
        return {
          state: s.debriefedInterviews >= s.pastInterviews ? "done" : "warn",
          status: `${s.debriefedInterviews} of ${plural(s.pastInterviews, "interview")} debriefed`,
        };
      case "insights":
      case "progress":
      case "offer":
        return { state: "anytime", status: null };
      case "calibrate":
        return s.calibrationPassed ? { state: "done", status: "Agreement check passed" } : { state: "optional", status: "Scores show as Uncalibrated" };
      default:
        return { state: "todo", status: null };
    }
  };
  return GUIDE_STEPS.map((step) => ({ ...step, ...judge(step.id) }));
}

/** The four parts of the guide, in order: the one-off setup, then the loop. */
export type GuidePhase = "setup" | "prepare" | "practice" | "prove";

export const GUIDE_PHASES: readonly GuidePhase[] = ["setup", "prepare", "practice", "prove"];

export function phaseOf(step: GuideStep): GuidePhase {
  return step.section === "setup" ? "setup" : (step.p ?? "prepare");
}

/** Optional and any-time steps have no end, so they never count toward done or left. */
export function isRequired(step: GuideStepView): boolean {
  return step.state !== "optional" && step.state !== "anytime";
}

export interface GuideCounts {
  required: number;
  done: number;
  warn: number;
  todo: number;
  optional: number;
}

export function guideCounts(steps: readonly GuideStepView[]): GuideCounts {
  const required = steps.filter(isRequired);
  return {
    required: required.length,
    done: required.filter((s) => s.state === "done").length,
    warn: steps.filter((s) => s.state === "warn").length,
    todo: steps.filter((s) => s.state === "todo").length,
    optional: steps.filter((s) => s.state === "optional").length,
  };
}

export interface PhaseProgress {
  phase: GuidePhase;
  steps: GuideStepView[];
  done: number;
  total: number;
}

export function phaseProgress(steps: readonly GuideStepView[]): PhaseProgress[] {
  return GUIDE_PHASES.map((phase) => {
    const inPhase = steps.filter((s) => phaseOf(s) === phase);
    const required = inPhase.filter(isRequired);
    return { phase, steps: inPhase, done: required.filter((s) => s.state === "done").length, total: required.length };
  });
}

/**
 * What to do next, in order: steps already started that need attention, then steps not started, each in guide
 * order. Optional and any-time steps are left out.
 */
export function nextSteps(steps: readonly GuideStepView[]): GuideStepView[] {
  const rank = (s: GuideStepView) => (s.state === "warn" ? 0 : 1);
  return steps
    .map((step, index) => ({ step, index }))
    .filter(({ step }) => step.state === "warn" || step.state === "todo")
    .sort((a, b) => rank(a.step) - rank(b.step) || a.index - b.index)
    .map(({ step }) => step);
}

/**
 * Home shows its Setup and progress row until every required step of Set up and Prepare is done. Practice and
 * Prove keep going for as long as you interview, so they never keep the row up on their own.
 */
export function homeSetupShown(steps: readonly GuideStepView[]): boolean {
  return steps.some((s) => (phaseOf(s) === "setup" || phaseOf(s) === "prepare") && isRequired(s) && s.state !== "done");
}

export const FULL_GUIDE_URL = "https://github.com/egarlepp/callbackiq/blob/main/docs/GUIDE.md";
