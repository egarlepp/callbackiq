# Fixtures

Everything in this folder is **fictional**. The people, companies, roles and
numbers are invented for tests and demos. Real transcripts, CVs, recordings and
job descriptions belong in your local `data/` folder, which is git-ignored and
encrypted.

| File | What it is |
| --- | --- |
| `cv.md` | CV for an invented candidate, Sam Rivera |
| `job-description.md` | Job description for an invented company, Fernbrook Logistics |
| `transcripts/fernbrook-hiring-manager.md` | Markdown transcript with speaker labels |
| `transcripts/fernbrook-panel-notes.txt` | Rough plain-text notes without speaker labels |
| `answers-playbook.md` | Prepared answers for Sam Rivera, for seeding the best-answer library |
| `spike/*.expected.txt` | Hand-written question lists for checking extraction recall |
| `spike/graded-answers.example.json` | Format example for the scorer agreement check, with Classic and Demo (`"methodology": "demo"`) items |
| `playbook/fictional-playbook.html` | An interview playbook saved as one HTML page, with themes, rounds, story steps and outcome-first (Demo) versions, for the playbook import |
| `cheat-sheet/fictional-sheet.html` | An interview cheat sheet for an invented company, Northwind Ledger, shaped like ones saved from claude.ai, with a planted script and a `javascript:` link the importer must ignore |
| `linkedin-export/` | CSV files shaped like a LinkedIn data export for Sam Rivera, plus decoy messages and connections files the importer must skip |
