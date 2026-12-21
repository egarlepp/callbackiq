# Rubrics

Each file here is one built-in scoring rubric: how Claude scores a spoken practice answer to one type of
question under one methodology. The app loads every `*.json` file in this folder when it starts
(`src/lib/rubrics/index.ts` validates them; a file that fails validation stops the app).

## The twelve rubrics

Six question types, each under two methodologies: **Classic (STAR)**, the default, and **Outcome
first** (shown as "Demo of you" before v1.60.0). The file name is `<id>.v<version>.json`, and the id is the question type, with `_demo`
added for the Outcome first methodology (its key stays `demo`).

| Question type | Classic | Outcome first |
| --- | --- | --- |
| Behavioral ("Tell me about a time…") | `behavioral.v1.json` | `behavioral_demo.v1.json` |
| Situational ("What would you do if…") | `situational.v1.json` | `situational_demo.v1.json` |
| Technical | `technical.v1.json` | `technical_demo.v1.json` |
| Motivation ("Why this role / company?") | `motivation.v1.json` | `motivation_demo.v1.json` |
| Curveball | `curveball.v1.json` | `curveball_demo.v1.json` |
| Closing ("Any questions for us?") | `closing.v1.json` | `closing_demo.v1.json` |

### Dimensions and weights

| Rubric | Dimensions (weight) |
| --- | --- |
| behavioral | relevance .15, structure .20, specificity .20, impact .20, role fit .15, delivery .10 |
| behavioral_demo | relevance .15, headline .20, specificity .20, impact .15, engagement .10, role fit .10, delivery .10 |
| situational | relevance .15, judgment .25, stakeholders .20, structure .15, role fit .15, delivery .10 |
| situational_demo | relevance .15, judgment .25, stakeholders .15, headline .15, engagement .10, role fit .10, delivery .10 |
| technical | relevance .10, accuracy .25, depth .20, trade-offs .20, structure .15, delivery .10 |
| technical_demo | relevance .10, accuracy .25, depth .15, trade-offs .15, headline .10, owns the gap .15, delivery .10 |
| motivation | relevance .15, company specificity .30, role fit .25, authenticity .15, delivery .15 |
| motivation_demo | relevance .15, company specificity .25, role fit .20, authenticity .15, headline .10, delivery .15 |
| curveball | relevance .20, composure .25, reasoning .30, structure .10, delivery .15 |
| curveball_demo | relevance .15, composure .20, owns the gap .20, reasoning .30, delivery .15 |
| closing | relevance .25, question quality .35, role fit .25, delivery .15 |
| closing_demo | relevance .15, callback .30, proof link .25, fit statement .15, delivery .15 |

### Delivery targets

| Rubric | Answer length | Pace (words/min) | Fillers per minute, at most |
| --- | --- | --- | --- |
| behavioral / _demo | 90–150 s / 60–120 s | 130–170 | 3 |
| situational / _demo | 60–150 s / 45–120 s | 130–170 | 3 |
| technical / _demo | 60–240 s / 60–180 s | 120–170 | 3 |
| motivation / _demo | 45–120 s / 45–90 s | 130–170 | 3 |
| curveball / _demo | 30–120 s / 30–90 s | 120–170 | 4 |
| closing / _demo | 20–90 s / 20–60 s | 130–170 | 3 |

The targets are shown beside your figures on a practice attempt and shaded on Practice, Progress. Pace, fillers and length are measured on this
computer from the transcript and the recording.

With every answer the scorer also gets one line of **Delivery facts** counted in code
(`scorerCountsLine` in `src/lib/text/delivery-facts.ts`): words, filler words by word, hedges,
words before the answer starts, figures, and "I" vs "we", with a note that a written transcript may
leave out um and uh. It always uses the default word lists, so a user's own lists never move a score.

## How an answer is scored

1. Claude reads the question, your transcript and the rubric, and gives each dimension a score
   from 1 to 5 with a reason. The anchors in the file say what a 1, a 3 and a 5 look like.
