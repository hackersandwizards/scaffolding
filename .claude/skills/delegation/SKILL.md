---
name: delegation
description: >-
  Hand work over between harnesses, run a delegate, and which model and effort each role runs at.
  Load before starting any delegate, before code work (an implementation, a fix, a refactor, tests,
  a script, a dependency update, a polish pass), when running or configuring Codex, or when copy
  needs writing.
---

# Delegation

## Handing over

A skill names the target's model and effort, never its provider or harness. Every handoff goes
through the harness's own delegation tool where it reaches that model: `delegate_task` in T3 Code
on whichever enabled provider `orchestrator_capabilities` lists it under (`t3_thread_launch` with
`projectId` and `delegatedFrom` for another local project), the Agent tool in Claude Code,
`spawn_agent` in Codex. A provider refusing the model sends it to the next one offering it. Only
where none reaches it, call a local CLI: `claude -p` for a Claude model,
`pi --print --model <provider>/<model>:<effort> "<prompt>"` for any other, `codex exec -m <model>`
or `agy -p="<prompt>"` where pi lacks it.

## Running a delegate

- Launch a delegate only while the 1-minute load (`uptime`) is at or below the core count
  (`getconf _NPROCESSORS_ONLN`): hold up to ten minutes, then launch anyway, one delegate at a time. High load delays a delegate,
  never cancels its step. A whole gate, a
  browser suite or a load run runs one at a time; while one runs, other work runs only focused
  tests. A hold on load stops only runs not yet started: a started long run finishes.
- The landing branch is the branch finished work reaches: the default branch, unless the
  repository's goal item names a shared branch. Each commit merges into it within the hour after its
  review passes, and no lane starts while a finished commit waits unlanded, nor one whose result
  would then wait on another branch. A cadence time (a daily deploy, a freeze) is the latest point, never
  a wait: a green batch lands at once, and a lane with nothing in flight gets its next row. The session
  runs the whole gate once per landed batch, never once per lane; where the landing branch's push
  hook runs it, the push is that run. A red run goes back only to the delegate whose files fail, and
  the other commits land in the next run without the red ones, never a rerun of the unchanged sha. A result is reported done once
  pushed to the landing branch, and where that push deploys, once the deploy succeeded; where a
  schedule deploys, the report names when it ships. Check: no branch or worktree holds a commit
  whose review passed, no red run sent back, and the landing branch lacks.
- A fast phase holds from the start of every build of a deployed product with a test environment
  and CI, recorded in its goal item, and only the person ends it, with no end date of ours; before a
  security test or a first release to users, ask once whether it ends. While it holds, it replaces review before landing above and
  relaxes nothing else, the trackers the goal item names updated after each deploy included: a commit with green focused checks goes at once into the next candidate (a
  commit of the landing branch plus every such commit), about every 30 minutes, and the candidate
  deploys to the test environment before CI; the landing branch advances only on the candidate's
  green CI run, and a red is fixed in the next candidate or its commit reverted. Every commit is
  still reviewed, beside the deploy, and before the candidate where it writes to an outside system
  or touches sign-in, roles, data-access rules or tenant separation. Browser suites run after the
  deploy, against it. Golden, snapshot and inventory comparisons warn, and a cleanup row settles
  every warning before the first release; behaviour, contract, migration and security checks still
  block.
- A brief tells the delegate that context, not output, is its cost: several tool calls per turn,
  no unchanged file read twice, and no wait on a file another agent holds (it names the file, does
  the rest and stops).
- A brief tells the delegate to stay in its turn until every run it started or queued has ended,
  then report the result: a turn that ends on a queued or progress line delivers nothing, and the
  run can die with it.
- A brief for work in another repository tells the delegate to read a skill it needs there as that
  skill's `SKILL.md` file.
- Prefix every scratch file with its run: delegates share the scratchpad, and a resume guard adopts
  another run's files. Never delete scratch by a glob while a delegate runs.
- A brief that forbids opening a folder also excludes it from every content search (`git grep`,
  `rg`) by pathspec or glob: a repository-wide search reads it otherwise.
- A brief's stop condition names which hits count: the consumer's tracked source
  (`git -C <repo> grep`), never reports or build output.
- Prod a quiet agent with SendMessage; never spawn a replacement. Where it is gone for good, do its
  phase yourself.
- Stop a finished delegate's task before the process it left, or it wakes to re-report everything.
  Stop a process by its PID after reading its command line, never by pattern.
- Before telling the person a background run is still working, read its log's last lines and its
  process in that turn: a monitor that ended without an event is no evidence, and a log ending in an
  API or connection error is a stopped run to relaunch.
- Attended, give the person a status after each delegate or background run you started finishes:
  its completion arrives as a notification.
- A brief for a message names the channel's skill beside the voice skill and hands over facts and
  constraints, never the channel's draft script: a brief naming only the voice skill reads as
  complete, and naming the script overrides the skill's choices. A brief whose result feeds a reply
  names that reply's thread.
- After a stall, timeout or resume, reconcile the delegate's commits and working tree against its
  report and hand back any contradiction. Before relaying a defect as fixed, sweep every repository
  the same change reached for its class.
- A brief for code work asks the report to list every assertion, threshold, fixture or pinned
  expectation the run changed, each with its old and new value and the reason. One a review finds
  unlisted is a finding, whatever the suite reports. It also asks that each test the run adds is
  seen red once, the red line quoted.
- A brief whose delegate calls a client's live interface says: one request at a time, read-only,
  a pause between calls, no retry loop, stop at the first error; a call that writes waits for the
  person's go.
- Before launching on a brief built from a template or a script, search the written file for
  unfilled placeholders (`{name}`, `$VAR`) and empty paths: the delegate improvises a value for
  each, and parallel delegates improvise the same one.
- Verify a claim before retracting it to a running delegate. Before asking the principal, re-read
  the delegate's instruction: decide it there, or hold the work and ask, never both.

## Read for the occasion

| Occasion                                                                    | Read             |
| --------------------------------------------------------------------------- | ---------------- |
| A development job or any code work; which model a role runs on; Codex flags | `development.md` |
| A text that leaves the session for a reader; public web research            | `writing.md`     |
