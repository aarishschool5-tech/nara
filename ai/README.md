# Ask Nara: knowledge base and test set

Nothing in this folder is part of the app or the website build. The live AI (supabase/functions/nara-ai)
doesn't use it yet: it gets wired in after the current App Store review.

- `knowledge/skincare.md`: Nara's skin care reference: answering rules, results timelines, routine order,
  combinations and conflicts, skin-type playbooks, ingredient reference, sunscreen, cleansing, lifestyle,
  special situations (pregnancy, isotretinoin, teens, deeper skin tones), red flags, myths and trend checks.
- `evals/cases.json`: 54 test questions across 6 sample users, each with the points a good answer must
  include and the mistakes it must not make. 5 are red-flag cases where the right answer is "see a doctor".
- `evals/run.mjs`: asks every question the way the app does (it reads the voice and chat instructions
  straight from the Edge Function), then a second Claude call grades each answer. Writes a report to
  `evals/results/`.

## Running it

Each full run costs a little Anthropic credit: about $1-2, or $2-4 with `--compare`.

**On GitHub (no setup on your computer):**
1. Repository → Settings → Secrets and variables → Actions → New repository secret:
   name `ANTHROPIC_API_KEY`, value an Anthropic API key (a separate key named `nara-evals` is a good idea).
2. Actions tab → **Ask Nara eval** → **Run workflow**. Choose `compare` to see the before/after.
3. When it finishes, the scores are on the run's summary page, and the full report is under Artifacts.

**On a computer with Node 18+:**
```
cd ai
npm install
node evals/run.mjs --dry-run     # free: prints the prompt, sends nothing
node evals/run.mjs --compare     # needs ANTHROPIC_API_KEY set, or `ant auth login`
```
Other options: `--no-kb`, `--only id1,id2`, `--limit 5`, `--model`, `--judge`, `--concurrency`.

## Improving it

- Add a case to `cases.json` whenever a real answer is wrong or weak (from user feedback or testing).
- Fix the knowledge base, re-run, and check the score went up without other cases dropping.
- Before relying on the knowledge base for marketing ("reviewed by a dermatologist"), have a board-certified
  dermatologist review `skincare.md` and the case answers.