2. The overall score is `round(100 × Σ weight × (score − 1) / 4)`: all 1s is 0, all 5s is 100.
3. Each dimension lands in a feedback bucket: **Good** (4–5), **Bad** (2–3) or **Ugly** (1).
4. **Red flags** (for example, blaming others or sharing confidential information) are reported in
   the Ugly notes when Claude finds them in the answer, whatever the scores.

The newest version of a rubric scores new answers. Re-scoring an older attempt (for example in the
agreement check) uses the version it was first scored under, so old and new scores never mix.

## Calibration: the agreement check

Scores carry an **Uncalibrated** label until the scorer is shown to agree with you
(**Calibrate, Scoring, Check the scorer**). The rules (`src/lib/services/grading.ts`):

- You grade your own answers 1–5 on at least 2 dimensions each, **blind**: before you see
  Claude's score. The check needs **10 blind grades** of the methodology to run at all.
- Only blind grades count. Answers you reviewed on **Review scores** drop out of the grading list,
  and a grade made after Claude's score was shown (a regrade after the comparison, or grading an
  answer you already reviewed) is kept but left out of the check. Your reviews of Claude's scores
  are stored separately (`score_reviews`) and never count as grades.
- An answer agrees when every **gate dimension** you graded is within one point of Claude's score.
  Classic rubrics gate on every dimension. Outcome first rubrics list theirs in `gateDimensions`; the dimensions
  not listed (delivery on every Outcome first rubric) still count towards the score but not towards
  agreement.
- **Each question type is calibrated on its own.** A type passes when it has at least **5 graded
  answers** of its own and agrees on at least **80%** of them. A pass on behavioral answers says
  nothing about technical ones.
- A pass is tied to the methodology, the rubric version and the Claude model. A new rubric version
  or a different model in Settings needs a new run.
- The result shows a 90% range for the agreement (with 10 answers, 80% could really be anywhere
  from about 55% to 93%) and the share of exact matches per dimension.
- Grades keep the rubric version they were made under. Grades under a rubric that is no longer in
  this folder are left out of the run and counted.

The same check can run from the terminal on a JSON file of grades with `npm run spike:score`
(format in `fixtures/spike/`).

## Changing a rubric

### In the app: Make my version

**Calibrate, Scoring, Rubrics** shows all twelve rubrics with their weights, anchors, targets, which
dimensions are in the agreement check, whether each is calibrated, and, per dimension, how often
you changed Claude's score on Review scores (with your latest notes). The files here stay read
only; **Make my version** copies one into your vault (the `user_rubrics` table, encrypted with the
rest of your data and included in backups) for you to change:

- You can change the description, each dimension's name, weight (whole percent, adding up to 100)
  and 1/3/5 anchors, which dimensions are in the agreement check (at least one), the red flags and
  the length, pace and filler targets.
- Dimension keys stay fixed: you can't add or remove a dimension, so grades and scores made under
  earlier versions still line up.
- Your versions are numbered from **v101**, so they never clash with a version that ships here
  later. The newest version of a type scores new answers, so yours takes over once saved. Older
  attempts keep the version they were scored under.
- A new version starts **Uncalibrated**; grade a few answers blind and run the check again.
- You can delete one of your versions only while nothing was scored, graded or reviewed under it;
  new scores then go back to the version before it.
- If a later release changes the rubric format and one of your versions no longer passes, it is
  left out (with a warning in the log) rather than stopping the app.

### In this folder (for shipped rubrics)

- Never edit a rubric that has shipped. Copy it to the next version (`behavioral.v2.json`, with
  `"version": 2`) and change the copy. Attempts, grades and calibration runs record the version
  they used.
- Weights must add up to 1. The `id` must match the category and methodology
  (`behavioral` + `demo` is `behavioral_demo`).
- Keep the dimension keys a human has already graded, or old grades under that rubric can't be
  compared any more. A new version starts uncalibrated.
- Optional fields: `methodology` (defaults to `classic`), `framing` (replaces the scorer's opening
  sentence), `scorerNotes` (extra rules for the scorer) and `gateDimensions` (defaults to all).
- Run `npm test`; it loads every rubric and checks the rules above.
