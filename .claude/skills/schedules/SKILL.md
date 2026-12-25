---
name: schedules
description: >-
  Create, change, rename or review a scheduled run (its file under .claude/schedules/ and the
  T3 task that triggers it) or its standing approval, deciding first whether it should be a
  schedule at all.
---

# Schedules

A schedule is a repo-owned definition and the T3 task that starts it. Company OS keeps its
definitions under `os/.claude/schedules/` and its gate at `os/scripts/schedule/gate.ts`. Bench
keeps its definitions under `bench/.claude/schedules/` and its gate at
`bench/linux/bin/bench-schedule-gate`. The task prompt is
`Scheduled run <name>: read .claude/schedules/<name>.md and carry it out.` Run it from the owning
repository's checkout.

## Local standing approval

For Company OS, standing approval applies only if the owner of the actual mailbox or account used
for the run appears in `approved_by` and the task is enabled in that person's own local T3 instance.
Check both before acting or delegating, including on manual runs. If the list is empty, the account
owner does not match, or the task is disabled, stop, ask the owner for approval and report outcome
blocked. For Bench, the host owner grants standing approval by explicitly enabling the task in
their local T3 instance.

Approval covers the closed list of actions in the schedule definition. A change that adds actions
requires the owner's approval before the new actions run. A successful gate only checks whether
work is due.

## Define and register a schedule

1. Decide whether it needs a schedule. Only work that must notice an absence earns one.
   Deterministic work becomes a gate, and event-driven work becomes an agent the event calls. A run
   a person triggers at your request is your run, so say what it will do in the world when you ask
   for the trigger. Check: you can name the absence the schedule notices.
2. Name the schedule file for its job, with the cadence as the last segment (`email-sweep-hourly`).
   Use `↻ <Job>` for the T3 title, the job in two or three words (`↻ Email sweep`). Set it in place through `schedule_task` with the
   task ID. The lookup resolves that ID from the exact prompt prefix
   `Scheduled run <name>:`. Changing the title preserves run history. To rename the schedule file,
   update the prompt on the same task and update the file's commands to use the new name.
   Check: the file name ends in the cadence and exactly one T3 task starts with its prompt prefix.
3. Put the procedure in a skill the task loads, counts included, so every run of a task is
   identical: a count that seems to differ by weekday becomes one number in the skill. The file's
   frontmatter holds `name`, `description`, `cron` (the five-field cadence in local time) and,
   for Company OS, `approved_by` (the approved account owners). The file carries only what is true because it runs on a schedule: the cadence, the working directory, the
   colleague it delegates to and the check on that colleague's report, the standing approval and
   its limit, what an empty run reports, and any deduplication the work itself requires. A file that hands its run to
   a colleague says `Read .claude/skills/schedules/hand-over.md and hand over as it says.` A file has one
   cron expression, so a cadence with two firing patterns is two schedules. A day-of-month and a
   weekday in one expression are OR'd: `22-28 * 4` fires all seven days and every Thursday, and no
   five-field expression says "last Thursday". Read each trigger's next run to confirm an
   expression, and never try extended syntax such as `4L` on a live task: one the scheduler cannot
   parse leaves the task unarmed. Where a trigger cannot express the cron, and the cron has a slot in every 35 days, the file opens with
   `bun scripts/schedule/due.ts <name>`, ends the run where it prints `not due`, ends it as blocked with the diagnostic where it exits non-zero, and
   branches on the `hour=` and `day=` it prints, never on the wall clock. Keep those in-run checks
   for manual runs and reporting. When changing a cron, forced hour or work check, verify that
   `scripts/schedule/gate.ts` agrees with the schedule file. Check: the file holds no step the
   skill could hold.
4. Write the standing approval as a closed list of the outward acts and their limits, never the
   record writes, which the skill names. A text that goes out without a person's release names its
   `blind-review`; a request or invitation without a text needs none. Check: every
   outward act the skill performs is on the list or the skill drafts it instead.
5. A run reading a time window starts at the earlier of its default and the window start the file
   hands it: the file runs `bun scripts/schedule/last-run.ts <name>`, which reads from T3 the
   start of the most recent run that finished and did not report `Outcome: blocked`. Put
   `Window start: <output>` into the instruction. A file that starts with `due.ts` takes the value from that line's `window=`.
   The skill reads that line and names no schedule of its own. Where the script exits non-zero,
   the run takes its default and says so. The run reports how far back it reached. A file whose
   work belongs to its own day or slot says in one line that it does not catch up. Catch a missed
   run up with "Run now" in T3, or by working the file in the session or a subagent of it, never in
   a separate `claude` process. "Run now" never tests a new or moved task: it bypasses the gate,
   and the next slot runs the same work again. T3 records runs started through the task. Check: the skill the file
   runs, or else the file, names the window rule or the no-catch-up line.
