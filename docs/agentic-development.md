# Agentic development guide

How work gets done here with Claude Code, the Codex CLI and OpenCode. Written on 2026-12-23, after one day with all three.

## One policy, one brain

[AGENTS.md](../AGENTS.md) is the policy, and its section "One policy for 3 CLIs" lists the file each CLI reads. `pnpm test scripts` fails when their servers, skills or instructions disagree. [brain/](../brain/README.md) holds the product, the decisions, the customer and the style. Every session gets `AGENTS.md`; the agent opens a note only when the task needs it.

## From issue to merged pull request

1. **Brief.** Open an issue with the Task form: a goal, acceptance criteria someone can check, and constraints. Send back a task without checkable criteria before an agent reads it.
2. **Plan.** Start in plan mode when the task touches more than one package. Keep the plan for the pull request.
3. **Work.** One branch and one worktree per agent. A worktree for a non-interactive run gets no `.env.local`.
4. **Review.** Read the diff, run the tests and check the criteria one by one. Never approve on the agent's summary.
5. **Commit.** The body names the CLI, its version, the model, the time and `Closes #<n>`.
6. **Pull request.** It carries the brief, the plan and one session per CLI: a link for a cloud session, an id for a local one. Continue a local session with `claude --resume <id>`, `codex resume <id>` or `opencode --session <id>`.

## The first 3 tasks

| Task                                                                                              | CLI and model                               | Time   | What happened                                                                                                          |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------- | ------ | ---------------------------------------------------------------------------------------------------------------------- |
| [#149](https://github.com/henriquebalmant-plank/plank-fde-training/issues/149) Policy and brain   | Claude Code 2.1.357, Opus 5.6               | 10 min | Open-ended: it read the repository, tried each CLI's settings and wrote 13 decisions. It needed a person for 2 choices |
| [#150](https://github.com/henriquebalmant-plank/plank-fde-training/issues/150) Templates          | Codex CLI 0.174.0, gpt-6.3-astra            | 35 s   | Right on the first run. Only the punctuation of 3 lines changed in review                                              |
| [#151](https://github.com/henriquebalmant-plank/plank-fde-training/issues/151) Configuration test | OpenCode 1.19.6, DeepSeek V4.1 Flash (free) | 90 s   | Right on the first run. It ran the checks itself, and 6 deliberate mismatches each failed the test                     |

- **Claude Code** was clearer when the task had open questions.
- **Codex** was fastest on a closed brief that named the exact files and fields.
- **OpenCode** did well on a closed brief with commands to pass, on a free model.

The 10 minutes start at the first edit, after a plan was approved. The tasks differ, so the times don't rank the CLIs. One run each is too few to choose by.

## What surprised us

- Codex 0.174.0 does not load a skill from its `[[skills.config]]` entry alone. It finds them through `.agents/skills`, a link to `.claude/skills`.
- Codex 0.174.0 ignores the project's configuration until the repository is trusted.
- `codex exec --approve-for-me` uses Codex's older sandbox, not the profile that denies env files. Hence the worktree without `.env.local`.
- OpenCode also loads `~/.claude/CLAUDE.md` and sends it to the model. Set `OPENCODE_DISABLE_CLAUDE_CODE_PROMPT=1` to keep personal instructions out.
- OpenCode is pinned to 1.19.6, from npm. Homebrew has version 2, which renames configuration keys.

## Check that a CLI picks the policy up

Ask each one for its instruction files, MCP servers and skills, with no way to write:

```bash
claude -p "<question>" --allowedTools "Read,Glob,Grep"
codex exec --sandbox read-only "<question>"
OPENCODE_CONFIG_CONTENT='{"permission":{"edit":"deny","bash":"deny"}}' opencode run "<question>"
```

Check that Codex can't read env files. The first command must fail and the second must work:

```bash
codex sandbox --permission-profile workbot -C . -- cat .env.local
codex sandbox --permission-profile workbot -C . -- cat .env.example
```

## The fleet

[scripts/fleet.mjs](../scripts/fleet.mjs) runs many Claude Code agents at once, with one issue, branch and pull request per task in [fleet-tasks.md](fleet-tasks.md). It starts from `release/day-22` and merges into it. Run it in a clean checkout of that branch with the packages installed. The first run is described in [fleet.md](fleet.md).

| Command                                                     | What it does                                                                                                  |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `node scripts/fleet.mjs file docs/fleet-tasks.md --dry-run` | Checks the task list. Without `--dry-run`, files one issue per task                                           |
| `node scripts/fleet.mjs dispatch --local 6 --cloud 12`      | Starts agents, up to 6 local and 12 cloud ones at a time                                                      |
| `node scripts/fleet.mjs status`                             | Prints the board                                                                                              |
| `node scripts/fleet.mjs merge --batch 6`                    | Reviews and merges ready pull requests, then checks the branch and reverts a merge when the check fails twice |
| `node scripts/fleet.mjs run`                                | Repeats `dispatch` and `merge` until every issue is merged or closed                                          |
| `node scripts/fleet.mjs report`                             | Prints merge, revert, time, lane and review numbers                                                           |

`merge` and `run` need `.env.local`, because the check after a batch includes `pnpm eval`, which costs money.

It leaves these to a person:

- **The task list.** Writing each brief, with the files it may change.
- **A stuck task.** For example: an agent still has no result after 120 minutes, 2 sessions end without a pull request, a second session doesn't fix what sent the task back, or 3 reviews end without a verdict. The task returns to the queue when its pull request gets a new commit or is closed, or when its entry in `.fleet.json` is deleted.
- **A protected file.** An approved pull request that changes one is not merged.
- **A broken branch.** The fleet stops when `release/day-22` fails its check with no merge left to revert, or a revert doesn't apply cleanly.
- **Getting to `main`.** The fleet never merges there.

## Layout

Rex is the terminal, with one pane per agent. VS Code shows the diffs and the brain, beside one browser window.
