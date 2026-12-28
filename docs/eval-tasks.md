# Tasks for Day 25's fleet

Two tasks, one agent and one pull request each (WB-143), in the format of [the first fleet's tasks](fleet-tasks.md). File them with `node scripts/fleet.mjs file docs/eval-tasks.md --base release/day-25 --label fleet-day-25`. Both change protected files, so a person merges them, F-52 first. The numbers are from the baseline in `content/eval/scoreboard.jsonl`, at commit `a947f3c`.

- May change: `src/lib/system-prompt.ts`
- May change: `src/lib/system-prompt.test.ts`
- May change: `.github/workflows/eval.yml`
- May change: `scripts/eval-workflow.test.ts`

## F-52: Make the system prompt ask for the calculator and for web pages

### Goal

The chat's baseline is 0.90 over 68 answers, and most of what it loses comes from tools that WorkBot has and doesn't use. In `bulk-discount` it skipped the calculator in 7 of 10 runs, and it skipped it in `trip-meals` too. The amounts were right, but nothing checks a sum the model does in its head. In `example-domain` it didn't open the address it was asked to read. In `late-invoice-charge` one of two replies counted three months late instead of two. Change the system prompt so that WorkBot calculates with `calculator` and opens a given address with `read_url`.

### Acceptance criteria

- [ ] The prompt says to use the calculator for every calculation, however simple. Test "part 2 sends every calculation to the calculator" in `src/lib/system-prompt.test.ts`.
- [ ] The prompt says to open a web address the employee gives with read_url, and that a page is not a company policy. Test "part 2 opens an address the employee gives".
- [ ] The prompt still has four paragraphs and fewer than 200 words, and every existing test passes unchanged.

### Constraints

- Write general rules. Don't name a case, a policy's figure or an example from `content/eval/golden.json`: a prompt fitted to the cases would raise the score and not the product.
- Keep every safety rule. Shorten other sentences to make room, without dropping what they require.
- Don't run `pnpm eval`: you have no key. The coordinator measures the change before a person merges it. `bulk-discount` has to call the calculator in at least 19 of 20 runs, and the chat's mean must not fall by more than noise.
- This text is version 1 for a new database only. Don't change `src/lib/prompts.ts` or any stored version.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `src/lib/system-prompt.ts`
- Changes: `src/lib/system-prompt.test.ts`
- Reads: `content/eval/golden.json`
- Reads: `src/lib/tools.ts`
- Reads: `src/lib/tools/calculator.ts`
- Reads: `src/lib/eval.ts`

### Test

In `src/lib/system-prompt.test.ts`, write "part 2 sends every calculation to the calculator" first and see it fail. Run `pnpm test src/lib/system-prompt.test.ts`.

## F-51: Run the evals on pull requests and every night

### Goal

Nothing in CI measures the prompt, so a change that makes WorkBot worse can merge with every check green. Add `.github/workflows/eval.yml`. On a pull request that can change an answer, it runs the smoke set with the gate and keeps one comment with the result up to date. At night, and only when it is switched on, it runs every case and commits the scores.

### Acceptance criteria

- [ ] A pull request that touches the prompt, the evals, the knowledge base, the tools or the models runs `pnpm eval --task all --smoke --gate --report <file>`, and the job fails when the gate does. Test "gates pull requests on the smoke set" in `scripts/eval-workflow.test.ts`.
- [ ] The report is posted when the gate fails too, and a second push updates the same comment. Test "updates one comment, also after a failure".
- [ ] The nightly job runs `pnpm eval --task all --record` on `main` and commits only `content/eval/scoreboard.jsonl`. It runs by hand, or on the schedule when the repository variable `EVAL_NIGHTLY` is `on`. Test "runs at night only when it is switched on".
- [ ] No job can use the key on code from a fork, and each job has only the permissions it needs. Test "keeps the key and the permissions narrow": there is no `pull_request_target`, the top level has `contents: read`, only the pull request job has `pull-requests: write`, and only the nightly has `contents: write`.

### Constraints

- Use `pull_request` with a `paths` filter that includes the workflow itself. Skip pull requests from forks and from Dependabot, which get no secret.
- Give `ANTHROPIC_API_KEY` only to the step that runs the evals, with `DATABASE_URL=memory://`. No other secret.
- Copy the setup steps and action versions from `.github/workflows/check.yml`, without ffmpeg. Extraction needs Chrome, which `ubuntu-latest` has: check it with `google-chrome --version` before the paid step.
- Post the comment with `gh` and the job's own token, and find the old one by a hidden marker. Don't add an action from another author. Never put text from a pull request into a shell command: pass it through `env`.
- Give every job a `timeout-minutes`. Cancel an older run of the same pull request, but never a nightly that is committing.
- The test reads the YAML as text. Add no package.
- Change only the files under Changes.

### Related code and docs

- Changes: `.github/workflows/eval.yml`
- Changes: `scripts/eval-workflow.test.ts`
- Reads: `.github/workflows/check.yml`
- Reads: `cli/eval.ts`
- Reads: `cli/models.ts`
- Reads: `src/lib/eval-suite.ts`

### Test

Create `scripts/eval-workflow.test.ts` and write "gates pull requests on the smoke set" first. Run `pnpm test scripts/eval-workflow.test.ts`.