6. Every run ends its report with `Outcome: done`, `deferred` or `blocked`, and the reason for
   anything but done. Check: the task text demands that line.
7. Harness, model, effort, permission mode and tool grants live on the trigger, never in the file.
   Every run is Claude Opus 5.6 at medium effort, except Bench maintenance, which runs Sol 6.2 at
   medium through pi. The colleague the file hands the run to runs on the trigger's model, at
   the effort the file's hand-over names where it names one.
   - **T3 task.** Create it through `schedule_task` from a thread started on the trigger's model
     and effort (`t3 thread start . - --provider <harness> --model <model> --option effort=<level>`,
     for Codex `reasoningEffort=<level>`, for pi `thinking=<level>`): the task takes both from that thread. The form in
     Settings > Scheduled tasks has no effort field, and a model changed there loses its effort.
     Change an existing task's model and effort in two places: update its row's
     `model_selection_json` in `~/.t3/userdata/statev2.sqlite` and save once through
     `schedule_task` with `enabled: true` (so the scheduler reloads the task row), **and** update
     the task's bound thread with
     `t3 thread configure --provider <harness> --model <model> --option effort=<level> <boundThreadId>`
     (for Codex `reasoningEffort=<level>`, for pi
     `thinking=<level>`). For a bound `fresh_session` task T3 dispatches via `sendToThread` without
     passing `modelSelection`, so runs follow the bound thread's own `modelSelection` rather than
     the task row alone.
     `schedule_task` creates every task on a new worktree. In the form set "Use the project
     checkout", which keeps model and effort, and the destination "One thread, fresh session each
     run". The agent reaches the form in T3's server browser, paired as `browser` says with the
     scopes `orchestration:read`, `orchestration:operate` and `settings:write`, at
     `/settings/scheduled-tasks`. Deleting a task's thread
     deletes the task. Triggers: "At a time"
     (HH:MM and weekdays) for a daily or weekly cron; "Every interval" in minutes, counted from the
     end of the last dispatch with no fixed minute, for an hourly window; "At a time" every day for
     a day of the month; "Once"; "On webhook". A fixed-time run more than 10 minutes late is
     dropped, not caught up, and the task shows the miss; an occurrence is skipped while an earlier
     one still waits in the thread.
     Set the T3 task's `gateScript` field to
     `bun scripts/schedule/gate.ts <name>` for Company OS and append
     `--not-before YYYY-MM-DD` where the schedule file names one. For bench use
     `linux/bin/bench-schedule-gate <name>`.
     T3 runs it from the project checkout before scheduled runs. Exit 0 starts the agent, exit 1
     skips silently, and exit 2 signals invalid usage. The gate uses the file's cron and run history,
     plus work checks and forced hours for schedules that have them. Setup and work-check errors
     allow the agent to start.
     Check: the file names no harness, model, mode or grant, and every trigger's next run matches
     its cron.

## Save the settings and install them on another machine

Company OS keeps each person's T3 settings in `os/.claude/schedules/t3/<person id>.json`. After
creating, changing or deleting one of its tasks, run
`bun scripts/schedule/export-tasks.ts <person id>` there and commit the file.

Install from that file only when its person asks, on their own machine, never as part of a setup:

1. Take the entries whose schedule file names the person in `approved_by`. Leave out each whose
   prompt prefix a T3 task on this machine already has.
2. Create the rest as step 7 above says, with `enabled: false` and every setting from the entry.
3. Export again. Check: `git diff` on the file shows only `enabled` changed. Do not commit it yet.
4. Enable the tasks once the person confirms that the same tasks are off on the old machine: two
   machines would do the same work twice. Export again and commit.

## Migrate an existing T3 task

After blind review, update the existing task by ID while it is idle. Preserve its thread, run
history, model, effort, mode, grants and checkout. A task whose prompt is not yet
`Scheduled run <name>: read .claude/schedules/<name>.md and carry it out.`, such as one whose
prompt holds the schedule's own text, gets that prompt and the `gateScript` step 7 names. Update
the definition and gate paths together where possible and carry over any `--not-before`
argument. Verify the saved task and its next trigger. Verify gate invocation on a real scheduled
tick with a harmless test task and its own unique prefix.
