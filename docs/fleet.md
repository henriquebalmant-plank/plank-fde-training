# The fleet run

On 2026-12-28, 50 agents' pull requests were merged into `release/day-22` in 2 h 28 min, with one revert. The revert was a mistake: the merge was good and the checking machine was overloaded. The tasks are in [fleet-tasks.md](fleet-tasks.md), and the commands in the [agentic development guide](agentic-development.md#the-fleet).

## Results

| Measure                           | Result                                                    |
| --------------------------------- | --------------------------------------------------------- |
| Tasks merged                      | 50 of 50                                                  |
| First merge to last               | 2 h 28 min, 20.2 merges per hour                          |
| Brief filed to merge              | Median 129 min, 90th percentile 149 min                   |
| Reverts                           | 1 of 51 merges, 2.0%                                      |
| First sessions                    | 8 on the Mac, 42 in the cloud                             |
| Second sessions                   | 13: 10 for the review, 2 for failed CI, 1 for the revert  |
| Reviews                           | 61, with 4 reviewers each                                 |
| Merged by a person                | 0                                                         |
| `pnpm eval --only answer`         | Mean of 0.90 to 0.97 on every check, against a bar of 0.5 |
| Lines changed, over the 51 merges | 3,698 added, 265 deleted                                  |

The numbers come from `node scripts/fleet.mjs report`, the run's log and GitHub. The tokens weren't measured: the agents ran on a Claude plan, not on the API key.

The rate hides two speeds. Four pilot tasks went first, 2 on each lane. The Mac then slept for most of 80 minutes. The other 46 tasks took 65 minutes, 11 of them paused for a fix.

## What went wrong

| Problem                                                                                                                      | Cost                                                                         | What changed                                                       |
| ---------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| The Mac went to sleep between the pilot and the full run                                                                     | 80 minutes                                                                   | `caffeinate` ran on its own from then on, not only with the script |
| 6 local agents, their tests and the check after each batch shared 10 cores. The load passed 50 and tests hit their 5 s limit | A good merge reverted (#205), and one agent (#182) waiting for a quieter Mac | A failed check is repeated before a revert. 3 local agents at most |
| A health check test failed when the in-memory database took over 3 s to start, a limit that an earlier task (#186) had added | 2 pull requests sent back (#215, #217)                                       | The test starts the database first                                 |
| 5 cloud sessions were created but never ran                                                                                  | 36 to 43 minutes for 5 tasks                                                 | Nothing in the script yet. They were queued again by hand          |
| A command's log could be incomplete when the script said that the command had ended                                          | One failed check, which passed when repeated                                 | The script waits for the log                                       |

No person merged a pull request, but the run was not unattended. A coordinating session stopped it once, fixed the script, restarted it 3 times and queued the 5 dead sessions again.

## What the reviews caught

10 of the 50 tasks were sent back by the reviewers, and each passed on its second session. Most findings were of two kinds:

- **A test that can't fail.** The error page's test looked for "Try again", which the paragraph also contains, so it passed with the button removed (#214).
- **An input the brief didn't name.** The timeline parser lost the end time when each time had its own brackets (#190).

CI had passed on these pull requests. Tests written by the agent that wrote the code need a second reader.

## What to do next time

1. **Pilot each lane, then start the full run at once.** The pilot found no fault in the script; the wait after it cost more than any failure.
2. **Send most tasks to the cloud.** The Mac also runs the second sessions, the reviews and the checks, so its limit is what sets the pace.
3. **Look for a first message, not a session id.** A cloud agent with no activity after 5 minutes should go back to the queue. The script waits 120 minutes.
4. **Give each task its own files.** No two tasks changed the same file, and no pull request was sent back for a conflict.
5. **Ask for a test by name in every criterion.** The brief reviewer could then mark each one as met and tested, or not.
