---
name: pr-review
description: Review a pull request, or the current branch, with four subagents in parallel (bug-hunter, performance-reviewer, security-reviewer, brief-reviewer) and merge their findings into one review that ends with a verdict line.
argument-hint: "[pr-number]"
---

Review with four reviewers in parallel, then merge what they find. A script reads the last line of the review, so its wording is exact.

## 1. The commands

The argument is `$ARGUMENTS`.

- If, with surrounding spaces trimmed, it is a pull request number (`^[1-9][0-9]*$`), that is `<n>`. The diff command is `gh pr diff <n>`, which compares with the pull request's own base branch. The files on disk may belong to another branch, so first run `git fetch -q origin pull/<n>/head` and `gh pr view <n> --json headRefOid --jq .headRefOid`, and tell the reviewers to read any file in full with `git show <headRefOid>:<path>`, not from disk.
- If it is empty, review the current branch. Run `gh pr view --json number,state,baseRefName`. If the branch has an open pull request, that is `<n>`, and the base is its `baseRefName`; otherwise there is no `<n>`, and the base is `main`. If the base has any character outside `A-Z a-z 0-9 . _ / -`, or starts with `-`, stop and say so. Run `git fetch -q origin <base>`; the diff command is `git diff origin/<base>...HEAD`, and the reviewers read files from disk.
- Anything else: stop and say the argument must be a pull request number or nothing. Never put it in a command.

Then find the issues the pull request closes, from "Closes #n" in its body. With an `<n>`, run:

```bash
gh pr view <n> --json body --jq '[.body | scan("(?i)\\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\\s+#([0-9]+)") | .[0]] | unique | .[]'
```

It prints one issue number per line. For each, the issue command is `gh issue view <issue> --json title,body`. With no `<n>`, or when it prints nothing, there is no issue.

Do not fetch the diff or the issues yourself; the reviewers run the commands.

## 2. Run the reviewers in parallel

In a single message, start these four subagents at the same time: `bug-hunter`, `performance-reviewer`, `security-reviewer` and `brief-reviewer`. Give each the same short prompt: the diff command from step 1, how to read full files, and "Review the changes this command prints, from your angle only." Give `brief-reviewer` the issue commands as well.

With no issue, start only the first three, and write in the review: "Brief review skipped: the pull request closes no issue."

Wait until every reviewer you started has answered. Do not write the review before that.

## 3. Merge their findings

Write one review:

- With an issue, start with **Brief**: each acceptance criterion and its status from `brief-reviewer`, which is met and tested, met but untested, or not met.
- Group the findings by severity: **High**, **Medium**, **Low**. Omit empty groups.
- Each finding: `file:line`, the problem in one sentence, the one-line fix, and which reviewer found it in brackets, for example `[bug-hunter]`.
- Merge duplicates: when two reviewers report the same problem, list it once, name both and keep the higher severity.
- Do not add findings of your own, and do not drop any; every item must trace back to a reviewer. If a reviewer found nothing, say so in one line.

## 4. End with the verdict

If a reviewer you started failed, timed out, could not run its commands or returned nothing usable, the review is not finished. Say which reviewer did not finish and why, and print no verdict line at all.

Otherwise the last line of the review is exactly one of these two, as plain text, with no bold, backticks, full stop or anything after it:

- `Verdict: approve` when there are no high or medium findings. Low findings are still listed.
- `Verdict: request changes` when there is any high or medium finding. Name the one thing to fix first on the line before.

Report the review only. Do not post it.
