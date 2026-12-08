---
name: pr-review
description: Review a pull request, or the current branch, with three subagents in parallel (bug-hunter, performance-reviewer, security-reviewer) and merge their findings into one review with a verdict.
argument-hint: "[pr-number]"
---

Review with three reviewers in parallel, then merge what they find.

## 1. The diff command

The argument is `$ARGUMENTS`.

- If, with surrounding spaces trimmed, it is a pull request number (`^[1-9][0-9]*$`), the diff command is `gh pr diff <n>`. The files on disk may belong to another branch, so first run `git fetch -q origin pull/<n>/head` and `gh pr view <n> --json headRefOid --jq .headRefOid`, and tell the reviewers to read any file in full with `git show <headRefOid>:<path>`, not from disk.
- If it is empty, the diff command is `git diff main...HEAD`, or `git diff origin/main...HEAD` when there is no local `main`.
- Anything else: stop and say the argument must be a pull request number or nothing. Never put it in a command.

Do not fetch the diff yourself; each reviewer runs the command.

## 2. Run the three reviewers in parallel

In a single message, start these three subagents at the same time: `bug-hunter`, `performance-reviewer` and `security-reviewer`. Give each the same short prompt: the diff command from step 1, how to read full files (from step 1, for a pull request), and "Review the changes this command prints, from your angle only."

## 3. Merge their findings

When all three have answered, write one review:

- Group the findings by severity: **High**, **Medium**, **Low**. Omit empty groups.
- Each finding: `file:line`, the problem in one sentence, the one-line fix, and which reviewer found it in brackets, for example `[bug-hunter]`.
- Merge duplicates: when two reviewers report the same problem, list it once and name both.
- Do not add findings of your own, and do not drop any; every item must trace back to a reviewer. If a reviewer found nothing, say so in one line. If a reviewer failed, timed out or returned nothing usable, say it did not complete.
- End with one line: `Verdict: APPROVE` if all three reviewers completed and there are no high or medium findings (low findings are still listed), otherwise `Verdict: CHANGES REQUESTED` and the one thing to fix first, or `Verdict: INCOMPLETE` if a reviewer did not complete.

Report the review only.
